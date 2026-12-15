import type { Job, Profile, TailoredBullet } from '../types';
import { COMPETENCY_TAXONOMY } from './constants';
import { jobCompetencies, profileCompetencies } from './scoring';
import { normalize, unique } from './text';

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

/** Items the posting mentions come first; the rest keep their original order. Never adds or drops an item. */
export function orderByPosting(items: string[], postingText: string): string[] {
  const haystack = normalize(postingText);
  const hit = (item: string) => normalize(item).length > 1 && haystack.includes(normalize(item));
  return [...items.filter(hit), ...items.filter((item) => !hit(item))];
}

/** "Learning experience design" reads as prose in lower case; "Figma", "LMS" and "AI-assisted learning" must keep their case. */
function phrase(label: string): string {
  return /^[A-Z]{2,}/.test(label) || !label.includes(' ') ? label : label[0].toLowerCase() + label.slice(1);
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function bulletHits(text: string, terms: string[]): string[] {
  const t = normalize(text);
  return terms.filter((term) => t.includes(normalize(term)));
}

export function tailorCV(job: Job, profile: Profile): TailorResult {
  const jdText = `${job.title}\n${job.description}\n${job.tags.join(' ')}`;
  const jdCompetencies = jobCompetencies(jdText);
  const owned = new Set(profileCompetencies(profile));
  const matched = jdCompetencies.filter((item) => owned.has(item));
  const missing = jdCompetencies.filter((item) => !owned.has(item));

  const termsFor = (labels: string[]) =>
    unique(
      COMPETENCY_TAXONOMY.filter((item) => labels.includes(item.label))
        .flatMap((item) => item.terms)
        .concat(profile.skills, profile.tools)
    );

  const matchedTerms = termsFor(matched);
  const allJdTerms = termsFor(jdCompetencies);

  const bullets: TailoredBullet[] = [];
  profile.experiences.forEach((experience, experienceIndex) => {
    const priority = [1, 0.85, 0.6, 0.4][experienceIndex] ?? 0.35;
    const scored = experience.bullets.map((text, index) => {
      const hits = bulletHits(text, matchedTerms);
      const jdHits = bulletHits(text, allJdTerms);
      return {
        id: `${experience.id}-${index}`,
        experienceId: experience.id,
        role: experience.role,
        text,
        matchedKeywords: unique([...hits, ...jdHits]).slice(0, 6),
        relevance: (hits.length * 2 + jdHits.length * 0.5) * priority
      };
    }).filter((bullet) => bullet.text.length >= 45);
    const ranked = [...scored].sort((a, b) => b.relevance - a.relevance);
    const keep = new Set(ranked.slice(0, Math.min(3, ranked.length)).map((item) => item.id));
    bullets.push(...scored.filter((item) => keep.has(item.id)));
  });

  const emphasis = matched.slice(0, 4).map((label) => ({
    label,
    hits: bullets.filter((bullet) => bullet.matchedKeywords.some((keyword) => normalize(keyword).includes(normalize(label.split(' ')[0])))).length
  }));

  const startYears = profile.experiences
    .map((experience) => Number(experience.period.match(/(19|20)\d{2}/)?.[0]))
    .filter((year) => Number.isFinite(year));
  const earliest = startYears.length ? Math.min(...startYears) : undefined;
  const years = earliest ? new Date().getFullYear() - earliest : undefined;

  const headline = profile.headline?.trim() || 'Learning professional';
  const skills = orderByPosting(profile.skills, jdText);
  const tools = orderByPosting(profile.tools, jdText);
  // Everything below comes from the CV itself or from the posting's own title. Nothing is invented,
  // so the same logic is correct for the Learning Experience, Instructional Design and Teacher CVs.
  // Prefer short, unambiguous skill names so "A, B and C" never hides an "and" inside an item.
  const simpleSkills = skills.filter((skill) => !/ and /i.test(skill));
  const positioning = (simpleSkills.length >= 2 ? simpleSkills : skills).slice(0, 3);
  const sentences: string[] = [
    `${headline}${years && years >= 2 ? ` with ${years} years of experience` : ''}${positioning.length ? ` in ${joinList(positioning)}` : ''}.`
  ];
  const named = matched
    .filter((label) => !positioning.some((skill) => normalize(skill).includes(normalize(label))))
    .filter((label) => !tools.some((tool) => normalize(tool) === normalize(label)))
    .slice(0, 4);
  if (named.length) sentences.push(`Also relevant to the ${job.title} role: ${joinList(named.map(phrase))}.`);
  const namedTools = tools.filter((tool) => normalize(jdText).includes(normalize(tool))).slice(0, 4);
  if (namedTools.length) sentences.push(`Tools used: ${joinList(namedTools)}.`);
  if (profile.languages.length) sentences.push(`Working languages: ${profile.languages.slice(0, 4).map((language) => `${language.name} (${language.level})`).join(', ')}.`);
  const location = profile.location?.trim();
  if (location) sentences.push(/remote/i.test(location) ? `Location: ${location}.` : `Based in ${location}${profile.remoteOnly ? '; available for remote work' : ''}.`);
  let summary = sentences.join(' ');
  if (summary.length > 700) summary = sentences.slice(0, 3).join(' ');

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
