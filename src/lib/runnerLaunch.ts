/**
 * One click on Apply starts the local runner.
 *
 * When the runner is not connected to the page (`window.jobPilotSend` missing), handing the URL to
 * the operating system is the whole launch: macOS routes `jobpilot-runner://apply?job=<id>` to the
 * JobPilot Runner app installed once by runner/install-runner-app.command, which starts the runner
 * with that job. The handler lives on the owner's machine; nothing is sent anywhere by this.
 *
 * The `__jobPilotRunnerLaunches` array is a test hook: when a test pre-creates it, the URL is
 * recorded there instead of navigating, so automated runs never leave the page.
 */
declare global {
  interface Window {
    __jobPilotRunnerLaunches?: string[];
  }
}

export function runnerLaunchUrl(jobId: string): string {
  return `jobpilot-runner://apply?job=${encodeURIComponent(jobId)}`;
}

export function launchRunner(jobId: string): void {
  const url = runnerLaunchUrl(jobId);
  if (window.__jobPilotRunnerLaunches) {
    window.__jobPilotRunnerLaunches.push(url);
    return;
  }
  window.location.href = url;
}
