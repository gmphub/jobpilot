import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { isOwner } from '../lib/access';
import { agentQueue, type AgentPolicy, type AgentRow } from '../lib/agentQueue';
import { applicationView } from '../lib/applicationHistory';
import { linkedInReviewView } from '../lib/linkedInReview';
import { applicationInbox } from '../lib/applicationInbox';
import { firebaseDb } from '../lib/firebase';
import { useStore } from '../store/useStore';

type Helpers = Pick<typeof import('../lib/agentDesk'), 'filterKey' | 'coveredAlerts' | 'filteredQueueKeys'>;
type Snapshot = { uid: string; policy: AgentPolicy | null; rows: AgentRow[]; helpers: Helpers };
const local = applicationInbox([]);
export const ApplicationInbox = createContext({ select: local.select, summary: '', unavailable: false, applications: undefined as ReturnType<typeof applicationView> | undefined });

// Layout owns the subscription. Only the selector, counts and history projection reach
// the rendered views. Private answers, leases and receipts stay out of Zustand.
export function useApplicationInbox(uid: string, offline: boolean) {
  const jobs = useStore(s => s.jobs);
  const settings = useStore(s => s.settings);
  const profile = useStore(s => s.profile);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [failed, setFailed] = useState(false);
  const [scope, setScope] = useState('');

  useEffect(() => {
    setSnapshot(undefined);
    setFailed(false);
    if (!isOwner(uid)) return;
    let live = true;
    let stop: (() => void) | undefined;
    const fail = () => { if (live) setFailed(true); };
    // Keep the separately verified runner bundle lazy for non-owner sessions.
    void import('../lib/agentDesk').then(({ filterKey, coveredAlerts, filteredQueueKeys }) => {
      if (!live) return;
      const helpers = { filterKey, coveredAlerts, filteredQueueKeys };
      stop = agentQueue(firebaseDb, uid).watch((policy, rows) => {
        if (live) setSnapshot({ uid, policy, rows, helpers });
      }, fail);
    }).catch(fail);
    return () => { live = false; stop?.(); };
  }, [uid]);

  const helpers = snapshot?.uid === uid ? snapshot.helpers : undefined;
  useEffect(() => {
    if (!helpers) return;
    let live = true;
    setScope('');
    void helpers.filterKey(useStore.getState()).then(value => {
      if (live) setScope(value);
    }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [helpers, settings, profile]);

  return useMemo(() => {
    const unavailable = isOwner(uid) && (failed || offline);
    const queue = snapshot?.uid === uid ? {
      ...snapshot, hiddenReviews: linkedInReviewView(useStore.getState(), snapshot.rows, snapshot.policy).hidden,
      scope: unavailable ? '' : scope, covered: snapshot.helpers.coveredAlerts(jobs, snapshot.rows)
    } : undefined;
    if (queue) {
      const filtered = queue.helpers.filteredQueueKeys(useStore.getState(), queue.rows);
      for (const key of filtered) queue.covered.add(key);
    }
    const { select, summary } = applicationInbox(jobs, queue);
    const ownerRows = snapshot?.uid === uid && snapshot.policy?.uid === uid
      ? snapshot.rows.filter(row => row.uid === uid && row.started === snapshot.policy?.started)
      : [];
    return { select, summary, unavailable, applications: applicationView(jobs, ownerRows) };
  }, [jobs, snapshot, uid, scope, failed, offline, settings, profile]);
}

export function useApplications() {
  const view = useContext(ApplicationInbox).applications;
  const jobs = useStore(s => s.jobs);
  return useMemo(() => view ?? applicationView(jobs), [view, jobs]);
}
