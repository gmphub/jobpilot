import type { Job, Profile, TailoredBullet } from '../types';
import { COMPETENCY_TAXONOMY } from './constants';
import { jobCompetencies, profileCompetencies } from './scoring';
import { normalize, unique } from './text';

export interface TailorResult {
  summary: string;
  bullets: TailoredBullet[];
  matched: string[];
  missing: string[];
  emphasis: { label: string; hits: number }[];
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

  const topStrengths = (matched.length ? matched : profileCompetencies(profile)).slice(0, 3);
  const strengthText =
    topStrengths.length > 1
      ? `${topStrengths.slice(0, -1).join(', ')} and ${topStrengths[topStrengths.length - 1]}`
      : topStrengths[0] ?? 'learning experience design';

  const summary = [
    `${job.title} candidate with ${years ? `${years} years` : 'two decades'} of practice in learning experience design, information design and teaching.`,
    `The role's emphasis on ${strengthText.toLowerCase()} maps directly to work I have already done end to end: designing learner journeys, building reusable content systems, and removing friction from onboarding.`,
    `I work in Italian, Portuguese and English, design in Figma and Adobe XD, and use AI-assisted workflows to keep production and iteration fast.`,
    `I am applying from Italy for a fully remote, worldwide team.`
  ].join(' ');

  return { summary, bullets, matched, missing, emphasis };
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
