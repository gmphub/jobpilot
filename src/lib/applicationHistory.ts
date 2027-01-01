import type { Job } from '../types';
import type { AgentRow } from './agentQueue';
import { safeListingUrl } from './jobLinks';
import { applicationBoardKey, applicationPortalKey, posting } from './posting';
import { normalize } from './text';

export type HistoryEntry = {
  job: Job;
  recordCount: number;
  date?: string;
  dateKind: 'applied' | 'recorded' | 'unknown';
  link?: string;
  evidence: 'automated' | 'assisted' | 'recorded';
  receipt?: 'employer' | 'email-provider';
};

const stages = new Set(['applied', 'interview', 'offer', 'rejected']);
const boards = new Set(['linkedin', 'uxjobs', 'himalayas', 'wwr']);

// Mirror the receipt allowlist in cloud/notice/first.mjs. A click, a manual
// move to Applied or a resolved queue alert never establishes automation.
const receipt = /^(?:thank you for applying|thanks for applying|we(?:'ve| have) received your application|(?:your )?application (?:was |has been )?(?:successfully )?(?:submitted|received)(?: successfully)?|candidatura (?:inviata|ricevuta))[.!]?$/i;
const personio = /^we have received your application and will contact you shortly[.!]$/i;
const ashby = /^your application was successfully submitted\. we['’]ll contact you if there are next steps\.$/i;

/** A Gmail acknowledgement proves provider acceptance only. */
export function receiptMethod(reason: string): HistoryEntry['receipt'] {
  if (typeof reason !== 'string') return;
  if (reason === 'Gmail confirmed dispatch of the application.') return 'email-provider';
  if (receipt.test(reason) || ashby.test(reason) || personio.test(reason)) return 'employer';
}

/** Require the same evidence before repairing Pipeline or attributing a submission. */
export function receiptChannel(row: AgentRow, rows: readonly AgentRow[]): HistoryEntry['receipt'] {
  if (row.state !== 'confirmed' || ![row.uid,row.key,row.jobId,row.url,row.title,row.company].every(
    field => typeof field === 'string' && field.trim()) || !safeListingUrl(row.url)) return;
  // Firestore timestamps can include fractional milliseconds.
  const at = Math.trunc(row.updated);
  if (!Number.isFinite(new Date(at).getTime()) || !Number.isSafeInteger(row.discovered) ||
      !(row.started > 0 && row.discovered > row.started && at >= row.discovered)) return;
  if (rows.filter(other => other.key === row.key || other.url === row.url).length !== 1) return;
  return receiptMethod(row.reason);
}

function verifiedRows(jobs: Job[], rows: AgentRow[]) {
  const result = new Map<Job, Pick<HistoryEntry, 'evidence' | 'receipt'>>();
  for (const row of rows) {
    const channel = receiptChannel(row, rows);
    if (!channel) continue;
    const at = Math.trunc(row.updated);
    const matches = jobs.filter(j => j.applicationUrl === row.url && j.title === row.title && j.company === row.company);
    if (matches.length !== 1) continue;
    const job = matches[0];
    if (job.id !== row.jobId || !stages.has(job.status) || (channel === 'email-provider' && row.url !== job.url)) continue;
    if (Date.parse(job.applicationUpdatedAt ?? '') !== at &&
        !job.timeline?.some(t => t.id.endsWith('-applied') && Date.parse(t.date) === at)) continue;
    // Answers saved in Daily Review mean a person helped this attempt.
    if (row.answers && typeof row.answers === 'object' && !Array.isArray(row.answers)) {
      result.set(job, { evidence: Object.keys(row.answers).length ? 'assisted' : 'automated', receipt: channel });
    }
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
  const portal = link && applicationPortalKey(link);
  const sent = link && (posting(link) ?? (portal ? { site: 'portal', key: portal } : undefined));
  // Explicit employer links can join a historical board record to a direct
  // application. Never collapse distinct ATS requisitions by a shared title.
  const target = job.applyUrl && applicationPortalKey(job.applyUrl);
  const employer = sent && !boards.has(sent.site) ? sent :
    (sent || !job.applicationUrl || job.applicationUrl === job.url) && job.applyUrl &&
      (posting(job.applyUrl) ?? (target ? { site: 'portal', key: target } : undefined));
  if (employer && !boards.has(employer.site)) {
    for (const url of [job.url, ...(Array.isArray(job.applicationAliases) ? job.applicationAliases : [])]) {
      const key = applicationBoardKey(url);
      if (!key) continue;
      // Only a one-to-one mapping can join an older, board-only record.
      const prior = aliases.get(key);
      aliases.set(key, prior === undefined || prior === employer.key ? employer.key : null);
    }
    return employer.key;
  }
  if (sent) return sent.key;
  const board = link && applicationBoardKey(link);
  if (board) return board;
  // On unknown sites even a query or fragment may identify the opening.
  return link ? JSON.stringify([normalize(job.company), normalize(job.title), link, job.url]) : JSON.stringify([job.id]);
}

const strength = { recorded: 0, assisted: 1, automated: 2 };
const precision = { unknown: 0, recorded: 1, applied: 2 };
const time = (entry: HistoryEntry) => entry.date ? Date.parse(entry.date) : -Infinity;

const hasHistory = (job: Job) => stages.has(job.status) || !!job.applicationUrl?.trim();
const preparing = (job: Job) => job.status === 'saved' || job.status === 'tailoring';
const edited = (job: Job) => Date.parse(job.userStateUpdatedAt ?? '') || 0;

function combineOpening(group: HistoryEntry[]): HistoryEntry {
  if (group.length === 1) return group[0];
  // A reimported bookmark cannot override an existing submission.
  const recorded = group.filter(e => hasHistory(e.job));
  const copies = recorded.length ? recorded : group;
  copies.sort((a, b) => edited(b.job) - edited(a.job) ||
    strength[b.evidence] - strength[a.evidence] ||
    Number(stages.has(b.job.status)) - Number(stages.has(a.job.status)) ||
    a.job.id.localeCompare(b.job.id));
  const current = copies[0];
  const best = copies.reduce((a, b) => strength[b.evidence] > strength[a.evidence] ||
    (b.evidence === a.evidence && b.receipt && !a.receipt) ? b : a);
  const first = copies.reduce((a, b) => precision[b.dateKind] > precision[a.dateKind] ||
    (b.dateKind === a.dateKind && time(b) < time(a)) ? b : a);
  return {
    ...current, link: best.link ?? current.link, recordCount: copies.length,
    date: first.date, dateKind: first.dateKind, evidence: best.evidence, receipt: best.receipt
  };
}

/** One opening per employment application, regardless of feed or route.
 * The latest explicit stage edit wins. Keep the best evidence and earliest
 * application date independently, even if they belong to an older copy.
 * Pass only the signed-in owner's queue rows. Their private contents stay out of the result. */
export function applicationView(jobs: Job[], rows: AgentRow[] = []) {
  const verified = verifiedRows(jobs, rows);
  const aliases = new Map<string, string | null>();
  const entries: [string, HistoryEntry][] = [];
  for (const job of jobs) {
    if (job.opportunityChannel === 'freelance' || (!hasHistory(job) && !preparing(job))) continue;
    const link = safeListingUrl(job.applicationUrl) ?? safeListingUrl(job.applyUrl) ?? safeListingUrl(job.url);
    const key = identity(job, link, aliases);
    const proof = verified.get(job);
    const evidence = assisted(job) ? 'assisted' : proof?.evidence ?? 'recorded';
    entries.push([key, { job, link, evidence, receipt: proof?.receipt, recordCount: 1, ...entryDate(job) }]);
  }
  const byOpening = new Map<string, HistoryEntry[]>();
  for (const [identityKey, entry] of entries) {
    const key = aliases.get(identityKey) ?? identityKey;
    const group = byOpening.get(key);
    if (group) group.push(entry);
    else byOpening.set(key, [entry]);
  }
  const openings = [...byOpening.values()].map(combineOpening);
  const history = openings.filter(e => hasHistory(e.job))
    .sort((a,b) => time(b) - time(a) || a.job.id.localeCompare(b.job.id));
  const pipeline = openings.map(e => e.job).filter(job => stages.has(job.status) || preparing(job));
  return {
    history, pipeline, active: pipeline.filter(job => job.status !== 'rejected'),
    appliedCount: history.filter(e => e.job.status === 'applied').length,
    byId: new Map(history.map(entry => [entry.job.id, entry]))
  };
}

export function applicationHistory(jobs: Job[], rows: AgentRow[] = []): HistoryEntry[] {
  return applicationView(jobs, rows).history;
}
