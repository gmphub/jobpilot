import { closeSync, constants, fstatSync, openSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import type { AgentMaterials } from '../src/lib/agentMaterials';
import type { AgentField } from '../src/lib/agentTypes';

// Deliberately finite, typed facts. No site-provided keys, regexes, permissions, or consent.
const textKeys = [
  'preferredName', 'workCountry', 'location', 'fullLocation', 'workLocation',
  'citizenship', 'additionalCitizenship', 'mostRecentEmployer', 'currentEmployers',
  'currentLevel', 'noticeWeeks', 'preference', 'hours', 'remoteReason', 'outsideWork',
  'progressSampleUrl', 'progressContribution', 'chartDesignExample', 'gbp1000Days',
  'gbp2000Days', 'vacancyRecipient', 'recipientJobId',
  'reason', 'reasonJobId', 'timeline', 'timelineJobId', 'outcome'
] as const;
const flagKeys = [
  'workAuthorized', 'requiresSponsorship', 'availableImmediately', 'fullyRemote',
  'remoteLongTerm', 'usMeetings'
] as const;
type Facts = Partial<Record<typeof textKeys[number], string> & Record<typeof flagKeys[number], boolean> & {
  remoteYears: number; compensation: 0; positiveCompensation: 1; equity: 0;
}>;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const validField = ([key, value]: [string, unknown]) => {
  if (textKeys.some(k => k === key)) return typeof value === 'string' && value.trim() === value &&
    value.length > 0 && value.length <= 4000 && !/[\p{Cc}\p{Cf}]/u.test(value);
  if (flagKeys.some(k => k === key)) return typeof value === 'boolean';
  if (key === 'remoteYears') return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 5;
  if (key === 'compensation' || key === 'equity') return value === 0;
  if (key === 'positiveCompensation') return value === 1;
  return false;
};
const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

export function validateFacts(data: unknown, email: string): Facts | undefined {
  if (!isRecord(data) || Object.keys(data).length !== 4 || data.version !== 1 ||
      typeof data.email !== 'string' || !same(data.email, email) ||
      typeof data.confirmedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(data.confirmedAt) ||
      !isRecord(data.answers) || !Object.entries(data.answers).every(validField)) return;
  const date = new Date(data.confirmedAt);
  const iso = data.confirmedAt.includes('.') ? data.confirmedAt : data.confirmedAt.slice(0, -1) + '.000Z';
  const now = Date.now();
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== iso || date.getTime() > now) return;
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  if (date.getUTCMonth() !== month) date.setUTCDate(0); // February 29 to February 28
  if (date.getTime() <= now) return;
  return data.answers as Facts;
}

export function loadConfirmedFacts(email: string) {
  return validateFacts(readPrivateJson(process.env.JOBPILOT_ANSWER_FILE), email);
}

export function readPrivateJson(path?: string): unknown {
  if (!path || !isAbsolute(path) || !process.getuid || !constants.O_NOFOLLOW) return;
  // Read only from a single-owner private file. Pin the descriptor across checks.
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const file = fstatSync(fd);
      if (!file.isFile() || file.nlink !== 1 || file.uid !== process.getuid() ||
          (file.mode & 0o7777) !== 0o600 || file.size > 32768) return;
      return JSON.parse(readFileSync(fd, 'utf8'));
    } finally { closeSync(fd); }
  } catch {
    // Invalid local configuration must never leak to the browser or logs.
    return;
  }
}

const yesNo = (value?: boolean) => value === undefined ? undefined : value ? 'Yes' : 'No';
const isChoice = (field: AgentField) => field.kind === 'radio' || field.kind === 'select' ||
  field.kind === 'combobox' || field.options.length > 0;

function location(field: AgentField, a: Facts, work: boolean) {
  const direct = (work ? a.workLocation : undefined) ?? a.location;
  if (!direct) return;
  if (!field.options.length) return direct;
  // Some location pickers insert a province. Only use the explicitly approved expansion.
  const allowed = [direct, a.fullLocation].filter(v => !!v);
  const hits = field.options.filter(o => allowed.some(v => same(v, o)));
  return hits.length === 1 ? hits[0] : undefined;
}

function placeholder(field: AgentField, a: Facts, equity: boolean) {
  const amount = equity ? a.equity : a.compensation;
  if (amount === undefined) return;
  const permitted = (value: number) => value >= (field.min ?? -Infinity) && value <= (field.max ?? Infinity) &&
    (!isChoice(field) || field.options.some(o => o.trim() === String(value)));
  if (permitted(amount)) {
    const freeText = !isChoice(field) && ['text', 'textarea'].includes(field.kind);
    return !equity && freeText && (field.maxLength ?? 6) >= 6 ? '000000' : String(amount);
  }
  if (!equity && a.positiveCompensation === 1 && permitted(1)) return '1';
}

/** Reuse only specific confirmed facts with the same meaning and scope. No model sees the file. */
export function confirmedAnswer(field: AgentField, q: string, m: AgentMaterials, confirmedEnvelope?: unknown): string | undefined {
  if (!['text', 'textarea', 'select', 'number', 'radio', 'combobox'].includes(field.kind)) return;
  const a = confirmedEnvelope === undefined ? loadConfirmedFacts(m.profile.email) : validateFacts(confirmedEnvelope, m.profile.email);
  if (!a) return;
  const s = q.replace(/^please /, '');
  if (/^(?:share |enter |provide )?(?:what (?:are|is) )?(?:your )?(?:expected |desired |target )?(?:annual |monthly )?(?:base )?(?:salary|pay|compensation)(?: expectations?| expected| desired)?(?: (?:in )?(?:usd|eur|gbp))?$/.test(s) &&
      /\b(?:expected|expectations?|desired|target)\b/.test(s)) return placeholder(field, a, false);
  if (/^what is your expected total equity compensation for this role over four years in usd$/.test(s)) return placeholder(field, a, true);
  if (field.kind === 'number') return;
  const home = same(a.workCountry, m.profile.country);
  // These are residence questions. Neither establishes work rights abroad.
  if (home && same(a.workCountry, 'Italy')) {
    if (/^are you (?:currently )?based in europe$/.test(s)) return 'Yes';
    if (/^where are you (?:currently )?(?:located|based)$/.test(s) && isChoice(field)) {
      const area = field.options.filter(o => /^(?:european economic area(?: \(eea\))?|eea)$/i.test(o.trim()));
      if (area.length === 1 && !field.options.some(o => /^(?:italy|italia|eu|europe|european union)$/i.test(o.trim()))) return area[0];
    }
  }
  if (home && /^(?:select )?(?:your )?(?:current )?country of employment$/.test(s)) return a.workCountry;
  if (home && /^(?:what is your )?(?:current |work )?location$/.test(s)) return location(field, a, s.endsWith('work location'));
  if (/^(?:what is )?(?:your )?preferred (?:first )?name$/.test(s)) return a.preferredName;
  if (/^(?:select |what is )?(?:the country you hold citizenship in|(?:your )?(?:primary )?country of citizenship)$/.test(s)) return a.citizenship;
  if (/^(?:additional|other|second) country of citizenship$/.test(s)) return a.additionalCitizenship;

  // Location of the employer or title of the role cannot establish the jurisdiction.
  const work = /^(?:are you (?:currently )?(?:legally )?(?:authori[sz]ed|eligible)|do you (?:currently )?have the right) to work in (.+)$/.exec(s);
  const sponsor = /^(?:do|will) you (?:now or in the future )?(?:need|require) (?:a |any )?(?:work )?visa sponsorship(?: (?:to work )?in (.+))?$/.exec(s);
  if (work || sponsor) {
    const where = (work || sponsor)?.[1];
    if (!home || (field.employmentCountry && !same(field.employmentCountry, a.workCountry))) return;
    if (where ? !same(where, a.workCountry) && where !== 'your current country of employment'
        : !same(field.employmentCountry, a.workCountry)) return;
    return yesNo(work ? a.workAuthorized : a.requiresSponsorship);
  }
  if (/^(?:list |what is |who is |who was )?(?:your )?most recent employer$/.test(s)) return a.mostRecentEmployer;
  if (/^(?:list )?(?:your )?current employers$/.test(s)) return a.currentEmployers;
  if (/^(?:what is )?(?:your )?current (?:job |career )?level$/.test(s)) return a.currentLevel;
  if (/^(?:what is )?(?:your )?(?:current )?notice period(?: if applicable)?$/.test(s)) return a.noticeWeeks;
  if (/^(?:can you start immediately|are you available (?:to start )?immediately)$/.test(s)) return yesNo(a.availableImmediately);
  if (/^(?:when can you start|availability|earliest start|available from|earliest start date)$/.test(s) && a.availableImmediately) return 'Immediately';
  if (/^have you (?:previously |ever )?worked in a remote or hybrid environment$/.test(s)) {
    if (a.fullyRemote && field.options.length === 2 && field.options.every(o => /^(?:yes|no)$/i.test(o.trim()))) return 'Yes';
    return a.preference;
  }
  if (/^have you (?:previously |ever )?worked (?:fully remotely|in a fully remote environment)$/.test(s)) return yesNo(a.fullyRemote);
  if (/^do you have at least (?:2|two) years of experience working in a fully remote environment (?:within|in) the (?:last|past) (?:5|five) years$/.test(s)) {
    // A confirmed lower bound is not an exact tenure, nor evidence of continuous employment.
    return a.fullyRemote && a.remoteYears !== undefined && a.remoteYears >= 2 ? 'Yes' : undefined;
  }
  if (/^(?:do you want|would you like) to work (?:in a (?:100|fully) remote environment|fully remotely) (?:on a long term basis|long term)$/.test(s)) return yesNo(a.remoteLongTerm);
  if (/^why (?:do you want|would you like) to work (?:remotely|in a fully remote environment)$/.test(s)) return a.remoteReason;
  if (/^(?:we are a distributed company )?what are your preferred working hours and what hours are you willing to work (?:please )?include your time zone$/.test(s) ||
      /^what are your preferred working hours (?:and|including) (?:your )?time zone$/.test(s)) return a.hours;
  if (/^(?:are you willing|can you be flexible) to attend meetings (?:in|during) (?:us|u s) business hours$/.test(s)) return yesNo(a.usMeetings);
  if (/^(?:outside work and advisory disclosure )?do you currently have or do you anticipate having any outside employment consulting or advisory commitments(?: outside of [a-z0-9 ]+)?$/.test(s) ||
      /^do you (?:plan|intend) to continue any outside (?:work|employment)$/.test(s) ||
      /^do you (?:currently )?have (?:any )?(?:other employment|outside (?:employment|work|commitments))$/.test(s) ||
      /^outside (?:work|employment)$/.test(s)) {
    const employer = s.split(' commitments outside of ')[1];
    if (employer && employer !== m.company.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()) return;
    if (!a.outsideWork) return;
    if (isChoice(field)) return 'Yes';
    // Do not mistake a list of current employers for commitments that will continue.
    return s.startsWith('do you currently have ') && !s.includes('anticipate') ? 'Yes' : a.outsideWork;
  }
  if (/^(?:describe|list|provide details (?:of|about)) (?:your |any )?(?:continuing )?outside (?:work|employment|commitments|employment consulting or advisory commitments)$/.test(s)) return a.outsideWork;
  if (/^why are you considering leaving your most recent or current position$/.test(s) && a.reasonJobId === m.jobId) return a.reason;
  if (/^what is your current job search timeline(?: are there any deadlines or competing processes we should be aware of)?$/.test(s) &&
      (!a.timelineJobId || a.timelineJobId === m.jobId)) return a.timeline;
  if (/^(?:describe|share) the fastest (?:#?1 )?measurable outcome you initiated and delivered in the (?:past|last) (?:12|twelve) months$/.test(s)) return a.outcome;
}
