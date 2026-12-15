import { useCallback, useState } from 'react';
import { useStore } from '../store/useStore';
import { dedupeJobs, filterRelevant, getScheduledFeedHealth, scanSources } from '../lib/sources';
import { isExcludedByFeedback, isExcludedByProfile, isItalyEligibleRemote, isPipelineJob } from '../lib/scoring';
import { toast } from '../components/Toast';
import { AUTO_DRAFT_LABEL, hasUserCoverLetter, planAutoDrafts } from '../lib/autoDraft';
import type { ScanReport } from '../types';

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
      const combined = filterRelevant(dedupeJobs(results.flatMap((result) => result.jobs))).filter(
        (job) =>
          isItalyEligibleRemote(job) &&
          !isExcludedByProfile(job, currentProfile) &&
          !isExcludedByFeedback(job, currentFeedback)
      );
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
      syncSourceActivity(activity);
      const retained = useStore.getState().jobs.filter(
        (job) => job.active !== false && isItalyEligibleRemote(job) && !isExcludedByProfile(job, currentProfile) && !isExcludedByFeedback(job, currentFeedback) && !isPipelineJob(job) && job.status !== 'dismissed' && job.status !== 'rejected'
      );
      const report: ScanReport = {
        startedAt,
        finishedAt: new Date().toISOString(),
        fetched: results.reduce((sum, result) => sum + result.jobs.length, 0),
        added,
        updated,
        sources: results.map((result) => ({
          name: result.name,
          status: result.status,
          count: result.jobs.length,
          visibleCount: retained.filter((job) => job.source === result.name).length,
          message: result.message
        })),
        scheduledFeed: getScheduledFeedHealth()
      };
      recordScan(report);
      if (!silent) {
        const failed = results.filter((result) => result.status === 'error');
        if (failed.length) {
          toast(`${failed.map((result) => result.name).join(', ')} needs browser access or re-authentication — see Settings › Source directory`);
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
