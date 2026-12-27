import type { Job, Profile, Tone } from '../types';
import { jobCompetencies, profileCompetencies } from './scoring';
import { tailorCV } from './tailoring';
import { truncate } from './text';

const OPENERS: Record<Tone, (job: Job, focus: string) => string> = {
  direct: (job, focus) =>
    `I am applying for the ${job.title} role at ${job.company}. Your emphasis on ${focus} caught my attention because it connects course design with the decisions learners need to make at work.`,
  warm: (job, focus) =>
    `The first thing that stood out in your ${job.title} posting was the emphasis on ${focus}. It describes the part of learning design I care most about: the moment a concept finally clicks for someone.`,
  formal: (job, focus) =>
    `I am applying for the ${job.title} position at ${job.company}. The role's focus on ${focus} is closely aligned with my stated professional interests.`
};

const CLOSERS: Record<Tone, (job: Job) => string> = {
  direct: (job) =>
    `I would welcome a conversation about how my experience could contribute to ${job.company}. Thank you for considering my application.`,
  warm: (job) =>
    `I would welcome the opportunity to discuss the learners this role serves and how my experience may be relevant. Thank you for reading.`,
  formal: (job) =>
    `I would welcome the opportunity to discuss how my background aligns with ${job.company}'s objectives. Thank you for your time and consideration.`
};

function focusPhrase(job: Job): string {
  if (/scenario(?:s| labs?)?\b/i.test(job.description) && /assessments?/i.test(job.description)) {
    return 'building realistic scenarios and assessing how learners respond';
  }
  const competencies = jobCompetencies(`${job.title}\n${job.description}`);
  const priority =
    competencies.find((item) => /Learning experience|Instructional design|Curriculum|Onboarding|Assessment/.test(item)) ??
    competencies[0];
  return priority ? priority.toLowerCase() : 'designing learning that reduces friction for the learner';
}

function experienceEvidence(profile: Profile, job: Job): string {
  const tailor = tailorCV(job, profile);
  if (!tailor.bullets.length) {
    return profile.summary.trim() ? truncate(profile.summary.trim(), 420) : 'My CV provides the detail of my professional background and relevant experience.';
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

  if (!experience || !top.length) return profile.summary.trim() ? truncate(profile.summary.trim(), 420) : 'My CV provides the detail of my professional background and relevant experience.';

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
  return `${place}, I ${first}${second}`;
}

export function generateCoverLetter(job: Job, profile: Profile, tone: Tone = 'direct'): string {
  if(/metadata.only listing|linkedin job alert match|alert email carries no job description/i.test(job.description))return '';
  const owned = new Set(profileCompetencies(profile));
  const required = jobCompetencies(`${job.title}\n${job.description}`);
  const matched = required.filter((item) => owned.has(item)).slice(0, 3);
  const list = (items: string[]) => new Intl.ListFormat('en', {type:'conjunction'}).format(items);
  const approach = /assessments?|scenarios?|certification/i.test(job.description)
    ? 'I would start by asking a subject specialist to walk me through a difficult decision and explain what makes one answer stronger than another. I would turn that example into a practice scenario, use the same criteria to assess the response, and give instructors a short guide for the debrief.'
    : /onboarding|enablement/i.test(job.description)
      ? 'For an onboarding project, I would begin with a task a new colleague needs to perform independently. I would map where people get stuck, build a short guided exercise around that step and check whether learners can complete a similar task without help.'
      : 'I would start by agreeing with the team on one task learners should be able to perform. I would then prototype a short activity, observe how learners approach it and revise the instructions and feedback before expanding the course.';

  const tools = (profile.tools ?? []).slice(0, 4);
  const languages = (profile.languages ?? []).map((item) => item.name).filter(Boolean);
  const processLine = [
    matched.length ? `I would draw on my experience in ${list(matched.map(item => item.toLowerCase().replace(/\bai\b/g, 'AI')))}.` : '',
    tools.length ? `My relevant tools include ${list(tools)}.` : '',
    languages.length ? `I work in ${list(languages)}.` : ''
  ].filter(Boolean).join(' ');

  const remoteLine = profile.location.trim()
    ? `I am based in ${profile.location}. I would be glad to confirm the location and time-zone requirements for this role.`
    : '';

  const paragraphs = [
    OPENERS[tone](job, focusPhrase(job)),
    experienceEvidence(profile, job),
    approach,
    processLine,
    `${remoteLine} ${CLOSERS[tone](job)}`
  ];

  return `Dear Hiring Team,\n\n${paragraphs.join('\n\n')}\n\nKind regards,\n${profile.name}`;
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}
