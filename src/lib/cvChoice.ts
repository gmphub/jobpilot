import type { CVCategory, Job } from '../types';

/**
 * Which of the owner's CVs fits a posting best.
 *
 * The master CV is Learning Experience Design. Another CV (Instructional Design, Teacher, Language)
 * is chosen only when the posting clearly points there. Evidence is weighted by WHERE it appears:
 * the title says what the job is, the opening of the description says what it needs, and the long
 * tail of boilerplate ("our LMS", "teaching tools") says very little. Each term counts at most
 * twice per region so a keyword list cannot outvote the title.
 */

export interface CvChoice {
  category: CVCategory;
  scores: Record<CVCategory, number>;
  confidence: 'high' | 'medium' | 'low';
  /** Strongest matched phrases for the winning category, best first. */
  evidence: string[];
  reason: string;
}

type Lexicon = [term: RegExp, weight: number][];

const LABELS = new Map<string, string>();
const word = (value: string, label = value) => {
  const pattern = new RegExp(`(?<![a-z0-9])${value}(?![a-z0-9])`, 'g');
  LABELS.set(pattern.source, label);
  return pattern;
};

const LEXICON: Record<Exclude<CVCategory, 'general'>, Lexicon> = {
  lxd: [
    [word('learning experience'), 4],
    [word('lxd'), 4],
    [word('learning architect'), 4],
    [word('learner experience'), 3],
    [word('learner journeys?', 'learner journey'), 3],
    [word('learning journeys?', 'learning journey'), 3],
    [word('learning design(?:er)?', 'learning design'), 3],
    [word('learning technologist'), 2],
    [word('learning (?:strategy|strategist|product|products|ecosystem|platform)', 'learning strategy/product'), 2],
    [word('(?:user|customer) experience', 'user experience'), 2],
    [word('ux'), 2],
    [word('human[- ]cent(?:er|re)d', 'human-centered design'), 2],
    [word('design thinking'), 2],
    [word('blended learning'), 1.5],
    [word('figma'), 1.5],
    [word('content strategy'), 1],
    [word('onboarding'), 1],
    [word('learning (?:and|&) development', 'learning & development'), 1]
  ],
  'instructional-design': [
    [word('instructional design(?:er|ers)?', 'instructional design'), 5],
    [word('instructional (?:developer|technologist|systems)', 'instructional developer'), 4],
    [word('(?:training|course|curriculum|content) developer', 'course/curriculum developer'), 4],
    [word('e-?learning', 'e-learning'), 3],
    [word('courseware'), 3],
    [word('addie'), 3],
    [word('articulate'), 3],
    [word('storyline'), 2.5],
    [word('captivate'), 3],
    [word('rise 360'), 2],
    [word('scorm'), 3],
    [word('xapi'), 2.5],
    [word('lms'), 2],
    [word('learning management system'), 2],
    [word('moodle'), 2],
    [word('storyboard(?:s|ing)?', 'storyboards'), 2.5],
    [word('needs analysis'), 3],
    [word('training needs'), 2],
    [word('curriculum'), 2],
    [word('bloom(?:\'s)?', 'Bloom taxonomy'), 2],
    [word('kirkpatrick'), 2],
    [word('assessment design'), 2],
    [word('subject[- ]matter experts?', 'subject matter experts'), 2],
    [word('sme'), 1]
  ],
  teacher: [
    [word('teacher'), 6],
    [word('(?:english|italian|portuguese|language|esl|efl) (?:teacher|tutor|instructor)', 'language teacher'), 3],
    [word('tutor'), 4],
    [word('lecturer'), 5],
    [word('professor'), 3],
    [word('tefl|tesol|celta|esl|efl', 'TEFL/ESL'), 4],
    [word('classroom'), 3],
    [word('lesson plans?', 'lesson plans'), 3],
    [word('pupils?', 'pupils'), 3],
    [word('students?', 'students'), 1.5],
    [word('(?:primary|secondary|high) school', 'school setting'), 3],
    [word('k-?12', 'K-12'), 3],
    [word('language school'), 3],
    [word('teaching (?:assistant|position|role|experience|english|italian)', 'teaching role'), 3],
    [word('teach(?:ing)?', 'teaching'), 1],
    [word('instructor'), 1.5]
  ],
  'language-ability': [
    [word('translat(?:or|ion|ing)', 'translation'), 4],
    [word('locali[sz](?:ation|er|ing)', 'localization'), 3],
    [word('linguist(?:ic)?s?', 'linguistics'), 4],
    [word('interpret(?:er|ing)', 'interpreting'), 4],
    [word('subtitl(?:e|ing|er)s?', 'subtitling'), 2],
    [word('proofread(?:er|ing)?', 'proofreading'), 2],
    [word('bilingual|multilingual', 'bilingual'), 1.5]
  ]
};

const TITLE_MULTIPLIER = 3;
const INTRO_MULTIPLIER = 1.5;
const INTRO_CHARS = 700;
/** Switching away from the master needs this much more evidence than the master has. */
const MASTER_MARGIN = 3;
const MASTER: CVCategory = 'lxd';

function scoreRegion(text: string, multiplier: number, scores: Record<CVCategory, number>, seen: Map<string, number>) {
  if (!text) return;
  for (const category of Object.keys(LEXICON) as (keyof typeof LEXICON)[]) {
    for (const [pattern, weight] of LEXICON[category]) {
      const count = Math.min(2, (text.match(pattern) ?? []).length);
      if (!count) continue;
      const points = count * weight * multiplier;
      scores[category] += points;
      const key = `${category}|${pattern.source}`;
      seen.set(key, (seen.get(key) ?? 0) + points);
    }
  }
}

const label = (source: string) => LABELS.get(source) ?? source;

export function chooseCvCategory(job: Pick<Job, 'title' | 'description' | 'tags'>): CvChoice {
  const title = (job.title ?? '').toLowerCase();
  const description = (job.description ?? '').toLowerCase();
  const tags = (job.tags ?? []).join(' ').toLowerCase();
  const scores: Record<CVCategory, number> = { lxd: 0, 'instructional-design': 0, teacher: 0, 'language-ability': 0, general: 0 };
  const seen = new Map<string, number>();
  scoreRegion(title, TITLE_MULTIPLIER, scores, seen);
  // What the title says the job IS outranks what the body says it involves. A title like
  // "Learning Architect" is decisive master evidence, so a description full of "students" or
  // "teaching" must not pull the Teacher CV.
  const titleScores: Record<CVCategory, number> = { lxd: 0, 'instructional-design': 0, teacher: 0, 'language-ability': 0, general: 0 };
  scoreRegion(title, TITLE_MULTIPLIER, titleScores, new Map());
  const masterTitleIsStrong = titleScores[MASTER] >= 8;
  scoreRegion(description.slice(0, INTRO_CHARS), INTRO_MULTIPLIER, scores, seen);
  scoreRegion(`${description.slice(INTRO_CHARS)} ${tags}`, 1, scores, seen);

  const ranked = (Object.keys(scores) as CVCategory[]).filter((category) => category !== 'general').sort((a, b) => scores[b] - scores[a]);
  const top = ranked[0];
  const contender = ranked.find((category) => category !== MASTER)!;
  const switchAway = top !== MASTER && !masterTitleIsStrong && scores[top] >= scores[MASTER] + MASTER_MARGIN && scores[top] >= 6;
  const category: CVCategory = switchAway ? top : MASTER;

  const runnerUp = ranked.find((item) => item !== category)!;
  const margin = scores[category] - scores[runnerUp];
  const confidence: CvChoice['confidence'] =
    scores[category] >= 12 && margin >= scores[category] * 0.4 ? 'high' : scores[category] >= 6 && margin >= 3 ? 'medium' : 'low';

  const evidence = [...seen.entries()]
    .filter(([key]) => key.startsWith(`${category}|`))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([key]) => label(key.slice(key.indexOf('|') + 1)));

  const names: Record<CVCategory, string> = { lxd: 'Learning Experience Design', 'instructional-design': 'Instructional Design', teacher: 'Teacher', 'language-ability': 'Language', general: 'General' };
  const strong = scores[category] >= 6;
  let reason: string;
  if (category === MASTER && !strong) {
    reason = `No strong role signal in the posting; sending your master ${names.lxd} CV.`;
  } else if (category === MASTER && contender !== MASTER && scores[contender] >= 4 && scores[contender] >= scores[MASTER] * 0.6) {
    reason = `Mixed signals (${names[contender]} ${Math.round(scores[contender])} vs ${names.lxd} ${Math.round(scores[MASTER])}); sending your master ${names.lxd} CV.`;
  } else {
    reason = `${names[category]} CV: the posting points to ${evidence.join(', ')}.`;
  }
  return { category, scores, confidence, evidence, reason };
}
