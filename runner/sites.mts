/** Local per-site registry for the runner. It stores no credentials. */
export interface SiteEntry {
  host: string;
  url: string;
  lastRunAt?: string;
  lastResult?: 'filled' | 'confirmed' | 'submission-uncertain' | 'stopped' | 'login-wall';
  lastCv?: string;
  /** Free text you add with --note (e.g. which account you use there). */
  note?: string;
}

export type SiteRegistry = Record<string, SiteEntry>;

export function hostOf(url: string): string {
  try {
    const parsed = new URL(url);
    return parsed.host || parsed.protocol.replace(':', '') || url;
  } catch {
    return url;
  }
}

/** Merge an entry into the registry, keeping earlier values the new entry omits. */
export function upsertSiteEntry(registry: SiteRegistry, entry: SiteEntry): SiteRegistry {
  const previous = registry[entry.host] ?? { host: entry.host, url: entry.url };
  return {
    ...registry,
    [entry.host]: {
      ...previous,
      ...entry,
      note: entry.note ?? previous.note
    }
  };
}
