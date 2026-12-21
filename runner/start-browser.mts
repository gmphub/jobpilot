/**
 * Opens the one window the owner works in: Edge with a remote debugging port on the runner's
 * profile directory and the JobPilot tab already open.
 *
 *   runner/start-browser.command   (macOS/Linux)   or   runner/start-browser.cmd   (Windows)
 *
 * JOBPILOT_LAUNCHER_DRY_RUN=1 prints the command instead of opening the window.
 * JOBPILOT_CDP_ENDPOINT (wins when set) or JOBPILOT_CDP_PORT (default 9222) and JOBPILOT_PROFILE
 * change where it listens and which profile it opens; JOBPILOT_BROWSER_PATH /
 * JOBPILOT_BROWSER_CHANNEL change which browser it opens.
 *
 * Sign in to Google in this window, then start the runner: it attaches to the window instead of
 * launching its own, so the sign-in is accepted and the forms are driven in the same window.
 */
import { launchCommand, portIsOpen, startBrowser, waitForPort, cdpPort, browserExecutable } from './launcher.mts';
import { pathToFileURL } from 'node:url';

const READY = 'Sign in to Google in this window, then run the JobPilot runner.';

async function main() {
  if (process.env.JOBPILOT_LAUNCHER_DRY_RUN === '1') {
    console.log(`[dry run] would open the browser with: ${launchCommand()}`);
    console.log(READY);
    return;
  }
  if (await portIsOpen()) {
    // A window is already listening on the profile: opening a second one would only fail to lock it.
    console.log(READY);
    return;
  }
  startBrowser();
  if (!(await waitForPort())) {
    console.log(
      `JobPilot: the browser window did not open a debugging port on ${cdpPort()}. Check that ${browserExecutable()} started; the command was: ${launchCommand()}`
    );
    process.exitCode = 1;
    return;
  }
  console.log(READY);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error((error as Error).message);
    process.exitCode = 1;
  });