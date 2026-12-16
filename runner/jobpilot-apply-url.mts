/**
 * Entry point for the jobpilot-runner:// URL scheme.
 *
 * One click on Apply in the web app (in ANY browser, including GitHub Pages) asks macOS to open
 * `jobpilot-runner://apply?job=<id>`. LaunchServices hands it to the JobPilot Runner app created by
 * runner/install-runner-app.command, whose script runs this file with the URL as its only argument.
 *
 * Everything after that is the ordinary runner machinery, unchanged: attach over CDP to the window
 * the owner signed into (opening the runner's Edge window first when nothing is listening, and
 * falling back to a persistent context exactly like start()), connect the desk bindings, then open
 * the JobPilot apply page for that job. The click on the real Apply button comes from Playwright —
 * a trusted input event (`event.isTrusted` true), the same kind of click the page's trusted-click
 * guard demands — so the page runs its own send() path, records its own receipt and shows its own
 * progress. Nothing here ever synthesizes a click from page JS: that is not trusted and must never
 * trigger a send.
 */
import { chromium, type Page } from 'playwright';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  JOBPILOT_HOME,
  attachToBrowser,
  portIsOpen,
  profileDir,
  startBrowser,
  waitForPort
} from './launcher.mts';
import { connectDesk } from './selected.mts';
import type { Receipt } from '../src/lib/selectedSubmission';

/** The job id of a `jobpilot-runner://apply?job=<id>` URL, or undefined when it is not one. */
export function jobIdFromUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'jobpilot-runner:') return undefined;
    if ((url.host || url.pathname.replace(/^\/+/, '')).toLowerCase() !== 'apply') return undefined;
    return url.searchParams.get('job')?.trim() || undefined;
  } catch {
    return undefined;
  }
}

const FINISH_CAP = 45 * 60_000; // preparation (10 min) + the supervised wait (30 min) + slack.

/**
 * The send runs inside this process (the desk binding drives it), so the process must stay alive
 * until the outcome is recorded. The desk page keeps `[data-pending-send]` for the whole pending
 * attempt — progress receipts keep it pending on purpose — and it disappears the moment the final
 * receipt is recorded. If the owner closes the desk tab mid-send, the attempt id read before that
 * still lets this watch the receipt file the send writes before returning.
 */
async function waitForSendToFinish(desk: Page, receiptsDir: string): Promise<void> {
  const deadline = Date.now() + FINISH_CAP;
  let attemptId: string | undefined;
  let seen: string | undefined;
  let firstFileRead = true;
  for (;;) {
    if (Date.now() >= deadline) {
      console.log('The runner stops waiting. The send, if still running, keeps its own receipt.');
      return;
    }
    if (!desk.isClosed()) {
      const pending = desk.locator('[data-pending-send]').first();
      attemptId = (await pending.getAttribute('data-pending-send').catch(() => undefined)) ?? attemptId;
      if (attemptId && (await pending.count().catch(() => 1)) === 0) return; // outcome recorded
    }
    if (attemptId) {
      let raw: string | undefined;
      try {
        raw = readFileSync(join(receiptsDir, attemptId + '.json'), 'utf8');
      } catch {
        raw = undefined;
      }
      if (raw !== undefined) {
        if (!firstFileRead && raw !== seen) {
          try {
            const receipt = JSON.parse(raw) as Receipt;
            if (receipt.result && receipt.result !== 'ready') return; // file says the send ended
          } catch {
            /* a partially written receipt is retried on the next poll */
          }
        }
        seen = raw;
        firstFileRead = false;
      }
    }
    await new Promise((done) => setTimeout(done, 2000));
  }
}

/**
 * The URL-scheme twin of start(): one window, one runner, but opened straight onto the apply page
 * of one job, where the runner itself makes the one trusted Apply click.
 */
export async function startApply(jobId: string) {
  const profile = profileDir();
  const receiptsDir = join(profile, 'jobpilot-receipts');
  if (!(await portIsOpen())) {
    console.log('No runner window is open. Opening Edge with the debugging port…');
    startBrowser();
    await waitForPort();
  }
  const attached = await attachToBrowser();
  let desk: Page;
  if (attached) {
    // The window was just opened by startBrowser(): its own first tab loads the JobPilot home a
    // moment after the debugging port answers, so prefer it over the tab attachToBrowser had to
    // create when it could not see the first one yet. One JobPilot tab, not two.
    if (!attached.reused) {
      for (let wait = 0; wait < 12; wait += 1) {
        const opened = attached.context
          .pages()
          .find((page) => page !== attached.desk && page.url().startsWith(JOBPILOT_HOME));
        if (opened) {
          await attached.desk.close().catch(() => {});
          attached.desk = opened;
          break;
        }
        await new Promise((done) => setTimeout(done, 250));
      }
    }
    desk = attached.desk;
    console.log(
      `Attached to your browser window on port ${attached.port}${
        attached.reused ? '. Employer forms open as new tabs in this window.' : ' and opened the JobPilot tab in it.'
      }`
    );
  } else {
    console.log('No browser to attach to. Starting the runner window itself…');
    const context = await chromium.launchPersistentContext(profile, {
      channel: 'msedge',
      headless: false,
      viewport: null
    });
    desk = await context.newPage();
  }
  await connectDesk(desk, receiptsDir);
  await desk.goto(JOBPILOT_HOME + 'apply/' + encodeURIComponent(jobId), { waitUntil: 'domcontentloaded' });
  await desk.bringToFront().catch(() => {});

  // The Apply button only renders once the draft is ready to send (or a previous attempt is
  // blocked). If it never appears, the page says why — show that instead of a stack trace.
  const send = desk.locator('button[data-jobpilot-send]');
  if (!(await send.waitFor({ timeout: 30_000 }).catch(() => false))) {
    const section = desk.locator('section[aria-label="Selected application"]');
    const text = await section.innerText().catch(() => '');
    console.error(
      'JobPilot did not offer an Apply button for this job. The application page says:\n' +
        (text.trim() || '(the page did not load — is the runner window signed in to JobPilot?)')
    );
    process.exitCode = 1;
    return;
  }
  const until = Date.now() + 30_000;
  while (!(await send.isEnabled().catch(() => false))) {
    if (Date.now() >= until) {
      const section = desk.locator('section[aria-label="Selected application"]');
      const text = await section.innerText().catch(() => '');
      console.error(
        'The Apply button stayed disabled. The application page says:\n' + (text.trim() || '(no reason shown)')
      );
      process.exitCode = 1;
      return;
    }
    await desk.waitForTimeout(250);
  }
  // The trusted click. Playwright dispatches a real input event, so the page's own guard
  // (event.isTrusted on button[data-jobpilot-send]) lets the send through exactly as when the
  // owner clicks it themselves.
  await send.click();
  console.log('Apply clicked. The employer form opens as a new tab in this window.');
  console.log('The runner stays open until the send finishes; you click Submit yourself.');
  await waitForSendToFinish(desk, receiptsDir);
  console.log('The runner is done for this application.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const jobId = process.argv[2] ? jobIdFromUrl(process.argv[2]) : undefined;
  if (!jobId) {
    console.error(
      'Usage: jobpilot-apply-url.mts "jobpilot-runner://apply?job=<id>" — the URL the web app hands over.'
    );
    process.exitCode = 1;
  } else {
    console.log(`JobPilot runner: preparing the application for job ${jobId}…`);
    startApply(jobId).catch((error) => {
      console.error(`JobPilot runner could not start: ${error.message}`);
      process.exitCode = 1;
    });
  }
}
