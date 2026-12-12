import type { ApplicationDraft } from '../src/types';

/** Answers taken from a JobPilot draft, plus the ones deliberately left out. */
export interface DraftAnswers {
  answers: Record<string, string>;
  skipped: { label: string; reason: string }[];
}

/** Find a draft by its own id or by the job id it belongs to. */
export function findDraft(
  drafts: Record<string, ApplicationDraft> | undefined,
  selector: string | undefined
): ApplicationDraft | undefined {
  if (!drafts || !selector) return undefined;
  return Object.values(drafts).find((draft) => draft.id === selector || draft.jobId === selector);
}

/**
 * Only answers that are safe to type into a form: non-empty, and either not
 * requiring approval or explicitly approved by the user. Sensitive answers
 * without approval are skipped and reported.
 */
export function answersFromDraft(draft: ApplicationDraft | undefined): DraftAnswers {
  const answers: Record<string, string> = {};
  const skipped: { label: string; reason: string }[] = [];
  for (const answer of draft?.answers ?? []) {
    if (!answer.value.trim()) continue;
    if (answer.requiresApproval && answer.approved !== true) {
      skipped.push({ label: answer.label, reason: 'needs approval' });
      continue;
    }
    answers[answer.label] = answer.value;
  }
  return { answers, skipped };
}

export function coverLetterFromDraft(draft: ApplicationDraft | undefined): string | undefined {
  const text = draft?.coverLetter?.trim();
  return text || undefined;
}

/** Explicit answers (a file) win over the draft's generated ones. */
export function mergeAnswers(draftAnswers: Record<string, string>, explicit: Record<string, string>): Record<string, string> {
  return { ...draftAnswers, ...explicit };
}
