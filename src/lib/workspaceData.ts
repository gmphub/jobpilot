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
    if (!current) {
      merged[id] = incoming;
    } else if (isDraftSyncSummary(incoming)) {
      if (isDraftSyncSummary(current) && incoming.updatedAt >= current.updatedAt) merged[id] = incoming;
    } else {
      // A summary is metadata only. Never copy its marker onto a full draft.
      merged[id] = isDraftSyncSummary(current)
        ? incoming
        : mergeNewest(current, incoming, (draft) => draft.updatedAt ?? '');
    }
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Merge one defined value onto another. Plain objects merge key by key so a
 * sparse nested record keeps the sibling nested fields the other side holds;
 * arrays and every other value replace wholesale (an empty array, empty string
 * or null is an explicit clear and still wins).
 */
function mergeValue(base: unknown, incoming: unknown): unknown {
  if (incoming === undefined) return base;
  if (!isPlainObject(base) || !isPlainObject(incoming)) return incoming;
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(incoming)) {
    if (value !== undefined) merged[key] = mergeValue(base[key], value);
  }
  return merged;
}

/**
 * Overlay only the keys `incoming` actually defines. A sparse copy (a pruned sync
 * payload, or one written by an older client) is not a clear: undefined never
 * erases a value the other side still holds. An intentional clear is an explicit
 * empty value, which is defined and still wins. Nested plain objects merge one
 * level deeper for the same reason, so a newer record that defines a nested
 * object cannot drop the sibling nested fields it does not mention.
 */
export function mergeDefined<T extends object>(base: T, incoming: Partial<T>): T {
  const merged = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(incoming)) {
    if (value !== undefined) merged[key] = mergeValue(merged[key], value);
  }
  return merged as T;
}

/**
 * Reconcile two copies of the same record: the newer copy wins per key, and keys
 * only the older copy defines survive. `timestamp` reads the record's own clock.
 */
export function mergeNewest<T extends object>(local: T, remote: T, timestamp: (item: T) => string): T;
export function mergeNewest<T extends object>(local: T | undefined, remote: T | undefined, timestamp: (item: T) => string): T | undefined;
export function mergeNewest<T extends object>(local: T | undefined, remote: T | undefined, timestamp: (item: T) => string): T | undefined {
  if (!local) return remote;
  if (!remote) return local;
  return timestamp(remote) >= timestamp(local) ? mergeDefined(local, remote) : mergeDefined(remote, local);
}

// Restore is an explicit user edit. Do not retain the old backup's clock or
// advance the clock for an identical record (e.g. a runner-only outcome).
export function restoreRecord<T extends object>(current: T, incoming: T, clock: keyof T): T {
  const candidate = { ...incoming, [clock]: current[clock] };
  if (JSON.stringify(canonicalize(candidate)) === JSON.stringify(canonicalize(current))) return current;
  return { ...candidate, [clock]: new Date().toISOString() };
}
