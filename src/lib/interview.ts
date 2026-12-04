import type { Job, Profile, StarStory } from '../types';
import { jobCompetencies } from './scoring';
import { unique } from './text';

export interface InterviewQuestion {
  id: string;
  category: 'Role craft' | 'Process' | 'Behavioural' | 'Remote' | 'Tooling';
  question: string;
  why: string;
  hint: string;
}

const CRAFT_QUESTIONS: Record<string, InterviewQuestion> = {
  'Learning experience design': {
    id: 'q-lxd',
    category: 'Role craft',
    question: 'Walk me through a learning experience you designed end to end. What did the learner need, and where did you intervene?',
    why: 'Tests whether you think in journeys rather than courses.',
    hint: 'Anchor on one learner type. Describe the friction you found, the intervention, and the evidence it worked.'
  },
  'Instructional design': {
    id: 'q-id',
    category: 'Role craft',
    question: 'How do you decide whether a learning need should be solved with a course, a job aid, or a process change?',
    why: 'Separates designers from order-takers.',
    hint: 'Use a needs-analysis example; mention performance support and non-training solutions.'
  },
  'Needs analysis': {
    id: 'q-needs',
    category: 'Process',
    question: 'Describe a needs analysis you ran. What did you learn that changed the design?',
    why: 'Checks evidence-based practice.',
    hint: 'Name the sources: learner interviews, SME sessions, observation, existing data.'
  },
  'Assessment design': {
    id: 'q-assessment',
    category: 'Role craft',
    question: 'How do you make sure an assessment measures the performance you actually care about?',
    why: 'Probes alignment between objectives, practice and assessment.',
    hint: 'Talk about authentic tasks, rubrics and Bloom-levels matching.'
  },
  Accessibility: {
    id: 'q-a11y',
    category: 'Role craft',
    question: 'What does accessibility mean in your design practice, beyond captions?',
    why: 'Accessibility is a frequent deal-breaker in LXD hiring.',
    hint: 'Cover contrast, keyboard navigation, plain language, alt text, WCAG and Universal Design for Learning.'
  },
  'Stakeholder management': {
    id: 'q-sme',
    category: 'Behavioural',
    question: 'Tell me about a time an SME or stakeholder disagreed with your design direction. How did you handle it?',
    why: 'Stakeholder work is half the job.',
    hint: 'Use STAR. Show how you reframed the disagreement around learner evidence.'
  },
  'Learning analytics': {
    id: 'q-data',
    category: 'Process',
    question: 'Which signals tell you a learning experience is working — or not?',
    why: 'Looks for evaluation literacy.',
    hint: 'Combine completion, assessment, support tickets, learner feedback and direct observation; mention Kirkpatrick lightly.'
  },
  'AI-assisted learning': {
    id: 'q-ai',
    category: 'Tooling',
    question: 'Where do you use AI in your design workflow, and where do you deliberately keep it out?',
    why: 'Almost every 2026 LXD team asks this.',
    hint: 'Give one production gain and one quality guardrail; never claim AI does the judgement work.'
  },
  'Localisation': {
    id: 'q-l10n',
    category: 'Tooling',
    question: 'How do you design content that survives translation into two or three languages?',
    why: 'Your multilingual background is an asset here.',
    hint: 'Mention plain language, text expansion, cultural examples, and separating content from layout.'
  },
  Onboarding: {
    id: 'q-onboarding',
    category: 'Role craft',
    question: 'What makes an onboarding experience reduce confusion rather than add information?',
    why: 'Onboarding is your strongest differentiator.',
    hint: 'Talk about progressive disclosure, quick wins, FAQs and automation.'
  }
};

const CORE_QUESTIONS: InterviewQuestion[] = [
  {
    id: 'q-why',
    category: 'Behavioural',
    question: 'Why this role, and why now?',
    why: 'Tests motivation and fit.',
    hint: 'Connect the role’s core challenge to a specific chapter of your experience; avoid generic enthusiasm.'
  },
  {
    id: 'q-fail',
    category: 'Behavioural',
    question: 'Tell me about a learning project that did not land. What did you change afterwards?',
    why: 'Looks for reflective practice.',
    hint: 'Choose a real project, own the decision, show the revised approach.'
  },
  {
    id: 'q-priority',
    category: 'Process',
    question: 'You have three stakeholders asking for three urgent courses. How do you prioritise?',
    why: 'Checks judgement and communication.',
    hint: 'Ask about learner impact and deadline, make the trade-off visible, agree a sequence in writing.'
  },
  {
    id: 'q-remote',
    category: 'Remote',
    question: 'How do you keep a remote design process visible to a distributed team?',
    why: 'Fully remote teams screen for this.',
    hint: 'Describe your artefacts: briefs, storyboards, review rituals, async updates and decision logs.'
  },
  {
    id: 'q-feedback',
    category: 'Behavioural',
    question: 'How do you take feedback on your design work?',
    why: 'Tests collaboration and ego.',
    hint: 'Separate feedback about the learner problem from taste; show how you decide what to act on.'
  }
];

export const QUESTIONS_TO_ASK = [
  'How does the team decide what learning is worth building?',
  'What does success look like for this role after six months?',
  'Which parts of the learner journey are owned by this team, and which are shared?',
  'How do design reviews and feedback work day to day?',
  'What is the current authoring stack, and is there appetite to change it?',
  'How does the team measure whether a learning experience actually changed behaviour?',
  'What are the working hours and async norms for a distributed team?',
  'What would make you say, at the end of the first year, that this hire was a success?'
];

export function buildQuestionBank(job: Job): InterviewQuestion[] {
  const competencies = jobCompetencies(`${job.title}\n${job.description}`);
  const specific = unique(competencies).map((label) => CRAFT_QUESTIONS[label]).filter(Boolean);
  return [...specific.slice(0, 6), ...CORE_QUESTIONS];
}

export function buildStarStories(job: Job, profile: Profile): StarStory[] {
  const experience = profile.experiences[0];
  const bullets = experience?.bullets ?? [];
  const prompts: { question: string; bulletIndex: number }[] = [
    { question: 'A learner journey you designed and improved', bulletIndex: 0 },
    { question: 'A content system you built that saved time', bulletIndex: 1 },
    { question: 'A time you removed friction from onboarding', bulletIndex: 2 },
    { question: 'A time you used AI to speed up production without losing quality', bulletIndex: 3 }
  ];
  return prompts.map((prompt, index) => ({
    id: `story-${job.id}-${index}`,
    question: prompt.question,
    situation: '',
    task: bullets[prompt.bulletIndex] ?? '',
    action: '',
    result: ''
  }));
}

export function interviewScriptMarkdown(job: Job, questions: InterviewQuestion[], stories: StarStory[], questionsToAsk: string[]): string {
  const lines: string[] = [
    `# Interview script — ${job.title} at ${job.company}`,
    '',
    `Prepared ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.`,
    '',
    '## How to use this script',
    'Answer in the past tense, with one concrete example per question. Keep each STAR answer under two minutes: 20 seconds of situation, 20 of task, 60 of action, 20 of result. If you do not have an example, say so and describe what you would do instead.',
    '',
    '## Likely questions',
    ''
  ];
  for (const question of questions) {
    lines.push(`### ${question.question}`, '', `*Why they ask:* ${question.why}`, '', `*Preparation cue:* ${question.hint}`, '');
  }
  lines.push('## STAR stories to prepare', '');
  for (const story of stories) {
    lines.push(`### ${story.question}`, '', `- Situation: ${story.situation || '—'}`, `- Task: ${story.task || '—'}`, `- Action: ${story.action || '—'}`, `- Result: ${story.result || '—'}`, '');
  }
  lines.push('## Questions to ask them', '');
  for (const question of questionsToAsk) lines.push(`- ${question}`);
  lines.push('', '## Close', '', 'Ask what happens next and when you should expect to hear. Thank them by name.', '');
  return lines.join('\n');
}
