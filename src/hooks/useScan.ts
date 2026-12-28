import { useCallback, useState } from 'react';
import { useStore } from '../store/useStore';
import { dedupeJobs, getScheduledFeedHealth, scanSources } from '../lib/sources';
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

  for (const result of results) {
    // A source that returned nothing still earns a row so its status stays visible.
    if (result.jobs.length === 0) {
      add({ name: result.name, status: result.status, count: 0, message: result.message });
      continue;
    }
    const fetchedBySource = new Map<string, number>();
    for (const job of result.jobs) {
      const name = job.source || result.name;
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
      const currentProfile = fresh.profile;
      const currentFeedback = fresh.irrelevantFeedback;
      const results = await scanSources(currentSettings);
      // Persist the real source results before applying display eligibility.
      // Previously filterRelevant + Italy/profile gates ran here, before upsert,
      // so a source could report parsed listings while every candidate vanished
      // from the workspace with no per-job rejection reason. availableJobs()
      // is the single authoritative selector shared by Dashboard and Job Feed.
      // Keeping source records in the workspace lets that selector evaluate the
      // owner's current profile/feedback and makes source counts auditable.
      const combined = dedupeJobs(results.flatMap((result) => result.jobs));
      const { added, updated } = upsertJobs(combined);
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
      // Honour the "Notify only when new eligible roles are found" toggle.
      // Permission must already be granted (requested from the Settings toggle); we never prompt here.
      if (added > 0 && useStore.getState().settings.notifyOnNewJobs && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          new Notification('JobPilot', { body: `${added} new matching role${added === 1 ? '' : 's'} in your feed` });
        } catch {
          // notifications unsupported in this context — stay silent
        }
      }
      const successful = results.filter((result) => result.status === 'ok');
      // Scheduled feed jobs retain their original source label. Activity must
      // be merged by that normalized source or the live-source pass will mark
      // those scheduled jobs inactive immediately after upsert.
      const activity: Record<string, string[]> = {};
      for (const result of successful) {
        activity[result.name] ??= [];
        for (const job of result.jobs) {
          const source = job.source || result.name;
          activity[source] ??= [];
          activity[source].push(job.id);
        }
      }
      // A scheduled listing can share its label with a degraded live adapter.
      // Its smaller set of IDs is not an authoritative list of active roles.
      for (const result of results) if (result.status === 'error') delete activity[result.name];
      syncSourceActivity(activity);
      const retained = availableJobs(
        useStore.getState().jobs,
        currentProfile,
        currentFeedback,
        {
          includeUnknownRemote: currentSettings.includeUnknownRemote,
          minScore: currentSettings.minScore
        }
      );
      // The feed's own per-source report for the run. Only trusted when the feed
      // read itself succeeded — a failed read leaves the previous snapshot's
      // report behind, and the task-level error row already covers that.
      const feedHealth = getScheduledFeedHealth();
      const feedResult = results.find((result) => result.name === 'Scheduled feed');
      const feedSources = feedResult?.status === 'ok' ? feedHealth?.sources ?? [] : [];
      const report: ScanReport = {
        startedAt,
        finishedAt: new Date().toISOString(),
        fetched: results.reduce((sum, result) => sum + result.jobs.length, 0),
        added,
        updated,
        sources: buildScanSourceRows(results, retained, feedSources),
        scheduledFeed: feedResult?.status === 'ok' ? feedHealth : undefined
      };
      recordScan(report);
      if (!silent) {
        const failed = report.sources.filter((result) => result.status === 'error');
        if (failed.length) {
          toast(`Could not update ${failed.map((result) => result.name).join(', ')}. See Settings › Sources.`);
        } else {
          toast(
            added
              ? `${added} new role${added === 1 ? '' : 's'} found`
              : report.fetched
                ? `Scan complete — ${report.fetched} listings checked, no new roles`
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
