import type { Job } from '../types';
import type { AgentRow } from './agentQueue';
import { safeListingUrl } from './jobLinks';
import { posting } from './posting';
import { normalize } from './text';

export type HistoryEntry = {
  job: Job;
  recordCount: number;
  date?: string;
  dateKind: 'applied' | 'recorded' | 'unknown';
  link?: string;
  evidence: 'automated' | 'assisted' | 'recorded';
};

const stages = new Set(['applied', 'interview', 'offer', 'rejected']);
const boards = new Set(['linkedin', 'uxjobs', 'himalayas', 'wwr']);

// Mirror the receipt allowlist in cloud/notice/first.mjs. A click, a manual
// move to Applied or a resolved queue alert never establishes automation.
const receipt = /^(?:thank you for applying|thanks for applying|we(?:'ve| have) received your application|(?:your )?application (?:was |has been )?(?:successfully )?(?:submitted|received)(?: successfully)?|candidatura (?:inviata|ricevuta))[.!]?$/i;
const ashby = /^your application was successfully submitted\. we['’]ll contact you if there are next steps\.$/i;

function verifiedRows(jobs: Job[], rows: AgentRow[]) {
  const result = new Map<Job, HistoryEntry['evidence']>();
  for (const row of rows) {
    if (row.state !== 'confirmed' || !row.uid || !row.key || !row.jobId ||
        !row.title?.trim() || !row.company?.trim() || !safeListingUrl(row.url) ||
        !(receipt.test(row.reason) || ashby.test(row.reason))) continue;
    // Firestore timestamps can include fractional milliseconds.
    const at = Math.trunc(row.updated);
    if (!Number.isSafeInteger(at) || !Number.isSafeInteger(row.discovered) ||
        !(row.started > 0 && row.discovered > row.started && at >= row.discovered)) continue;
    if (rows.filter(other => other.key === row.key || other.url === row.url).length !== 1) continue;
    const matches = jobs.filter(j => j.applicationUrl === row.url && j.title === row.title && j.company === row.company);
    if (matches.length !== 1) continue;
    const job = matches[0];
    if (job.id !== row.jobId || !stages.has(job.status)) continue;
    if (Date.parse(job.applicationUpdatedAt ?? '') !== at &&
        !job.timeline?.some(t => t.id.endsWith('-applied') && Date.parse(t.date) === at)) continue;
    // Answers saved in Daily Review mean a person helped this attempt.
    if (row.answers) result.set(job, Object.keys(row.answers).length ? 'assisted' : 'automated');
  }
  return result;
}

function assisted(job: Job) {
  return job.applicationUrl && job.timeline?.some(t =>
    (t.id.endsWith('-confirmation') && (t.label.startsWith('Assisted application. ') ||
      t.label.includes('Submitted with assistance'))) ||
    t.label === 'Application confirmed by employer site' ||
    (t.id.startsWith('batch-reconcile:') && t.label === 'Application confirmed by owner after manual employer verification')
  );
}

function entryDate(job: Job): Pick<HistoryEntry, 'date' | 'dateKind'> {
  // A later edit to follow-up metadata must not move the application date.
  let date: string | undefined;
  for (const event of job.timeline ?? []) {
    if (!event.id.endsWith('-applied') || !Number.isFinite(Date.parse(event.date))) continue;
    if (!date || Date.parse(event.date) < Date.parse(date)) date = event.date;
  }
  if (date) return { date, dateKind: 'applied' };
  if (job.applicationUpdatedAt && Number.isFinite(Date.parse(job.applicationUpdatedAt)))
    return { date: job.applicationUpdatedAt, dateKind: 'recorded' };
  return { dateKind: 'unknown' };
}

function identity(job: Job, link: string | undefined, aliases: Map<string, string | null>) {
  const sent = link && posting(link);
  const board = posting(job.url);
  // Explicit employer links can join a historical board record to a direct
  // application. Never collapse distinct ATS requisitions by a shared title.
  const employer = sent && !boards.has(sent.site) ? sent :
    (sent || !job.applicationUrl || job.applicationUrl === job.url) && job.applyUrl && posting(job.applyUrl);
  if (employer && !boards.has(employer.site)) {
    if (board && boards.has(board.site)) {
      // Only a one-to-one mapping can join an older, board-only record.
      const prior = aliases.get(board.key);
      aliases.set(board.key, prior === undefined || prior === employer.key ? employer.key : null);
    }
    return employer.key;
  }
  if (sent) return sent.key;
  // On unknown sites even a query or fragment may identify the opening.
  return link ? JSON.stringify([normalize(job.company), normalize(job.title), link, job.url]) : JSON.stringify([job.id]);
}

const strength = { recorded: 0, assisted: 1, automated: 2 };
const precision = { unknown: 0, recorded: 1, applied: 2 };
const time = (entry: HistoryEntry) => entry.date ? Date.parse(entry.date) : -Infinity;

/** Read-only employment history. Supply only the signed-in owner's authorized
 * queue rows. Private row contents and unconfirmed attempts stay out of the result. */
export function applicationHistory(jobs: Job[], rows: AgentRow[] = []): HistoryEntry[] {
  const verified = verifiedRows(jobs, rows);
  const aliases = new Map<string, string | null>();
  const entries: [string, HistoryEntry][] = [];
  for (const job of jobs) {
    if (job.opportunityChannel === 'freelance' || (!stages.has(job.status) && !job.applicationUrl?.trim())) continue;
    const link = safeListingUrl(job.applicationUrl) ?? safeListingUrl(job.applyUrl) ?? safeListingUrl(job.url);
    const key = identity(job, link, aliases);
    const evidence = assisted(job) ? 'assisted' : verified.get(job) ?? 'recorded';
    entries.push([key, { job, link, evidence, recordCount: 1, ...entryDate(job) }]);
  }
  const byOpening = new Map<string, HistoryEntry>();
  for (const [identityKey, entry] of entries) {
    const { job } = entry;
    const key = aliases.get(identityKey) ?? identityKey;
    const prior = byOpening.get(key);
    if (!prior) {
      byOpening.set(key, entry);
      continue;
    }
    const stronger = strength[entry.evidence] - strength[prior.evidence] ||
      Number(stages.has(job.status)) - Number(stages.has(prior.job.status)) ||
      (Date.parse(job.userStateUpdatedAt ?? '') || 0) - (Date.parse(prior.job.userStateUpdatedAt ?? '') || 0) ||
      prior.job.id.localeCompare(job.id);
    const first = precision[entry.dateKind] > precision[prior.dateKind] ||
      (entry.dateKind === prior.dateKind && time(entry) < time(prior)) ? entry : prior;
    byOpening.set(key, { ...(stronger > 0 ? entry : prior), recordCount: prior.recordCount + 1, date: first.date, dateKind: first.dateKind });
  }
  return [...byOpening.values()].sort((a,b) => time(b) - time(a) || a.job.id.localeCompare(b.job.id));
}
