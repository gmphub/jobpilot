import { useCallback, useState } from 'react';
import { useStore } from '../store/useStore';
import { dedupeJobs, expiredHimalayas, getScheduledFeedHealth, scanSources } from '../lib/sources';
import { roleKey } from '../lib/vacancy';
import { availableJobs } from '../lib/scoring';
import { toast } from '../components/Toast';
import { AUTO_DRAFT_LABEL, hasUserCoverLetter, planAutoDrafts } from '../lib/autoDraft';
import type { Job, ScanReport } from '../types';

/** A scan task as returned by scanSources (shape duplicated so the hook stays decoupled). */
type ScanTaskResult = { name: string; jobs: Job[]; status: 'ok' | 'error'; message?: string };

/** Per-source health the hourly feed publishes alongside its snapshot. */
type FeedSourceHealth = { name: string; status: 'ok' | 'error'; count?: number; unknownRemoteCount?: number; emails?: number; entries?: number; message?: string };

/** One row of the "Sources" table — a real job source, never a scan task name. */
export type ScanSourceRow = { name: string; status: 'ok' | 'error'; count: number; visibleCount: number; unknownRemoteCount?: number; message?: string };

/**
 * Per-source rows for a scan report.
 *
 * A scan task is not a source. The hourly feed arrives as one task named
 * "Scheduled feed", but every listing it carries keeps its real source label
 * ("LinkedIn alert", "Jobicy" — see lib/sources.ts), so counting a task's jobs
 * against the task name reported zero of them. Rows are keyed by the real
 * `job.source`, the same label the feed filter and the job rows use, so LinkedIn
 * gets its own row with the listings that actually reached the app.
 *
 * `feedSources` is the feed's own published report for the run: it supplies rows
 * for sources that published nothing this time (an expired LinkedIn token keeps
 * its row, flagged) and the count the feed claims for a source — LinkedIn parses
 * 17 alert listings while 9 survive into the feed.
 */
export function buildScanSourceRows(results: ScanTaskResult[], retained: Job[], feedSources: FeedSourceHealth[] = []): ScanSourceRow[] {
  const rows = new Map<string, ScanSourceRow>();
  const add = (row: Omit<ScanSourceRow, 'visibleCount'>) => {
    const existing = rows.get(row.name);
    if (existing) {
      existing.count += row.count;
      existing.unknownRemoteCount = Math.max(existing.unknownRemoteCount ?? 0, row.unknownRemoteCount ?? 0);
      if (row.status === 'error' && existing.status !== 'error') {
        existing.status = 'error';
        existing.message ??= row.message;
      }
      return;
    }
    rows.set(row.name, { ...row, visibleCount: 0 });
  };

  const visibleBySource = new Map<string, number>();
  for (const job of retained) {
    const name = job.source || 'Scheduled feed';
    visibleBySource.set(name, (visibleBySource.get(name) ?? 0) + 1);
  }

  const himalayas = new Set<string>();
  for (const result of results) {
    // A source that returned nothing still earns a row so its status stays visible.
    if (result.jobs.length === 0) {
      add({ name: result.name, status: result.status, count: 0, message: result.message });
      continue;
    }
    const fetchedBySource = new Map<string, number>();
    for (const job of result.jobs) {
      const name = job.source || result.name;
      if (name === 'Himalayas') {
        const key = roleKey(job);
        // Count a shared listing once but always propagate an adapter error.
        if (!fetchedBySource.has(name)) fetchedBySource.set(name, 0);
        if (himalayas.has(key)) continue;
        himalayas.add(key);
      }
      fetchedBySource.set(name, (fetchedBySource.get(name) ?? 0) + 1);
    }
    for (const [name, count] of fetchedBySource) add({ name, status: result.status, count, message: result.message });
  }

  for (const source of feedSources) {
    const reported = source.count ?? source.entries;
    const existing = rows.get(source.name);
    if (!existing) {
      add({ name: source.name, status: source.status, count: reported ?? 0, unknownRemoteCount: source.unknownRemoteCount ?? 0, message: source.message });
      continue;
    }
    // The feed's report is the authority for what that source produced in the
    // hourly run; the app scan only sees the listings that survived into it.
    if (reported !== undefined && reported > existing.count) existing.count = reported;
    if (source.unknownRemoteCount !== undefined) existing.unknownRemoteCount = source.unknownRemoteCount;
    if (source.status === 'error') {
      existing.status = 'error';
      existing.message ??= source.message;
    }
  }

  // "In app" is a property of the source, not of the task that fetched it: two
  // tasks can deliver the same source, but the store holds each job once.
  for (const row of rows.values()) row.visibleCount = visibleBySource.get(row.name) ?? 0;
  return [...rows.values()];
}

/** Missing IDs imply closure only for sources with complete results. */
export function buildSourceActivity(results: ScanTaskResult[], feedSources: FeedSourceHealth[], stored: Job[]) {
  const activity: Record<string, string[]> = Object.create(null);
  for (const result of results) {
    if (result.status !== 'ok') continue;
    activity[result.name] ??= [];
    for (const job of result.jobs) {
      const source = job.source || result.name;
      activity[source] ??= [];
      if (job.active !== false) activity[source].push(job.id);
    }
  }
  for (const source of [...results, ...feedSources]) {
    if (source.status !== 'error') continue;
    delete activity[source.name];
    if (source.name === 'Scheduled feed') delete activity.Himalayas;
  }
  // Upsert retains a stable workspace ID across scheduled/live aliases.
  // Explicit expiration still retires a cached job during a partial scan.
  const himalayas = stored.filter(job => job.source === 'Himalayas');
  if (himalayas.some(job => expiredHimalayas(job) || job.active === false)) {
    const observed = activity.Himalayas && new Set(activity.Himalayas);
    activity.Himalayas = himalayas.filter(job => job.active !== false && !expiredHimalayas(job) &&
      (!observed || observed.has(job.id) || observed.has(job.latestSourceId ?? job.id))).map(job => job.id);
  }
  return activity;
}

let scanning = false;

export function useScan() {
  const upsertJobs = useStore((state) => state.upsertJobs);
  const syncSourceActivity = useStore((state) => state.syncSourceActivity);
  const recordScan = useStore((state) => state.recordScan);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async (silent = false) => {
    if (scanning) return;
    scanning = true;
    setBusy(true);
    const startedAt = new Date().toISOString();
    try {
      // Re-read state: the sync above may have merged fresh jobs/feedback in.
      const fresh = useStore.getState();
      const currentSettings = fresh.settings;
      const previous = fresh.lastScan?.scheduledFeed;
      const previousPublishedAt = previous?.snapshotSource === 'pages' ? previous.generatedAt : undefined;
      const results = await scanSources(currentSettings, previousPublishedAt);
      // Persist the real source results before applying display eligibility.
      // Previously filterRelevant + Italy/profile gates ran here, before upsert,
      // so a source could report parsed listings while every candidate vanished
      // from the workspace with no per-job rejection reason. availableJobs()
      // is the single authoritative selector shared by Dashboard and Job Feed.
      // Keeping source records in the workspace lets that selector evaluate the
      // owner's current profile/feedback and makes source counts auditable.
      const combined = dedupeJobs(results.flatMap((result) => result.jobs));
      // An expired entry in a cached publication can close an existing card.
      // It should never create a new card or notification.
      const before = useStore.getState().jobs;
      const previousIds = new Set(before.map(job => job.id));
      const known = new Set(before.filter(job => job.source === 'Himalayas').map(roleKey));
      const { added, updated } = upsertJobs(combined.filter(job =>
        job.source !== 'Himalayas' || job.active !== false || known.has(roleKey(job))));
      const feedResult = results.find(result => result.name === 'Scheduled feed');
      const feedHealth = feedResult?.status === 'ok' ? getScheduledFeedHealth() : undefined;
      const feedSources = feedHealth?.sources ?? [];
      syncSourceActivity(buildSourceActivity(results, feedSources, useStore.getState().jobs));
      // Draft a first cover letter for strong matches with real posting text. Never overwrites
      // an existing letter, never changes status; the owner reviews before anything is used.
      try {
        for (const draft of planAutoDrafts(useStore.getState().jobs, useStore.getState().profile, useStore.getState().settings)) {
          // Re-read before each write: a sync merge may have delivered a letter in another
          // browser while this scan was running, and the owner's letter always wins.
          const current = useStore.getState().jobs.find((job) => job.id === draft.id);
          if (current && hasUserCoverLetter(current)) continue;
          useStore.getState().saveCoverLetter(draft.id, draft.letter, AUTO_DRAFT_LABEL, true);
        }
      } catch {
        // drafting is a convenience; a failure must never break the scan
      }
      // Preferences may have changed while waiting for the sources.
      const latest = useStore.getState();
      const retained = availableJobs(latest.jobs, latest.profile, latest.irrelevantFeedback, {
        includeUnknownRemote: latest.settings.includeUnknownRemote,
        minScore: latest.settings.minScore
      });
      const newMatches = retained.filter(job => !previousIds.has(job.id)).length;
      // Honour the "Notify only when new eligible roles are found" toggle.
      // Permission must already be granted (requested from the Settings toggle); we never prompt here.
      if (newMatches > 0 && latest.settings.notifyOnNewJobs && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification('JobPilot', { body: `${newMatches} new matching role${newMatches === 1 ? '' : 's'} in your feed` });
        } catch {
          // notifications unsupported in this context — stay silent
        }
      }
      const report: ScanReport = {
        startedAt,
        finishedAt: new Date().toISOString(),
        fetched: results.reduce((sum, result) => sum + result.jobs.length, 0),
        added,
        updated,
        sources: buildScanSourceRows(results, retained, feedSources),
        // Keep the last accepted timestamp across failures and reloads. Never
        // report old per-source successes for a download that just failed.
        scheduledFeed: feedHealth ?? (previousPublishedAt
          ? { generatedAt:previousPublishedAt, snapshotSource:'pages', sources:[] } : undefined)
      };
      recordScan(report);
      if (!silent) {
        const failed = report.sources.filter((result) => result.status === 'error');
        if (failed.length) {
          toast(`Could not update ${failed.map((result) => result.name).join(', ')}. See Settings › Sources.`);
        } else {
          toast(
            newMatches
              ? `${newMatches} new matching role${newMatches === 1 ? '' : 's'} found`
              : report.fetched
                ? `Scan complete — ${report.fetched} listings checked, no new matches`
                : 'Scan complete — enabled sources returned no listings'
          );
        }
      }
    } catch (error) {
      if (!silent) toast(error instanceof Error ? `Scan failed: ${error.message}` : 'Scan failed');
    } finally {
      scanning = false;
      setBusy(false);
    }
  }, [upsertJobs, syncSourceActivity, recordScan]);

  return { run, busy };
}
