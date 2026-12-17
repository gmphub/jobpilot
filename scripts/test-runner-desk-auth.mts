import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { waitForJobPilotDesk } from '../runner/jobpilot-apply-url.mts';

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent('<button>Continue with Google</button>');
  setTimeout(() => {
    void page.evaluate(() => {
      document.body.innerHTML = '<section><button data-jobpilot-send="draft-1">Apply</button></section>';
    });
  }, 700);
  const signedIn = await waitForJobPilotDesk(page, 5_000);
  assert.deepEqual(signedIn, { ready: true, reason: 'ready' }, 'waits through sign-in and continues when the Apply button appears');

  await page.setContent('<p>This job is no longer available.</p>');
  const missing = await waitForJobPilotDesk(page, 12_000);
  assert.deepEqual(missing, { ready: false, reason: 'missing-job' }, 'reports a missing job rather than a blank post');

  await page.setContent('<button>Continue with Google</button>');
  const timeout = await waitForJobPilotDesk(page, 800);
  assert.deepEqual(timeout, { ready: false, reason: 'signin' }, 'clearly reports an incomplete JobPilot sign-in');

  console.log('Runner desk auth passed: sign-in wait, job hydration, missing-job diagnosis and sign-in timeout.');
} finally {
  await browser.close();
}
