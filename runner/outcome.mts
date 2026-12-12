import type { ApplicationDraft, Job } from '../src/types';

/** What the runner learned after the user approved a submission. */
export interface RunnerOutcome {
  /** Job id (never a draft id): the draft's jobId is used when the runner was given a draft. */
  jobId: string | null;
  url: string;
  at: string;
  ats: string;
  result: 'confirmed' | 'submission-uncertain';
  evidence: string | null;
  pageUrl?: string;
}

export interface OutcomeBackup {
  applicationDrafts?: Record<string, ApplicationDraft>;
  jobs?: Job[];
  [key: string]: unknown;
}

/**
 * Returns a copy of a JobPilot backup with the submission recorded: the matching
 * draft gets the confirmed/uncertain state and a confirmation evidence record,
 * and the job becomes applied with a timeline entry. The input is not mutated.
 */
export function applyOutcomeToBackup(backup: OutcomeBackup, outcome: RunnerOutcome): OutcomeBackup {
  const next = JSON.parse(JSON.stringify(backup)) as OutcomeBackup;
  const at = outcome.at;
  const evidenceId = `runner-${at}`;
  const drafts = Object.values(next.applicationDrafts ?? {});
  for (const draft of drafts) {
    if (!outcome.jobId || (draft.id !== outcome.jobId && draft.jobId !== outcome.jobId)) continue;
    draft.state = outcome.result === 'confirmed' ? 'confirmed' : 'submission-uncertain';
    draft.updatedAt = at;
    draft.evidence = [
      ...draft.evidence,
      {
        id: evidenceId,
        kind: 'confirmation',
        label:
          outcome.result === 'confirmed'
            ? 'Submission confirmation detected'
            : 'No confirmation detected; submission is uncertain',
        value: outcome.evidence ?? undefined,
        source: 'browser',
        confidence: outcome.result === 'confirmed' ? 'high' : 'low',
        capturedAt: at,
        reference: outcome.pageUrl ?? outcome.url
      }
    ];
  }
  const job = (next.jobs ?? []).find((item) => item.id === outcome.jobId);
  if (job && outcome.result === 'confirmed') {
    job.status = 'applied';
    job.timeline = [
      ...job.timeline,
      {
        id: evidenceId,
        date: at,
        label:
          outcome.result === 'confirmed'
            ? 'Application submitted (runner, confirmed)'
            : 'Application sent (runner, confirmation not detected)'
      }
    ];
  }
  return next;
}
