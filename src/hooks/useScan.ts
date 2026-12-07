import { useCallback, useState } from 'react';
import { useStore } from '../store/useStore';
import { isSyncConfigured, syncFromGitHub } from '../lib/githubSync';
import { dedupeJobs, filterRelevant, scanSources } from '../lib/sources';
import { isExcludedByFeedback, isExcludedByProfile, isItalyEligibleRemote, isPipelineJob } from '../lib/scoring';
import { toast } from '../components/Toast';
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
      // Align with the shared GitHub backup first so this browser scans on top of
      // the latest jobs/pipeline changes from the other browsers.
      if (isSyncConfigured()) {
        const sync = await syncFromGitHub();
        if (!sync.ok && !silent) {
          toast(`GitHub sync failed (${sync.message}) — scanning local data`);
        }
      }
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
      const successful = results.filter((result) => result.status === 'ok');
      syncSourceActivity(
        successful.map((result) => result.name),
        successful.flatMap((result) => result.jobs.map((job) => job.id))
      );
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
        }))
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
