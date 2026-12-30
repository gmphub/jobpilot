import type { AppState, Job } from '../types';
import type { AgentPolicy, AgentRow } from './agentQueue';
import { needsEmployerLink, emailApplication } from './emailApplication';
import { canonicalEmployerForm, publicBoardPage, scheduledEmployerUrl } from './verifiedEmployerLinks';
import { emailTarget, manualApplicationOwns, matches, preflight } from './mailEligibility';
import { employerLinkRequired, vacancyIdentity } from './vacancy';

// An audit row identifies the original listing, never a new destination.
// Preserve it and let the normal desk create a separate claim after sync.
export function boardListing(job: Job | undefined, row: AgentRow) {
  return job && job.id === row.jobId && job.company === row.company && job.title === row.title &&
    job.url === row.url && job.source !== 'LinkedIn alert' && !job.applyUrl && !job.applicationUrl &&
    needsEmployerLink(row) && employerLinkRequired(job.url) && publicBoardPage(job) ? job.url : undefined;
}

export function reviewedDestination(state: AppState, rows: AgentRow[], policy: AgentPolicy, row: AgentRow, input: string) {
  const job = state.jobs.find(j => j.id === row.jobId);
  if (!job || !policy.enabled || row.uid !== policy.uid || row.started !== policy.started ||
      row.generation !== policy.generation || row.questions.length || Object.keys(row.answers).length ||
      !boardListing(job,row) || emailApplication(row,job) || emailTarget(job) || job.status !== 'new' ||
      job.active === false || job.manualImportAt || state.deletedJobIds.includes(job.id) ||
      manualApplicationOwns(job,state) || !matches(state,[job],policy.started).length) return;
  const applyUrl = canonicalEmployerForm(job,input.trim());
  if (!applyUrl || employerLinkRequired(applyUrl)) return;
  const candidate = {...job,applyUrl};
  if (scheduledEmployerUrl(candidate) !== applyUrl || preflight(candidate,state)) return;
  const key = vacancyIdentity(applyUrl);
  if (!rows.includes(row) || rows.some(other => other !== row && (other.jobId === job.id ||
      vacancyIdentity(other.url) === key || vacancyIdentity(other.url) === vacancyIdentity(job.url)))) return;
  return {id:job.id, applyUrl};
}
