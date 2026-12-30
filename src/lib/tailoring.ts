import type { Job, Profile, TailoredBullet } from '../types';
import { COMPETENCY_TAXONOMY } from './constants';
import { postingIndex } from './postingFit';
import { normalize, unique } from './text';

export { postingRequirements } from './postingFit';

export interface TailorResult {
  summary: string;
  bullets: TailoredBullet[];
  /** The CV's own skills and tools, with the ones the posting names first. Nothing is added. */
  skills: string[];
  tools: string[];
  matched: string[];
  missing: string[];
  emphasis: { label: string; hits: number }[];
}

const placeholder = /metadata.only listing|linkedin job alert match|alert email carries no job description/i;

export function orderByPosting(items: string[], postingText: string): string[] {
  return postingIndex({ description: postingText, title: '', tags: [] }).rank(items).map(item => item.value);
}

function supportedTerms(index: ReturnType<typeof postingIndex>, profile: Profile) {
  return index.rank(unique([...profile.skills, ...profile.tools])).filter(item => item.exact).map(item => item.value);
}

/** Only name an actual, complete skill or tool from the applicant's own profile. */
export function postingTerms(job: Job, profile: Profile): string[] {
  return placeholder.test(job.description) ? [] : supportedTerms(postingIndex(job), profile);
}

function sentence(text: string) {
  const clean = text.trim();
  return clean && !/[.!?]$/.test(clean) ? clean + '.' : clean;
}

// The role and the example are from the same verified experience. Leave
// the full example under that role rather than repeating the bullet verbatim.
function summaryFor(profile: Profile, bullets: TailoredBullet[], supported: string[]) {
  const best = bullets.filter(b => b.relevance > 0).sort((a, b) => b.relevance - a.relevance)[0];
  const experience = profile.experiences.find(item => item.id === best?.experienceId);
  const example = postingIndex({ title: '', description: best?.text ?? '', tags: [] });
  const featured = supported.filter(term => example.phrase(term));
  const other = supported.filter(term => !featured.includes(term));
  const list = (items: string[]) => new Intl.ListFormat('en').format(items.slice(0, 3).map(term =>
    profile.tools.includes(term) || /^[A-Z0-9]{2}/.test(term) ? term : term.toLowerCase()));
  const role = experience?.role?.trim();
  const organisation = experience?.organisation?.trim();
  const sentences: string[] = [];
  if (featured.length && organisation) {
    const context = /^independent /i.test(organisation) ? `in my ${organisation.toLowerCase()}` : `at ${organisation}`;
    sentences.push(`I used ${list(featured)} ${context}.`);
  } else if (role && supported.length) {
    sentences.push(`${role} with experience in ${list(supported)}.`);
    return sentences[0];
  } else if (best) {
    // When the match is only in the work history, quote its verified detail
    // instead of inventing a competency from a word shared with the vacancy.
    sentences.push(sentence(best.text));
  } else if (!supported.length) {
    return sentence(profile.summary || profile.headline || '');
  }
  if (other.length) sentences.push(`My experience includes ${list(other)}.`);
  return sentences.join(' ');
}

export function tailorCV(job: Job, profile: Profile): TailorResult {
  if (placeholder.test(job.description)) return {summary:'',bullets:[],skills:[],tools:[],matched:[],missing:[],emphasis:[]};
  const index = postingIndex(job);
  const supported = supportedTerms(index, profile);
  const skills = index.rank(profile.skills).map(item => item.value);
  const tools = index.rank(profile.tools).map(item => item.value);
  const evidence = postingIndex({
    title: profile.headline ?? '',
    description: [profile.summary, ...profile.skills, ...profile.tools, ...profile.experiences.flatMap(exp => [exp.role, ...exp.bullets])].join('\n'),
    tags: []
  });

  // One shared taxonomy category is not proof of every tool in it. For
  // example, Photoshop on a CV is not evidence of Illustrator experience.
  const concepts = COMPETENCY_TAXONOMY.map(({ label, terms }) => {
    const asked = unique([label, ...terms]).filter(term => index.phrase(term));
    const present = asked.filter(term => evidence.phrase(term));
    return { label, present, priority: Math.max(0, ...asked.map(index.phrase)) };
  }).filter(item => item.priority > 0).sort((a, b) => b.priority - a.priority);
  const matched = concepts.filter(item => item.present.length).map(item => item.label);
  const missing = concepts.filter(item => !item.present.length).map(item => item.label);

  // Score only evidence that intersects this posting, including vocabulary
  // outside the fixed taxonomy. Keep the order of roles, rank within each role.
  const groups = profile.experiences.map(experience => {
    return experience.bullets.map((text, i) => {
      const hits = index.hits(text).slice(0, 6);
      const bullet = postingIndex({ title: '', description: text, tags: [] });
      const direct = supported.filter(term => bullet.phrase(term));
      const extra = hits.map(([word]) => word).filter(word => !direct.some(term => normalize(term).split(/\s+/).includes(word)));
      const relevance = direct.reduce((sum, term) => sum + 3 * index.phrase(term), 0)
        + hits.reduce((sum, [, weight]) => sum + weight, 0);
      return {
        id: `${experience.id}-${i}`, experienceId: experience.id, role: experience.role, text,
        matchedKeywords: [...direct, ...extra].slice(0, 6),
        relevance
      };
    }).filter(item => item.text.trim()).sort((a, b) => b.relevance - a.relevance);
  });
  const anyMatch = groups.some(group => group[0]?.relevance > 0);
  const bullets = groups.flatMap(group => {
    if (!anyMatch) return group.slice(0, 3);
    const relevant = group.filter(item => item.relevance > 0);
    return relevant.length ? relevant.slice(0, 3) : group.slice(0, 1);
  });

  const emphasis = concepts.filter(item => item.present.length).slice(0, 4).map(({ label, present }) => ({
    label, hits: bullets.filter(b => present.some(term => normalize(b.text).includes(normalize(term)))).length
  }));

  // Print only the applicant's own content, never employer instructions,
  // tenure requirements or taxonomy labels inferred from broad categories.
  const summary = summaryFor(profile, bullets, supported);
  return { summary, bullets, skills, tools, matched, missing, emphasis };
}

export function gapAdvice(missing: string[]): string[] {
  return missing.slice(0, 6).map((label) => {
    switch (label) {
      case 'Instructional design':
        return 'Your CV talks about learning experience design but rarely uses the words “instructional design”. Add the term wherever it is true — lesson design, curriculum structuring, needs analysis — because it is the most common search keyword in this market.';
      case 'ADDIE':
        return 'ADDIE is a process label, not a tool. If your practice moves through analysis, design, development, implementation and evaluation, say so explicitly in one bullet.';
      case 'Adult learning':
        return 'Your teaching practice is adult-facing but the CV never uses the phrase. Add “adult learners” to one teaching bullet; it is a common screen-out keyword.';
      case 'Articulate Storyline':
      case 'Articulate Rise':
        return `${label} is named in the posting. If you have built comparable interactive courses in another authoring tool, say so explicitly and offer a short sample walkthrough; otherwise treat it as a fast learning target.`;
      case 'SCORM':
      case 'xAPI / Tin Can':
        return `${label} is a packaging/tracking standard. Mention any LMS publishing or completion-tracking work you have done, even if the tool differed.`;
      case 'Learning analytics':
        return `${label} is requested. Describe how you have used learner feedback, completion patterns or direct observation to revise a course.`;
      case 'Compliance training':
        return `${label} is requested. Frame your structured onboarding and certification work as evidence of designing to a required standard.`;
      default:
        return `${label} appears in the posting but not in your master CV. Add a truthful example if you have one, or address it as a deliberate learning plan.`;
    }
  });
}
