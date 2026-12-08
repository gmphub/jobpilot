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

import { useStore } from './store/useStore';

// Remove credentials left by pre-Firebase releases; Firebase is now the only account sync.
localStorage.removeItem('github-gist-id');
localStorage.removeItem('github-gist-token');
localStorage.removeItem('github-gist-last-sync');

// Restore SPA route after GitHub Pages 404 redirect
const redirect = sessionStorage.getItem('spa-redirect');
if (redirect) {
  sessionStorage.removeItem('spa-redirect');
  const base = import.meta.env.BASE_URL.replace(/\/$/, '');
  window.history.replaceState(null, '', base + redirect);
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

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
