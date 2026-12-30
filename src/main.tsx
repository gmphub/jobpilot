import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './styles/global.css';

// Serve only an inert message when another page embeds the workspace.
// A host supporting response headers should also set frame-ancestors 'none'.
if (window.self !== window.top) {
  document.getElementById('root')!.textContent = 'Open JobPilot in its own tab.';
} else {
  registerSW({
    immediate: true,
    onNeedRefresh() {
      window.dispatchEvent(new Event('jobpilot:update-available'));
    }
  });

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

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
