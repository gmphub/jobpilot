import type { Job, Profile, Tone } from '../types';
import { jobCompetencies, profileCompetencies } from './scoring';
import { tailorCV } from './tailoring';
import { truncate } from './text';

const OPENERS: Record<Tone, (job: Job, focus: string) => string> = {
  direct: (job, focus) =>
    `Your ${job.title} posting asks for someone who can ${focus}. That is the work I have been doing for two decades — and the reason I am writing.`,
  warm: (job, focus) =>
    `The first thing that stood out in your ${job.title} posting was the emphasis on ${focus}. It describes the part of learning design I care most about: the moment a concept finally clicks for someone.`,
  formal: (job, focus) =>
    `I am submitting my application for the ${job.title} position at ${job.company}. Your description of the role centres on ${focus}, an area in which I have built sustained, hands-on expertise.`
};

const CLOSERS: Record<Tone, (job: Job) => string> = {
  direct: (job) =>
    `I would welcome a conversation about how I can help ${job.company} ship learning that people actually finish. Thank you for considering my application.`,
  warm: (job) =>
    `I would love to talk about the learners behind this role and how ${job.company} wants to serve them. Thank you for reading — I would be glad to share work samples.`,
  formal: (job) =>
    `I would welcome the opportunity to discuss how my background aligns with ${job.company}'s objectives. Thank you for your time and consideration.`
};

function focusPhrase(job: Job): string {
  const competencies = jobCompetencies(`${job.title}\n${job.description}`);
  const priority =
    competencies.find((item) => /Learning experience|Instructional design|Curriculum|Onboarding|Assessment/.test(item)) ??
    competencies[0];
  return priority ? priority.toLowerCase() : 'designing learning that reduces friction for the learner';
}

function experienceEvidence(profile: Profile, job: Job): string {
  const tailor = tailorCV(job, profile);
  if (!tailor.bullets.length) {
    return `In my current practice I design the full learner journey — discovery, onboarding, content delivery and retention — and refine it through direct learner feedback.`;
  }

  const byExperience = new Map<string, typeof tailor.bullets>();
  for (const bullet of tailor.bullets) {
    byExperience.set(bullet.experienceId, [...(byExperience.get(bullet.experienceId) ?? []), bullet]);
  }

  const ranked = [...byExperience.entries()]
    .map(([experienceId, bullets]) => ({
      experienceId,
      bullets: [...bullets].sort((a, b) => b.relevance - a.relevance),
      score: bullets.reduce((sum, bullet) => sum + bullet.relevance, 0) / bullets.length
    }))
    .sort((a, b) => b.score - a.score);

  const chosen = ranked[0];
  const experience = profile.experiences.find((item) => item.id === chosen?.experienceId) ?? profile.experiences[0];
  const top = chosen?.bullets.slice(0, 2) ?? [];

  if (!experience || !top.length) return `In my current practice I design the full learner journey end to end.`;

  const clean = (value: string) => {
    const trimmed = truncate(value.replace(/\.$/, ''), 190).replace(/…$/, '').trim();
    return `${trimmed.charAt(0).toLowerCase()}${trimmed.slice(1)}.`;
  };

  const place = experience.organisation.startsWith('Independent')
    ? experience.organisation.includes('learning')
      ? 'In my own learning business'
      : experience.organisation.includes('teaching')
        ? 'In my teaching practice'
        : 'In my design practice'
    : `At ${experience.organisation}`;

  const first = clean(top[0].text);
  const second = top[1] ? ` I also ${clean(top[1].text)}` : '';
  return `${place}, I ${first}${second} That work reduced preparation time, kept the experience consistent across formats, and gave me first-hand evidence of where learners get stuck.`;
}

export function generateCoverLetter(job: Job, profile: Profile, tone: Tone = 'direct'): string {
  const owned = new Set(profileCompetencies(profile));
  const required = jobCompetencies(`${job.title}\n${job.description}`);
  const matched = required.filter((item) => owned.has(item)).slice(0, 3);
  const CORE = new Set(['Instructional design', 'Learning experience design', 'Curriculum design', 'Onboarding']);
  const missing = required.filter((item) => !owned.has(item) && !CORE.has(item)).slice(0, 2);

  const strengthText =
    matched.length > 1
      ? `${matched.slice(0, -1).join(', ')} and ${matched[matched.length - 1]}`
      : matched[0] ?? 'learning experience design';

  const gapLine = missing.length
    ? `Where your posting mentions ${missing.join(' and ')}, I bring adjacent practice and a concrete plan to close the gap quickly; I would rather name it than overstate it.`
    : `What I bring beyond the checklist is range: classroom teaching, information architecture, visual design and business ownership, so I can hold both the learner's view and the organisation's constraints.`;

  const processLine = `My process is deliberately plain: start with the learner and the performance gap, storyboard before building, keep the content system reusable, then test with real learners and revise. I am equally comfortable working in Figma, Adobe XD or a document, and I use AI-assisted workflows for drafting and research while keeping the judgement human.`;

  const remoteLine =
    job.remoteScope === 'worldwide'
      ? `I am based in ${profile.location || 'Europe'}, and set up for fully remote work across time zones; I write and teach in Italian, Portuguese and English.`
      : `I am based in ${profile.location || 'Europe'} and experienced in remote, multilingual collaboration; I would be glad to confirm time-zone and location details early.`;

  const paragraphs = [
    OPENERS[tone](job, focusPhrase(job)),
    experienceEvidence(profile, job),
    `My strengths line up with the core of this role: ${strengthText.toLowerCase()}. I have redesigned onboarding, built reusable lesson and template systems, and made complex information easier to act on. ${gapLine}`,
    processLine,
    `${remoteLine} ${CLOSERS[tone](job)}`
  ];

  return `Dear Madam or Sir,\n\n${paragraphs.join('\n\n')}\n\nGreetings,\n${profile.name}`;
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}
