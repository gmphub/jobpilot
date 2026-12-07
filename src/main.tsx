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

import { isSyncConfigured, installAutoSync, syncFromGitHub } from './lib/githubSync';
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

// Application tracker: the autofill bookmarklet opens #applied=<jobId>&ats=<form url>
// when the user presses the form's submit button. Record it and move the job to Pipeline.
if (window.location.hash.startsWith('#applied=')) {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const jobId = params.get('applied') ?? '';
  const ats = params.get('ats') ?? '';
  if (jobId) {
    useStore.getState().markJobApplied(jobId, {
      applicationUrl: ats || undefined
    });
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    window.dispatchEvent(new CustomEvent('jobpilot:applied', { detail: jobId }));
  }
}

// Auto-push local changes to the shared Gist (debounced) and pull the latest
// merged state on launch so every browser converges on the same data.
installAutoSync();
if (isSyncConfigured()) {
  void syncFromGitHub().then((result) => {
    if (!result.ok) console.warn('Initial GitHub sync failed:', result.message);
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
