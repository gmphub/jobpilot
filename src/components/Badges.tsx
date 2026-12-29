import type { JobStatus, RemoteScope } from '../types';

const LABELS: Record<JobStatus, string> = {
  new: 'New',
  saved: 'Saved',
  dismissed: 'Dismissed',
  tailoring: 'Tailoring',
  applied: 'Applied',
  interview: 'Interview',
  offer: 'Offer',
  rejected: 'Rejected'
};

export function StatusPill({ status }: { status: JobStatus }) {
  if (status === 'new') return null;
  return <span className={`pill ${status}`}>{LABELS[status]}</span>;
}

const SCOPE_LABEL: Record<RemoteScope, string> = {
  worldwide: 'Remote worldwide',
  region: 'Region-limited',
  country: 'Country-locked',
  onsite: 'On-site / hybrid',
  unknown: 'Remote — unclear'
};

export function ScopeTag({ scope }: { scope: RemoteScope }) {
  return <span className={`scope ${scope}`}>{SCOPE_LABEL[scope]}</span>;
}

export function AppliedTotal({ count }: { count: number }) {
  return <span className="applied-total" aria-label="Applied total">{count} Applied</span>;
}
