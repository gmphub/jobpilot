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
import type { Page } from 'playwright';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  JOBPILOT_HOME,
  attachToBrowser,
  cdpPort,
  endpointIsOpen,
  profileDir,
  startBrowser,
  waitForPort
} from './launcher.mts';
import { connectDesk } from './selected.mts';
import type { Receipt } from '../src/lib/selectedSubmission';
import { createRunnerHandoffServer, type RunnerHandoffServerState } from './handoffServer.mts';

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

/** The ID of a batch handoff URL, or undefined when it is not one. */
export function batchIdFromUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'jobpilot-runner:' || url.host.toLowerCase() !== 'batch') return undefined;
    const id = url.searchParams.get('batch')?.trim() || '';
    return /^[a-f0-9-]{36}$/i.test(id) ? id : undefined;
  } catch { return undefined; }
}

/** The one-time handoff code carried by the same custom URL. */
export function nonceFromUrl(raw: string): string | undefined {
  try {
    const url = new URL(raw.trim());
    if (url.protocol !== 'jobpilot-runner:') return undefined;
    const kind = (url.host || url.pathname.replace(/^\\/+/, '')).toLowerCase();
    if (kind !== 'apply' && kind !== 'batch') return undefined;
    const nonce = url.searchParams.get('nonce')?.trim() || '';
    return /^[a-zA-Z0-9-]{8,120}$/.test(nonce) ? nonce : undefined;
  } catch {
    return undefined;
  }
}


/**
 * Wait until the runner's JobPilot desk is authenticated and the requested job is hydrated.
 * The runner uses its own persistent Edge profile; a fresh profile has no Firebase session.
 * The owner signs into JobPilot once in that window. ATS credentials are never read from .env.
 */
export async function waitForJobPilotDesk(
  desk: Page,
  timeoutMs = 180_000,
  onSignIn?: () => void
): Promise<{ ready: boolean; reason: 'ready' | 'signin' | 'missing-job' | 'timeout' }> {
  const send = desk.locator('button[data-jobpilot-send]');
  const login = desk.getByRole('button', { name: 'Continue with Google', exact: true });
  const missing = desk.getByText('This job is no longer available.', { exact: true });
  const deadline = Date.now() + timeoutMs;
  let announcedLogin = false;
  let missingSince: number | undefined;

  while (Date.now() < deadline) {
    if (await send.isVisible().catch(() => false)) return { ready: true, reason: 'ready' };

    const needsLogin = await login.isVisible().catch(() => false);
    if (needsLogin && !announcedLogin) {
      announcedLogin = true;
      console.log('Sign in to JobPilot with your authorized Google account in this Edge window. The runner will continue automatically.');
      onSignIn?.();
    }

    const noJob = await missing.isVisible().catch(() => false);
    if (noJob && !needsLogin) {
      missingSince ??= Date.now();
      // Allow Firebase's first snapshot to hydrate before concluding the ID is absent.
      if (Date.now() - missingSince >= 8_000) return { ready: false, reason: 'missing-job' };
    } else {
      missingSince = undefined;
    }

    await desk.waitForTimeout(500);
  }

  return {
    ready: false,
    reason: (await login.isVisible().catch(() => false)) ? 'signin' : 'timeout'
  };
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
let handoffServer: ReturnType<typeof createRunnerHandoffServer> | undefined;

async function publishHandoff(jobId: string, nonce: string | undefined, state: RunnerHandoffServerState, detail: string) {
  if (!nonce || !handoffServer) return;
  try { await handoffServer.publish(jobId, nonce, state, detail); }
  catch (error) { console.warn('Could not publish JobPilot Runner handoff status:', (error as Error).message); }
}

export async function startBatch(batchId: string, nonce?: string) {
  const handoffId = 'batch:' + batchId;
  handoffServer = createRunnerHandoffServer();
  await handoffServer.ready;
  await publishHandoff(handoffId, nonce, 'started', 'The dedicated Runner started and is opening the approved batch in JobPilot.');
  const receiptsDir = join(profileDir(), 'jobpilot-receipts');
  if (!(await endpointIsOpen())) {
    console.log('No runner window is open. Opening Edge with the debugging port…');
    startBrowser();
    if (!(await waitForPort())) throw new Error(`Edge did not open the debugging port ${cdpPort()} within 20s.`);
  }
  const attached = await attachToBrowser();
  if (!attached) throw new Error(`No browser is listening on port ${cdpPort()}. The runner did not open a second profile.`);
  const desk = attached.desk;
  console.log(`Attached to the signed-in browser window on port ${attached.port}.`);
  await connectDesk(desk, receiptsDir);
  await desk.goto(JOBPILOT_HOME + 'batch?run=' + encodeURIComponent(batchId), { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await desk.bringToFront().catch(() => {});
  const button = desk.locator('button[data-jobpilot-batch-send][data-batch-id="' + batchId + '"]');
  const login = desk.getByRole('button', { name: 'Continue with Google', exact: true });
  const deadline = Date.now() + 180_000;
  let announced = false;
  while (Date.now() < deadline) {
    if (await button.isVisible().catch(() => false) && await button.isEnabled().catch(() => false)) break;
    if (await login.isVisible().catch(() => false) && !announced) {
      announced = true;
      console.log('Sign in to JobPilot with the authorized Google account in this Edge window. The approved batch will continue automatically.');
      await publishHandoff(handoffId, nonce, 'signin-required', 'Sign in to the authorized JobPilot workspace in this Edge window.');
    }
    await desk.waitForTimeout(500);
  }
  if (!(await button.isVisible().catch(() => false)) || !(await button.isEnabled().catch(() => false))) {
    await publishHandoff(handoffId, nonce, 'error', 'The approved batch was not ready in the signed-in workspace. No employer form was opened.');
    throw new Error('The approved batch is unavailable or not eligible in the signed-in JobPilot workspace. No employer form was opened.');
  }
  const ownerBatch = await desk.evaluate(async (id) => window.jobPilotReadBatch?.(id), batchId).catch(() => null);
  if (!ownerBatch?.batch?.approval || ownerBatch.ownerId !== ownerBatch.batch.manifest.ownerId ||
      ownerBatch.batch.approval.manifestSha256 !== ownerBatch.batch.manifestSha256) {
    await publishHandoff(handoffId, nonce, 'error', 'The stored owner approval could not be verified. No employer form was opened.');
    throw new Error('The stored batch approval is missing or invalid.');
  }
  await publishHandoff(handoffId, nonce, 'acknowledged', 'The Runner verified the stored owner approval and is starting the approved batch.');
  await button.click();
  console.log('The approved batch was handed to the Runner. Each eligible item is verified and processed independently.');
  const finishDeadline = Date.now() + 45 * 60_000;
  let finalState = '';
  while (Date.now() < finishDeadline) {
    finalState = await desk.locator('[data-batch-id="' + batchId + '"]').getAttribute('data-batch-state').catch(() => '') ?? '';
    if (['completed', 'partial', 'blocked'].includes(finalState)) break;
    await desk.waitForTimeout(1000);
  }
  if (!['completed', 'partial', 'blocked'].includes(finalState)) {
    await publishHandoff(handoffId, nonce, 'error', 'The Runner stopped waiting before batch receipts reached a final state. Check each item receipt; do not retry uncertain items.');
    throw new Error('Batch execution did not reach a final state before the Runner wait expired.');
  }
  console.log('Approved batch finished with state: ' + finalState + '. Check per-job receipts in Batch Review.');
}

export async function startApply(jobId: string, nonce?: string) {
  handoffServer = createRunnerHandoffServer();
  await handoffServer.ready;
  await publishHandoff(jobId, nonce, 'started', 'The dedicated Runner process started and is opening Edge.');
  const profile = profileDir();
  const receiptsDir = join(profile, 'jobpilot-receipts');
  if (!(await endpointIsOpen())) {
    console.log('No runner window is open. Opening Edge with the debugging port…');
    startBrowser();
    if (!(await waitForPort())) {
      throw new Error(
        `Edge did not open the debugging port ${cdpPort()} within 20s. If an Edge window is already using the runner profile, close it first; the runner did not start a second window on the same profile.`
      );
    }
  }
  const attached = await attachToBrowser();
  if (!attached) {
    throw new Error(
      `No browser is listening on port ${cdpPort()}. Open the runner window with runner/start-browser.command, then click Apply again. The runner did not start a second window on the same profile.`
    );
  }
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
  const desk = attached.desk;
  console.log(
    `Attached to your browser window on port ${attached.port}${
      attached.reused ? '. Employer forms open as new tabs in this window.' : ' and opened the JobPilot tab in it.'
    }`
  );
  console.log('Connecting the JobPilot desk bridge…');
  await connectDesk(desk, receiptsDir);
  console.log('Opening the JobPilot application page…');
  await desk.goto(JOBPILOT_HOME + 'apply/' + encodeURIComponent(jobId), {
    waitUntil: 'domcontentloaded',
    timeout: 20_000
  });
  console.log('Waiting for the JobPilot application page…');
  await desk.bringToFront().catch(() => {});

  // A fresh Edge profile is not signed into JobPilot. Do not mistake its SignIn page for an empty
  // application or wait 30 seconds and report a misleading blank-post error.
  const deskState = await waitForJobPilotDesk(desk, 180_000, () => {
    void publishHandoff(jobId, nonce, 'signin-required', 'The Runner is open. Sign in to JobPilot in the dedicated Edge window; the handoff will continue automatically.');
  });
  if (!deskState.ready) {
    const section = desk.locator('section[aria-label="Selected application"]');
    const text = await section.innerText().catch(() => '');
    if (deskState.reason === 'signin') {
      console.error('JobPilot sign-in was not completed. Sign in with the authorized Google account in this Edge window, then click Apply again.');
    } else if (deskState.reason === 'missing-job') {
      console.error(
        `Job ${jobId} is not present in the signed-in JobPilot workspace. Confirm that this Google account owns the workspace and that the job exists in its Feed/Pipeline. The runner did not open an employer page.`
      );
    } else {
      console.error('JobPilot did not finish loading the application desk. Check the Edge window and Firebase connection.');
    }
    if (text.trim()) console.error('Application page: ' + text.trim());
    await publishHandoff(jobId, nonce, deskState.reason === 'missing-job' ? 'missing-job' : 'error',
      deskState.reason === 'missing-job' ? 'The signed-in JobPilot workspace does not contain this job.' : 'The JobPilot desk did not become ready in the dedicated Edge window.');
    process.exitCode = 1;
    return;
  }
  await publishHandoff(jobId, nonce, 'acknowledged', 'The dedicated Runner is attached to the signed-in JobPilot desk and this job is ready.');

  const send = desk.locator('button[data-jobpilot-send]');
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
  const rawUrl = process.argv[2] ?? '';
  const jobId = rawUrl ? jobIdFromUrl(rawUrl) : undefined;
  const batchId = rawUrl ? batchIdFromUrl(rawUrl) : undefined;
  const nonce = rawUrl ? nonceFromUrl(rawUrl) : undefined;
  if (batchId) {
    console.log(`JobPilot runner: verifying the approved batch ${batchId}…`);
    startBatch(batchId, nonce).catch(async (error) => {
      console.error(`JobPilot batch runner could not start: ${error.message}`);
      await publishHandoff('batch:' + batchId, nonce, 'error', `Batch Runner failed: ${error.message}`);
      process.exitCode = 1;
    });
  } else if (jobId) {
    console.log(`JobPilot runner: preparing the application for job ${jobId}…`);
    startApply(jobId, nonce).catch(async (error) => {
      console.error(`JobPilot runner could not start: ${error.message}`);
      await publishHandoff(jobId, nonce, 'error', `Runner startup failed: ${error.message}`);
      process.exitCode = 1;
    });
  } else {
    console.error('Usage: jobpilot-runner://apply?job=<id> or jobpilot-runner://batch?batch=<uuid>.');
    process.exitCode = 1;
  }
}
