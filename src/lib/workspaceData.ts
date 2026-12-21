import type { ApplicationDraft } from '../types';

export const BACKUP_PAYLOAD_VERSION = 2;

/**
 * Size-capped stand-in for an oversized application draft in the synced projection.
 * It keeps the draft's identity and merge order, never its content, so merge code
 * must never let it replace a full draft held by a browser.
 */
export interface DraftSyncSummary {
  syncedSummary: true;
  id: string;
  updatedAt: string;
  cvAssetId?: string;
  /** Answers and employer form answers the full draft holds. */
  answerCount: number;
}

export type SyncedApplicationDraft = ApplicationDraft | DraftSyncSummary;

export function isDraftSyncSummary(value: unknown): value is DraftSyncSummary {
  return Boolean(value && typeof value === 'object' && (value as { syncedSummary?: unknown }).syncedSummary === true);
}

/**
 * Drafts merge by recency, but a size-capped summary never replaces a full draft:
 * the full copy only exists in the browser that owns it. Recency still decides
 * between two full drafts or two summaries.
 */
export function mergeApplicationDrafts(
  local: Record<string, SyncedApplicationDraft>,
  remote: Record<string, SyncedApplicationDraft>
): Record<string, SyncedApplicationDraft> {
  const merged = { ...local };
  for (const [id, incoming] of Object.entries(remote)) {
    const current = merged[id];
    if (current && isDraftSyncSummary(incoming) && !isDraftSyncSummary(current)) continue;
    if (!current || (incoming.updatedAt ?? '') >= (current.updatedAt ?? '')) merged[id] = incoming;
  }
  return merged;
}

export function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  const record = value && typeof value === 'object' ? value as Record<string, unknown> : undefined;
  if (!record) return value;
  return Object.fromEntries(
    Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => [key, canonicalize(record[key])])
  );
}

// Restore is an explicit user edit. Do not retain the old backup's clock or
// advance the clock for an identical record (e.g. a runner-only outcome).
export function restoreRecord<T extends object>(current: T, incoming: T, clock: keyof T): T {
  const candidate = { ...incoming, [clock]: current[clock] };
  if (JSON.stringify(canonicalize(candidate)) === JSON.stringify(canonicalize(current))) return current;
  return { ...candidate, [clock]: new Date().toISOString() };
}
