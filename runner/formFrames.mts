import type { Page } from 'playwright';
import { posting } from '../src/lib/posting';

// Advertising, login and third-party widgets on a real employer page cannot
// receive profile details or supply an application receipt.
export function applicationFrames(page: Page) {
  const parent = posting(page.url());
  return page.frames().filter(frame => {
    if (frame.isDetached()) return false;
    if (frame === page.mainFrame()) return true;
    if (!parent || frame.parentFrame() !== page.mainFrame()) return false;
    const target = posting(frame.url());
    if (target?.key === parent.key) return true;
    if (parent.site !== 'greenhouse') return false;
    try {
      const url = new URL(frame.url());
      const account = url.searchParams.get('for'), token = url.searchParams.get('token');
      return url.origin === 'https://job-boards.greenhouse.io' && !url.username && !url.password &&
        url.pathname === '/embed/job_app' && url.searchParams.getAll('token').length === 1 &&
        url.searchParams.getAll('for').length === 1 && !!account && !!token &&
        parent.key === 'greenhouse/' + account + '/jobs/' + token;
    } catch { return false; }
  });
}
