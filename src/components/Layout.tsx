import { useExtensionJobs } from '../hooks/useExtensionJobs';
import { localSaveStatus } from '../lib/localWorkspace';
import { useContactProfile } from './ExtensionReport';
import { needsGmailReconnect } from '../lib/sourceHealth';
import { useEmployerReceipts } from '../hooks/useEmployerReceipts';
import { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Bell, Menu, Monitor, Moon, RefreshCw, Sun, X } from 'lucide-react';
import { useStore } from '../store/useStore';
import { useScan } from '../hooks/useScan';
import { ApplicationInbox, useApplicationInbox } from '../hooks/useApplicationInbox';
import { availableJobs } from '../lib/scoring';
import { observeFirebaseUser, signInToFirebase, signOutOfFirebase, startFirebaseSync, stopFirebaseSync } from '../lib/firebaseSync';
import type { User } from 'firebase/auth';
import { getRunnerApprovedBatches, prepareRunnerBatchSelection, persistRunnerBatchExecution, recordRunnerBatchReceipt, persistRunnerBatchState, checkRunnerBatchItem, verifyRunnerBatchItem, isRunnerBatchLive, recoverRunnerBatchBeforeSubmit } from '../lib/batchRunnerBridge';

const NAV = [
  { num: '01', label: 'Dashboard', path: '/' },
  { num: '02', label: 'Job feed', path: '/feed' },
  { num: '03', label: 'Freelance & contracts', path: '/freelance' },
  { num: '04', label: 'Pipeline', path: '/pipeline' },
  { num: '05', label: 'Applications', path: '/applications' },
  { num: '06', label: 'CV studio', path: '/cv' },
  { num: '07', label: 'Cover letters', path: '/cover-letter' },
  { num: '08', label: 'Interview desk', path: '/interview' },
  { num: '09', label: 'Automation', path: '/automation' },
  { num: '10', label: 'Settings', path: '/settings' },
  { num: '11', label: 'Batch review', path: '/batch' }
];

const TITLES: Record<string, string> = {
  '/': 'Dashboard',
  '/feed': 'Job feed',
  '/freelance': 'Freelance & contracts',
  '/pipeline': 'Pipeline',
  '/applications': 'Applications',
  '/applications/settings': 'Apply settings',
  '/cv': 'CV studio',
  '/cover-letter': 'Cover letters',
  '/interview': 'Interview desk',
  '/automation': 'Automation',
  '/settings': 'Settings',
  '/batch': 'Batch review'
};

export function Layout() {
  useEmployerReceipts();
  // The dedicated desktop Runner can inspect only authenticated, owner-bound batch records.
  // Its per-job preparation bridge rechecks the manifest and live document bytes immediately
  // before the employer page is opened.
  useEffect(() => {
    window.jobPilotBatchSnapshot = getRunnerApprovedBatches;
    window.jobPilotPrepareBatchItem = prepareRunnerBatchSelection;
    window.jobPilotPersistBatchExecution = persistRunnerBatchExecution;
    window.jobPilotRecordBatchReceipt = recordRunnerBatchReceipt;
    window.jobPilotPersistBatchState = persistRunnerBatchState;
    window.jobPilotCheckBatchItem = checkRunnerBatchItem;
    window.jobPilotVerifyBatchItem = verifyRunnerBatchItem;
    window.jobPilotBatchLive = isRunnerBatchLive;
    window.jobPilotRecoverBatchBeforeSubmit = recoverRunnerBatchBeforeSubmit;
    return () => {
      delete window.jobPilotBatchSnapshot;
      delete window.jobPilotPrepareBatchItem;
      delete window.jobPilotPersistBatchExecution;
      delete window.jobPilotRecordBatchReceipt;
      delete window.jobPilotPersistBatchState;
      delete window.jobPilotCheckBatchItem;
      delete window.jobPilotVerifyBatchItem;
      delete window.jobPilotBatchLive;
      delete window.jobPilotRecoverBatchBeforeSubmit;
    };
  }, []);
  const location = useLocation();
  const drafts = useStore(s => s.applicationDrafts);
  useEffect(() => {
    const read = window.jobPilotReceipt;
    if (!read) return;
    const pending = Object.values(drafts).filter(d => d.sendAttempt?.status === 'pending');
    if (!pending.length) return;
    const recover = () => {
      for (const draft of pending) {
        void read(draft.sendAttempt!.id).then(receipt => {
          if (receipt) useStore.getState().recordReceipt(receipt);
        }).catch(() => undefined);
      }
    };
    recover();
    const timer = window.setInterval(recover, 5000);
    return () => window.clearInterval(timer);
  }, [drafts]);
  const jobs = useStore((state) => state.jobs);
  const profile = useStore((state) => state.profile);
  const irrelevantFeedback = useStore((state) => state.irrelevantFeedback);
  const includeUnknownRemote = useStore((state) => state.settings.includeUnknownRemote);
  const minScore = useStore((state) => state.settings.minScore);
  const settings = useStore((state) => state.settings);
  const lastScan = useStore((state) => state.lastScan);
  const updateSettings = useStore((state) => state.updateSettings);
  const { run, busy } = useScan();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [batchAlerts, setBatchAlerts] = useState<string[]>([]);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [storageStatus, setStorageStatus] = useState(localSaveStatus);
  useEffect(() => {
    const refresh = () => setStorageStatus(localSaveStatus());
    window.addEventListener('jobpilot:local-save-status', refresh);
    refresh();
    return () => window.removeEventListener('jobpilot:local-save-status', refresh);
  }, []);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  useEffect(() => {
    if (!firebaseUser || !window.jobPilotRunner) return;
    let disposed = false;
    // A feed deployment can retire hashed assets while a desktop is idle.
    // Load the CV and letter code in this document before exposing any claim.
    // Only the isolated runner gets this extra load. Never reload an owner tab.
    void Promise.all([import('../lib/agentDesk'), import('../lib/agentMaterials')]).then(([{ createDesk }]) => {
      if (!disposed) window.jobPilotAgent = createDesk(firebaseUser.uid, () => run(true));
    }, () => {
      if (!disposed) window.dispatchEvent(new Event('jobpilot:runner-assets-unavailable'));
    });
    return () => {
      disposed = true;
      window.jobPilotAgent?.stop();
      delete window.jobPilotAgent;
    };
  }, [firebaseUser, run]);

  const [firebaseBusy, setFirebaseBusy] = useState(false);
  const [firebaseStatus, setFirebaseStatus] = useState<{ status: string; message?: string; at?: string }>({ status: 'signed-out' });

  const inbox = useApplicationInbox(firebaseUser?.uid ?? '', firebaseStatus.status === 'offline' || firebaseStatus.status === 'error');
  const counts = useMemo(
    () => ({
      feed: inbox.select(availableJobs(jobs, profile, irrelevantFeedback, { includeUnknownRemote, minScore })).length,
      freelance: availableJobs(jobs, profile, irrelevantFeedback, { includeUnknownRemote, minScore, channel: 'freelance' }).length,
      pipeline: inbox.applications.active.length
    }),
    [jobs, profile, irrelevantFeedback, includeUnknownRemote, minScore, inbox]
  );
  const available = counts.feed;

  useEffect(() => {
    const root = document.documentElement;
    const apply = () => {
      const resolved =
        settings.theme === 'system'
          ? window.matchMedia('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light'
          : settings.theme;
      root.dataset.theme = resolved;
    };
    apply();
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [settings.theme]);

  useEffect(() => {
    const onBatchNotification = (event: Event) => {
      const message = (event as CustomEvent<{ message?: string }>).detail?.message;
      if (message) setBatchAlerts(current => [message, ...current].slice(0, 8));
    };
    window.addEventListener('jobpilot:batch-notification', onBatchNotification);
    return () => window.removeEventListener('jobpilot:batch-notification', onBatchNotification);
  }, []);

  useEffect(() => {
    setOpen(false);
    setNotificationsOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const onUpdate = () => setUpdateAvailable(true);
    window.addEventListener('jobpilot:update-available', onUpdate);
    return () => window.removeEventListener('jobpilot:update-available', onUpdate);
  }, []);


  useEffect(() => {
    startFirebaseSync();
    const stopUserObserver = observeFirebaseUser(setFirebaseUser);
    const onStatus = (event: Event) => setFirebaseStatus((event as CustomEvent<{ status: string; message?: string; at?: string }>).detail ?? { status: 'signed-out' });
    window.addEventListener('jobpilot:firebase-status', onStatus);
    return () => {
      window.removeEventListener('jobpilot:firebase-status', onStatus);
      stopUserObserver();
      stopFirebaseSync();
    };
  }, []);

  async function handleFirebaseAuth() {
    setFirebaseBusy(true);
    try {
      if (firebaseUser) await signOutOfFirebase();
      else await signInToFirebase();
    } catch (error) {
      window.dispatchEvent(new CustomEvent('jobpilot:firebase-error', { detail: error instanceof Error ? error.message : 'Firebase sign-in failed' }));
    } finally {
      setFirebaseBusy(false);
    }
  }

  useEffect(() => {
    if (!settings.scanOnOpen) return;

    // Keep the installed app current without requiring a page refresh.
    void run(true);
    const interval = window.setInterval(() => void run(true), 30 * 60 * 1000);
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const finishedAt = useStore.getState().lastScan?.finishedAt;
      if (!finishedAt || Date.now() - new Date(finishedAt).getTime() >= 30 * 60 * 1000) void run(true);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [settings.scanOnOpen, run]);

  const title = location.pathname.startsWith('/jobs/') ? 'Job detail' : TITLES[location.pathname] ?? 'JobPilot';

  useExtensionJobs(Boolean(firebaseUser));
  useContactProfile(profile, '', Boolean(firebaseUser));
  const reconnectGmail = lastScan?.scheduledFeed?.sources.some(needsGmailReconnect) ?? false;

  return (
    <div className="shell" data-contact-profile={firebaseUser ? 'ready' : undefined}>
      <aside className={`sidebar ${open ? 'open' : ''}`}>
        <button className="btn btn-icon sidebar-close" onClick={() => setOpen(false)} aria-label="Close menu" title="Close menu">
          <X size={16} />
        </button>
        <div className="brand">
          <div className="brand-mark">
            Job<span style={{ fontStyle: 'italic' }}>Pilot</span>
            <span className="dot" />
          </div>
          <div className="brand-sub">gmp · Remote LXD / ID desk</div>
        </div>
        <nav className="nav" aria-label="Main">
          <div className="nav-label">Workspace</div>
          {NAV.map((item) => (
            <NavLink key={item.path} to={item.path} end={item.path === '/'} onClick={() => setOpen(false)} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
              <span className="nav-num">{item.num}</span>
              <span className="nav-text">{item.label}</span>
              {item.path === '/feed' && counts.feed ? <span className="nav-count">{counts.feed}</span> : null}
              {item.path === '/freelance' && counts.freelance ? <span className="nav-count">{counts.freelance}</span> : null}
              {item.path === '/freelance' && counts.freelance ? <span className="nav-count">{counts.freelance}</span> : null}
              {item.path === '/pipeline' && counts.pipeline ? <span className="nav-count" title="Active roles, including saved jobs and drafts">{counts.pipeline}</span> : null}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          LOCAL-FIRST · v1.1
          <br />
          {window.jobPilotSend && <strong style={{ display: 'block' }}>Submission runner connected</strong>}
          <div>
            {storageStatus === 'restored' && 'Local copy restored.'}
            {storageStatus === 'saving' && 'Saving on this device…'}
            {storageStatus === 'saved' && 'Saved on this device.'}
          </div>
          {storageStatus === 'failed' && <p role="alert">Local save unavailable. Export a backup from Settings before closing this tab.</p>}
          {firebaseUser ? (firebaseStatus.status === 'error' ? firebaseStatus.message || 'Workspace sync failed.' : firebaseStatus.status === 'synced' ? 'Workspace synced.' : 'Signed in · see sync status above.') : 'Your workspace stays local until you sign in.'}
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <button className="btn btn-icon mobile-menu" onClick={() => setOpen((value) => !value)} aria-label="Toggle menu">
            {open ? <X size={16} /> : <Menu size={16} />}
          </button>
          <div className="crumbs">
            JobPilot / <strong>{title}</strong>
          </div>
          <div className="topbar-actions">
            <button className="btn btn-ghost btn-sm" onClick={() => void handleFirebaseAuth()} disabled={firebaseBusy} title={firebaseUser ? `Signed in${firebaseUser.email ? ` · ${firebaseUser.email}` : ''}` : 'Use Firebase account sync'}>
              {firebaseBusy ? 'Signing in…' : firebaseUser ? (
                <>
                  <span className="live-dot" aria-hidden="true" />
                  {available} job{available === 1 ? '' : 's'} available
                </>
              ) : 'Sign in to sync'}
            </button>
            {firebaseUser ? (
              <span className={`mono sync-status sync-status-${firebaseStatus.status}`} title={firebaseStatus.message ?? 'Firebase sync status'} aria-live="polite">
                {firebaseStatus.status === 'saving' ? 'Saving…' : firebaseStatus.status === 'synced' ? 'Synced' : firebaseStatus.status === 'connecting' ? 'Connecting…' : firebaseStatus.status === 'offline' ? 'Offline · pending' : firebaseStatus.status === 'error' ? 'Sync error' : firebaseStatus.status}
              </span>
            ) : null}
            {updateAvailable ? (
              <button
                className="btn btn-sm"
                onClick={() => { void navigator.serviceWorker?.getRegistration().then((registration) => registration?.update()).finally(() => window.location.reload()); }}
                title="Reload to activate the published update"
              >
                Update available
              </button>
            ) : null}
            <button className="btn btn-ghost btn-sm" onClick={() => run()} disabled={busy} title="Refresh all enabled sources">
              <RefreshCw size={13} className={busy ? 'spin' : ''} />
              {busy ? 'Scanning…' : 'Scan now'}
            </button>
            <div className="notification-wrap">
              <button
                className="btn btn-icon notification-button"
                onClick={() => setNotificationsOpen((value) => !value)}
                aria-label="Open notifications"
                aria-expanded={notificationsOpen}
                title="Notifications"
              >
                <Bell size={15} />
                {lastScan?.sources.some((source) => source.status === 'error') || batchAlerts.length ? <span className="notification-dot" /> : null}
              </button>
              {notificationsOpen ? (
                <div className="notification-menu" role="menu" aria-label="Notifications">
                  <div className="notification-menu-head">
                    <strong>Notifications</strong>
                    <span className="mono">{lastScan ? `${lastScan.fetched} checked` : 'No scan yet'}</span>
                  </div>
                  {batchAlerts.map((message, index) => (
                    <div className="notification-item notification-error" key={index}>
                      <strong>Application paused — owner action required</strong>
                      <span>{message}</span>
                    </div>
                  ))}
                  {lastScan?.sources.some((source) => source.status === 'error') ? (
                    <div className="notification-item notification-error">
                      <strong>Some sources failed to update</strong>
                      <span>{lastScan.sources.filter((source) => source.status === 'error').map((source) => source.name).join(', ')}</span>
                      {reconnectGmail ? (
                        <span>
                          Google rejected Gmail access for LinkedIn alerts. Open Settings › Sources to reconnect.
                        </span>
                      ) : null}
                    </div>
                  ) : (
                    <div className="notification-item">
                      <strong>{lastScan ? 'Scan completed' : 'Ready to scan'}</strong>
                      <span>{lastScan ? `Last scan ${new Date(lastScan.finishedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Run a scan to refresh the feed.'}</span>
                    </div>
                  )}
                  <div className="notification-actions">
                    <button className="btn btn-ghost btn-sm" onClick={() => { setNotificationsOpen(false); navigate('/settings'); }}>
                      Source directory
                    </button>
                  </div>
                </div>
              ) : null}
            </div>
            <button
              className="btn btn-icon"
              onClick={() => updateSettings({ theme: settings.theme === 'dark' ? 'light' : settings.theme === 'light' ? 'dark' : 'system' })}
              aria-label="Toggle theme"
              title={`Theme: ${settings.theme} — click for ${settings.theme === 'dark' ? 'light' : settings.theme === 'light' ? 'dark' : 'system'}`}
            >
              {settings.theme === 'system' ? <Monitor size={15} /> : settings.theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </div>
        </header>
        <ApplicationInbox.Provider value={inbox}>
          <Outlet />
        </ApplicationInbox.Provider>
      </div>
    </div>
  );
}

