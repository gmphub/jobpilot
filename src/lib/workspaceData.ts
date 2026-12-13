export const BACKUP_PAYLOAD_VERSION = 2;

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
