import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { prepareBrowserWorkspace, waitForLocalSave } from './lib/localWorkspace';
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

  const root = document.getElementById('root')!;
  root.textContent = 'Restoring your local workspace…';

  async function start() {
    await prepareBrowserWorkspace();
    const [{ default: App }, { useStore }] = await Promise.all([import('./App'), import('./store/useStore')]);
    await waitForLocalSave();
    if (!useStore.persist?.hasHydrated()) throw new Error('Local workspace could not be restored');

    // Optional cleanup must not lock users out of a valid IndexedDB copy.
    try {
      for (const key of ['github-gist-id', 'github-gist-token', 'github-gist-last-sync']) {
        localStorage.removeItem(key);
      }
    } catch { /* Web Storage can be disabled independently of IndexedDB. */ }

    try {
      const redirect = sessionStorage.getItem('spa-redirect');
      if (redirect) {
        sessionStorage.removeItem('spa-redirect');
        const base = import.meta.env.BASE_URL.replace(/\/$/, '');
        window.history.replaceState(null, '', base + redirect);
      }
    } catch { /* Keep the current route if session storage is disabled. */ }

    ReactDOM.createRoot(root).render(
      <React.StrictMode>
        <App />
      </React.StrictMode>
    );
  }

  void start().catch(() => {
    root.setAttribute('role', 'alert');
    root.textContent = 'JobPilot could not open your workspace. Automatic sync is paused in this tab. Keep your site data and retry.';
    const retry = document.createElement('button');
    retry.textContent = 'Retry';
    retry.onclick = () => window.location.reload();
    root.append(' ', retry);
  });
}
