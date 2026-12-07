import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './styles/global.css';

registerSW({
  immediate: true,
  onNeedRefresh() {
    window.dispatchEvent(new Event('jobpilot:update-available'));
  }
});

import { isSyncConfigured, pushWorkspaceToGitHub } from './lib/githubSync';
import { useStore } from './store/useStore';

// Restore SPA route after GitHub Pages 404 redirect
const redirect = sessionStorage.getItem('spa-redirect');
if (redirect) {
  sessionStorage.removeItem('spa-redirect');
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  window.history.replaceState(null, '', base + redirect);
}

// One-time sync setup via URL hash: #setup-sync=<token>
if (window.location.hash.startsWith('#setup-sync=')) {
  const token = decodeURIComponent(window.location.hash.slice('#setup-sync='.length)).trim();
  if (token) {
    localStorage.setItem('github-gist-token', token);
    localStorage.setItem('github-gist-id', 'a73fa25b1880ad0f638a54b305500809');
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    window.dispatchEvent(new CustomEvent('jobpilot:sync-connected'));
  }
}

// Auto-sync to GitHub when configured (debounced)
let syncTimer: number | undefined;
let lastSynced = '';
useStore.subscribe((state) => {
  if (!isSyncConfigured()) return;
  // Only sync meaningful workspace changes
  const snapshot = JSON.stringify({
    jobs: state.jobs,
    profile: state.profile,
    settings: state.settings,
    preps: state.preps,
    cvs: state.cvs,
    applicationDrafts: state.applicationDrafts,
    irrelevantFeedback: state.irrelevantFeedback,
    applicationRules: state.applicationRules,
  });
  if (snapshot === lastSynced) return;
  window.clearTimeout(syncTimer);
  syncTimer = window.setTimeout(async () => {
    const result = await pushWorkspaceToGitHub();
    if (result.ok) {
      lastSynced = snapshot;
      window.dispatchEvent(new CustomEvent('jobpilot:synced', { detail: result.message }));
    } else {
      console.warn('Auto-sync failed:', result.message);
      window.dispatchEvent(new CustomEvent('jobpilot:sync-error', { detail: result.message }));
    }
  }, 1500);
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
