/**
 * Browser launcher helpers for the runner.
 *
 * The owner works in ONE window: they sign in to Google there, and the runner drives the employer
 * forms as new tabs in that same window. The window is opened by runner/start-browser.command (or
 * .cmd) with a remote debugging port, and the runner ATTACHES to it over CDP. Launching the browser
 * itself marks it as automation-controlled, which is why Google refuses to sign in there, and a
 * second launch of the same profile fails outright while the owner's window is open.
 *
 * When nothing is listening on the port, `attachToBrowser` returns undefined and the caller falls
 * back to `chromium.launchPersistentContext` exactly as before, so CI tests and the automatic mode
 * never change behaviour.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { connect } from 'node:net';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

export const JOBPILOT_HOME = 'https://gmphub.github.io/jobpilot/';

const DEFAULT_PORT = 9222;

/** Playwright's channel for the browser the launcher opens (the runner's own channel). */
function channel(): string {
  return process.env.JOBPILOT_BROWSER_CHANNEL?.trim() || 'msedge';
}

/** The explicit endpoint, without a trailing slash. */
function rawEndpoint(): string | undefined {
  return process.env.JOBPILOT_CDP_ENDPOINT?.trim().replace(/\/+$/, '') || undefined;
}

/** The debugging port of the browser the launcher opens, and of the one it attaches to. */
export function cdpPort(): number {
  const explicit = Number.parseInt(process.env.JOBPILOT_CDP_PORT ?? '', 10);
  if (Number.isInteger(explicit) && explicit > 0 && explicit < 65536) return explicit;
  const endpoint = rawEndpoint();
  if (endpoint) {
    try {
      const port = Number.parseInt(new URL(endpoint).port, 10);
      if (Number.isInteger(port) && port > 0 && port < 65536) return port;
    } catch {
      // An endpoint without a parseable port keeps the default.
    }
  }
  return DEFAULT_PORT;
}

/** Endpoint of the browser to attach to. One override, one default. */
export function cdpEndpoint(): string {
  return rawEndpoint() ?? `http://127.0.0.1:${cdpPort()}`;
}

/** The same profile directory the standalone launch uses, so a sign-in survives both flows. */
export function profileDir(): string {
  return resolve(process.env.JOBPILOT_PROFILE || join(homedir(), '.cache/jobpilot-playwright'));
}

function onPath(name: string): boolean {
  for (const dir of (process.env.PATH ?? '').split(':')) {
    if (dir && existsSync(join(dir, name))) return true;
  }
  return false;
}

function available(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) ? existsSync(path) : onPath(path);
}

/** Every place the requested browser may live, in the order it is tried. */
function candidates(): string[] {
  const explicit = process.env.JOBPILOT_BROWSER_PATH?.trim();
  if (explicit) return [explicit];
  const userApps = join(homedir(), 'Applications');
  if (channel() === 'chromium') {
    try {
      return [chromium.executablePath()];
    } catch {
      return [];
    }
  }
  if (channel() === 'msedge' || channel() === 'edge') {
    if (process.platform === 'darwin')
      return [
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
        join(userApps, 'Microsoft Edge.app/Contents/MacOS/Microsoft Edge')
      ];
    if (process.platform === 'win32')
      return ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA']
        .map((key) => process.env[key])
        .filter((root): root is string => Boolean(root))
        .map((root) => join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    return ['microsoft-edge', 'microsoft-edge-stable', '/opt/microsoft/msedge/msedge'];
  }
  if (process.platform === 'darwin')
    return [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      join(userApps, 'Google Chrome.app/Contents/MacOS/Google Chrome')
    ];
  if (process.platform === 'win32')
    return ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA']
      .map((key) => process.env[key])
      .filter((root): root is string => Boolean(root))
      .map((root) => join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  return ['google-chrome', 'google-chrome-stable', 'chromium-browser', 'chromium'];
}

/** The executable the launcher will run. */
export function browserExecutable(): string {
  const options = candidates();
  return options.find(available) ?? options[0] ?? channel();
}

/** True when a browser is already listening, so no second window is opened on the same profile. */
export function portIsOpen(port: number = cdpPort(), host = '127.0.0.1'): Promise<boolean> {
  return new Promise((done) => {
    const socket = connect({ host, port });
    const finish = (open: boolean) => {
      socket.destroy();
      done(open);
    };
    socket.setTimeout(1500, () => finish(false));
    socket.once('error', () => finish(false));
    socket.once('connect', () => finish(true));
  });
}

/** Wait for the port, so the runner can attach the moment the window is up. */
export async function waitForPort(port: number = cdpPort(), timeout = 20_000): Promise<boolean> {
  const until = Date.now() + timeout;
  for (;;) {
    if (await portIsOpen(port)) return true;
    if (Date.now() >= until) return false;
    await new Promise((done) => setTimeout(done, 250));
  }
}

/** The flags that make an ordinary window attachable: a debugging port on the runner's profile. */
export function launchArgs(): string[] {
  return [
    `--remote-debugging-port=${cdpPort()}`,
    `--user-data-dir=${profileDir()}`,
    '--no-first-run',
    '--no-default-browser-check',
    JOBPILOT_HOME
  ];
}

/** The exact command the launcher runs, for the dry run and for every error message. */
export function launchCommand(): string {
  return [browserExecutable(), ...launchArgs()].join(' ');
}

/**
 * Open the window and let it live on its own. The caller never closes it: the owner's window is
 * theirs, so the process is detached and this function returns immediately.
 */
export function startBrowser(): ChildProcess {
  const child = spawn(browserExecutable(), launchArgs(), { detached: true, stdio: 'ignore' });
  // A browser that cannot start at all is reported by the port wait, not by an uncaught exception.
  child.on('error', () => undefined);
  child.unref();
  return child;
}

export interface AttachedDesk {
  browser: Browser;
  context: BrowserContext;
  desk: Page;
  /** The JobPilot tab was already open, so the runner reuses it instead of opening its own. */
  reused: boolean;
  port: number;
}

/**
 * Attach to a browser that is already running with a debugging port.
 *
 * Returns undefined when nothing is listening there (the caller launches its own browser as before).
 * Throws one clear line when the browser is there but has no window to work in, which is a state the
 * owner has to resolve and which must never surface as a stack trace.
 */
export async function attachToBrowser(endpoint: string = cdpEndpoint()): Promise<AttachedDesk | undefined> {
  let browser: Browser;
  try {
    browser = await chromium.connectOverCDP(endpoint, { timeout: 5000 });
  } catch {
    return undefined;
  }
  if (!browser.isConnected()) return undefined;
  const context = browser.contexts()[0];
  if (!context)
    throw new Error(
      `The browser on ${endpoint} has no open window. Open the JobPilot window again, or stop it and run the runner without it.`
    );
  const existing = browser
    .contexts()
    .flatMap((open) => open.pages())
    .find((page) => page.url().startsWith(JOBPILOT_HOME));
  let desk = existing;
  if (!desk) {
    try {
      console.info('Opening a new JobPilot tab…');
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        desk = await Promise.race([
          context.newPage(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () => reject(new Error('Opening a JobPilot tab timed out after 10 seconds.')),
              10_000
            );
          })
        ]);
        console.info('JobPilot tab opened.');
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    } catch {
      throw new Error(
        `The browser on ${endpoint} accepted the runner but opened no tab. Close its extra windows and run the runner again.`
      );
    }
  }
  return { browser, context, desk, reused: Boolean(existing), port: cdpPort() };
}