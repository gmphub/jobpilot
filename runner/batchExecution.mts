import {
  verifyStoredApplicationBatch,
  type BatchExecutionItem,
  type BatchManifestItem,
  type StoredApplicationBatch
} from '../src/lib/batchApproval';
import type { Receipt } from '../src/lib/selectedSubmission';

export interface BatchReconciliation {
  outcome: 'confirmed' | 'not-found' | 'blocked' | 'unknown';
  /** True only when the employer or an authoritative receipt source was checked. */
  authoritative: boolean;
  receipt?: Receipt;
  message?: string;
}

// A status alone cannot tie a receipt to this posting or this attempt.
export function receiptMatchesItem(item: BatchManifestItem, receipt: Receipt, expectedId?: string) {
  return !!receipt && typeof receipt.id === 'string' && !!receipt.id &&
    (!expectedId || receipt.id === expectedId) && receipt.jobId === item.jobId &&
    receipt.url === item.employerUrl && Number.isFinite(Date.parse(receipt.at)) &&
    ['ready','blocked','confirmed','uncertain'].includes(receipt.result) &&
    typeof receipt.message === 'string' &&
    (receipt.result !== 'confirmed' || (!!receipt.draftId && /^Confirmed · \S/.test(receipt.message)));
}

export interface BatchSubmissionAuthorization {
  batchId: string;
  ownerId: string;
  manifestSha256: string;
  batch: StoredApplicationBatch;
}

export interface BatchRunnerDependencies {
  ownerId: string;
  execute: (item: BatchManifestItem, authorization: BatchSubmissionAuthorization) => Promise<Receipt>;
  reconcile?: (item: BatchManifestItem, previous: BatchExecutionItem) => Promise<BatchReconciliation>;
  persist: (item: BatchExecutionItem) => Promise<void>;
  now?: () => string;
}

export interface BatchRunnerResult {
  state: StoredApplicationBatch['state'];
  execution: Record<string, BatchExecutionItem>;
  verifiedDigest: string;
  confirmed: string[];
  blocked: string[];
  uncertain: string[];
  prepared: string[];
  skipped: string[];
}

const stamp = (now: () => string) => now();

function executionItem(
  jobId: string,
  status: BatchExecutionItem['status'],
  now: () => string,
  patch: Partial<BatchExecutionItem> = {}
): BatchExecutionItem {
  return { jobId, status, updatedAt: stamp(now), ...patch };
}

/**
 * Execute an already owner-approved immutable batch one application at a time.
 *
 * The caller must persist each state transition before moving to the next item.
 * A process interruption after "running" is deliberately treated as uncertain:
 * it is reconciled first and is never blindly retried.
 */
export async function runApprovedBatch(
  batch: StoredApplicationBatch,
  dependencies: BatchRunnerDependencies
): Promise<BatchRunnerResult> {
  const verified = await verifyStoredApplicationBatch(batch, dependencies.ownerId);
  if (!verified.ok) throw new Error('Batch execution refused: ' + verified.reason);

  const now = dependencies.now ?? (() => new Date().toISOString());
  const execution: Record<string, BatchExecutionItem> = { ...(batch.execution ?? {}) };
  const eligible = new Set(verified.eligibleItems.map((item) => item.jobId));
  const confirmed: string[] = [];
  const blocked: string[] = [];
  const uncertain: string[] = [];
  const prepared: string[] = [];
  const skipped: string[] = [];

  // Persist explicit blocked states too, so one blocked job remains visible but
  // cannot stop unrelated eligible jobs in this same approved batch.
  for (const item of batch.manifest.items) {
    if (!eligible.has(item.jobId)) {
      const current = execution[item.jobId];
      if (current?.status === 'confirmed') {
        confirmed.push(item.jobId);
        continue;
      }
      const blockedItem = executionItem(item.jobId, 'blocked', now, {
        blocker: item.blockers.join(' ') || 'This item is not eligible in the approved manifest.'
      });
      execution[item.jobId] = blockedItem;
      await dependencies.persist(blockedItem);
      blocked.push(item.jobId);
    }
  }

  for (const item of verified.eligibleItems) {
    let current = execution[item.jobId];
    if (!current) {
      const held = executionItem(item.jobId, 'uncertain', now, {
        blocker: 'The approved item has no persisted queue state. Rebuild the batch state before execution.'
      });
      execution[item.jobId] = held;
      await dependencies.persist(held);
      uncertain.push(item.jobId);
      continue;
    }
    if (current?.status === 'confirmed') {
      confirmed.push(item.jobId);
      skipped.push(item.jobId);
      continue;
    }
    if (current?.status === 'blocked') {
      blocked.push(item.jobId);
      skipped.push(item.jobId);
      continue;
    }

    // A previous process may have reached the employer before it stopped.
    // Reconcile running/submitted/uncertain/prepared states before considering retry.
    if (current && ['running', 'submitted', 'uncertain', 'prepared'].includes(current.status)) {
      if (!dependencies.reconcile) {
        const held = executionItem(item.jobId, 'uncertain', now, {
          receiptId: current.receiptId,
          receiptMessage: 'A prior attempt exists; no reconciliation source is configured. No retry was made.',
          blocker: 'Reconciliation required before retry.'
        });
        execution[item.jobId] = held;
        await dependencies.persist(held);
        uncertain.push(item.jobId);
        continue;
      }
      let reconciliation: BatchReconciliation;
      try {
        reconciliation = await dependencies.reconcile(item, current);
      } catch {
        reconciliation = { outcome: 'unknown', authoritative: false, message: 'Receipt reconciliation failed.' };
      }
      if (reconciliation.outcome === 'confirmed' && reconciliation.authoritative && current.receiptId &&
          reconciliation.receipt?.result === 'confirmed' && receiptMatchesItem(item, reconciliation.receipt, current.receiptId)) {
        const confirmedItem = executionItem(item.jobId, 'confirmed', now, {
          receiptId: reconciliation.receipt.id,
          receiptMessage: reconciliation.receipt.message
        });
        execution[item.jobId] = confirmedItem;
        await dependencies.persist(confirmedItem);
        confirmed.push(item.jobId);
        continue;
      }
      if (reconciliation.outcome === 'blocked' && reconciliation.authoritative && current.receiptId &&
          reconciliation.receipt?.result === 'blocked' && receiptMatchesItem(item, reconciliation.receipt, current.receiptId)) {
        const held = executionItem(item.jobId, 'blocked', now, { receiptId: current.receiptId, receiptMessage: reconciliation.message || 'The previous attempt was blocked before submission.', blocker: reconciliation.message || 'Owner action is required before this item can resume.' });
        execution[item.jobId] = held;
        await dependencies.persist(held);
        blocked.push(item.jobId);
        continue;
      }
      if (reconciliation.outcome !== 'not-found' || !reconciliation.authoritative) {
        const held = executionItem(item.jobId, 'uncertain', now, {
          receiptId: current.receiptId,
          receiptMessage: reconciliation.message || 'The employer outcome remains uncertain. No retry was made.',
          blocker: 'Authoritative reconciliation is required before retry.'
        });
        execution[item.jobId] = held;
        await dependencies.persist(held);
        uncertain.push(item.jobId);
        continue;
      }
      // Only an authoritative "not found / not submitted" result unlocks a retry.
    }

    const started = executionItem(item.jobId, 'running', now, {
      receiptMessage: 'Execution reserved. If the runner stops, reconcile before retrying.'
    });
    execution[item.jobId] = started;
    await dependencies.persist(started);

    let receipt: Receipt;
    try {
      receipt = await dependencies.execute(item, { batchId: batch.id, ownerId: dependencies.ownerId, manifestSha256: verified.digest, batch });
    } catch {
      const held = executionItem(item.jobId, 'uncertain', now, {
        receiptMessage: 'The runner stopped after execution began. Reconcile the employer outcome before any retry.',
        blocker: 'Execution outcome unknown; blind retry prohibited.'
      });
      execution[item.jobId] = held;
      await dependencies.persist(held);
      uncertain.push(item.jobId);
      continue;
    }

    if (!receiptMatchesItem(item, receipt)) {
      const held = executionItem(item.jobId, 'uncertain', now, {
        blocker: 'Receipt did not match this vacancy. Reconcile before retrying.'
      });
      execution[item.jobId] = held;
      await dependencies.persist(held);
      uncertain.push(item.jobId);
      continue;
    }
    const status: BatchExecutionItem['status'] =
      receipt.result === 'confirmed' ? 'confirmed' :
      receipt.result === 'uncertain' ? 'uncertain' :
      receipt.result === 'ready' ? 'prepared' : 'blocked';
    const recorded = executionItem(item.jobId, status, now, {
      receiptId: receipt.id,
      receiptMessage: receipt.message,
      ...(status === 'blocked' ? { blocker: receipt.message } : {}),
      ...(status === 'uncertain' ? { blocker: 'Employer outcome uncertain; reconcile before retry.' } : {}),
      ...(status === 'prepared' ? { blocker: 'The runner prepared the form but did not confirm submission.' } : {})
    });
    execution[item.jobId] = recorded;
    await dependencies.persist(recorded);
    if (status === 'confirmed') confirmed.push(item.jobId);
    else if (status === 'blocked') blocked.push(item.jobId);
    else if (status === 'prepared') prepared.push(item.jobId);
    else uncertain.push(item.jobId);
  }

  const allEligibleConfirmed = verified.eligibleItems.length > 0 && verified.eligibleItems.every((item) => execution[item.jobId]?.status === 'confirmed');
  const hasOpenWork = Object.values(execution).some((item) =>
    ['queued', 'running', 'prepared', 'submitted', 'uncertain'].includes(item.status)
  );
  const state: StoredApplicationBatch['state'] = allEligibleConfirmed
    ? 'completed'
    : hasOpenWork || blocked.length || uncertain.length || prepared.length
      ? 'partial'
      : 'blocked';

  return {
    state,
    execution,
    verifiedDigest: verified.digest,
    confirmed,
    blocked,
    uncertain,
    prepared,
    skipped
  };
}
