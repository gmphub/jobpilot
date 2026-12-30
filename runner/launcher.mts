/**
 * Browser launcher helpers for the runner.
 *
 * The owner works in ONE window: they sign in to Google there, and the runner drives the employer
 * forms as new tabs in that same window. The window is opened by runner/start-browser.command (or
 * .cmd) with a remote debugging port, and the runner ATTACHES to it over CDP. Launching the browser
 * itself marks it as automation-controlled, which is why Google refuses to sign in there, and a
 * second launch of the same profile fails outright while the owner's window is open.
 *
 * When nothing is listening on the port, `attachToBrowser` returns undefined and the caller may
 * open its own window (bounded in `launchPersistentRunnerContext`). Once a port answers, every
 * attach failure throws an explicit error instead of returning undefined, so a caller never tries
 * to open a second browser on the same profile. `attachToBrowser` is bounded throughout and picks
 * the context that actually owns the JobPilot tab.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { connect } from 'node:net';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

export const JOBPILOT_HOME = 'https://gmphub.github.io/jobpilot/';

// Preserve the native Edge extension registration and the macOS keychain
// when the fallback launcher reuses the owner's dedicated Edge directory.
export function dedicatedEdgeOptions(profile: string, browser: string) {
  if (process.platform !== 'darwin' || !['msedge','edge'].includes(browser) ||
      resolve(profile) !== join(homedir(), '.cache/jobpilot-playwright')) return {};
  return {
    chromiumSandbox: true,
    args: ['--profile-directory=Default'],
    ignoreDefaultArgs: [
      '--disable-extensions', '--disable-component-extensions-with-background-pages',
      '--disable-sync', '--password-store=basic', '--use-mock-keychain',
      '--unsafely-disable-devtools-self-xss-warnings', '--enable-unsafe-swiftshader'
    ]
  };
}

const DEFAULT_PORT = 9222;

/** Playwright's channel for the browser the launcher opens (the runner's own channel). */
function channel(): string {
  return process.env.JOBPILOT_BROWSER_CHANNEL?.trim() || 'msedge';
}

/** The explicit endpoint, without a trailing slash. */
function rawEndpoint(): string | undefined {
  return process.env.JOBPILOT_CDP_ENDPOINT?.trim().replace(/\/+$/, '') || undefined;
}

/** JOBPILOT_CDP_PORT when it is a usable TCP port. */
function explicitPort(): number | undefined {
  const value = Number.parseInt(process.env.JOBPILOT_CDP_PORT ?? '', 10);
  return Number.isInteger(value) && value > 0 && value < 65536 ? value : undefined;
}

export interface CdpTarget {
  /** The endpoint to attach to, without a trailing slash. */
  endpoint: string;
  host: string;
  port: number;
}

/**
 * One resolution for attach, wait, launch and reporting.
 *
 * An explicit endpoint IS the target: its host and port win over JOBPILOT_CDP_PORT, which only
 * names the port when no endpoint is configured. Resolving them separately used to attach to one
 * port while opening and waiting on another.
 */
export function cdpTarget(): CdpTarget {
  const endpoint = rawEndpoint();
  if (endpoint) {
    let url: URL;
    try {
      url = new URL(endpoint);
    } catch {
      throw new Error(`JOBPILOT_CDP_ENDPOINT is not a valid URL: ${endpoint}`);
    }
    const port =
      Number.parseInt(url.port, 10) || (url.protocol === 'https:' || url.protocol === 'wss:' ? 443 : 80);
    return { endpoint, host: url.hostname, port };
  }
  const port = explicitPort() ?? DEFAULT_PORT;
  return { endpoint: `http://127.0.0.1:${port}`, host: '127.0.0.1', port };
}

/** The debugging port every consumer uses: endpoint port, else JOBPILOT_CDP_PORT, else 9222. */
export function cdpPort(): number {
  return cdpTarget().port;
}

/** Endpoint of the browser to attach to. One override, one default. */
export function cdpEndpoint(): string {
  return cdpTarget().endpoint;
}

/** Host of the browser to attach to (from the endpoint; 127.0.0.1 by default). */
export function cdpHost(): string {
  return cdpTarget().host;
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
export function portIsOpen(port: number = cdpPort(), host = cdpHost()): Promise<boolean> {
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
export async function waitForPort(
  port: number = cdpPort(),
  timeout = 20_000,
  host = cdpHost()
): Promise<boolean> {
  const until = Date.now() + timeout;
  for (;;) {
    if (await portIsOpen(port, host)) return true;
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

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/**
 * Open the window and let it live on its own. The caller never closes it: the owner's window is
 * theirs, so the process is detached and this function returns immediately.
 */
export function startBrowser(): ChildProcess {
  // A window opened here listens on this machine. For a remote endpoint that would be a useless
  // local window while the runner keeps attaching elsewhere, so say it instead of opening one.
  if (!LOOPBACK.has(cdpHost()))
    throw new Error(
      `JOBPILOT_CDP_ENDPOINT points at ${cdpHost()}, which is not this machine. The runner will not open a local window for it; start the browser there or unset the endpoint.`
    );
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

const DEFAULT_ATTACH_TIMEOUT_MS = 5000;
const DEFAULT_PAGE_TIMEOUT_MS = 8000;
const DEFAULT_CONTEXT_WAIT_MS = 3000;

export interface AttachOptions {
  /** How long to wait for the CDP handshake before reporting an explicit blocker. */
  timeoutMs?: number;
  /** How long to wait for a new tab in an attached window. */
  pageTimeoutMs?: number;
  /** How long to wait for a just-opened browser to expose its first window. */
  contextWaitMs?: number;
}

/** Bound any browser call so a stalled CDP target reports an error instead of hanging forever. */
export async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** True when the CDP endpoint's TCP port answers, honouring an explicit host as well as a port. */
export async function endpointIsOpen(endpoint: string = cdpEndpoint()): Promise<boolean> {
  try {
    const url = new URL(endpoint);
    const port =
      Number.parseInt(url.port, 10) ||
      (url.protocol === 'https:' || url.protocol === 'wss:' ? 443 : 80);
    return await portIsOpen(port, url.hostname);
  } catch {
    return false;
  }
}

/**
 * Pick the window that owns the JobPilot tab.
 *
 * An attached browser can expose more than one context (for example an extra Edge window or an
 * incognito window). `contexts()[0]` is not necessarily the context that owns the JobPilot tab, so
 * prefer the context of the open JobPilot tab and otherwise the first context with a real page.
 */
export function chooseDeskContext(
  contexts: BrowserContext[],
  home: string = JOBPILOT_HOME
): { context: BrowserContext; existing?: Page } | undefined {
  for (const open of contexts) {
    const existing = open.pages().find((page) => page.url().startsWith(home));
    if (existing) return { context: existing.context(), existing };
  }
  const context = contexts.find((open) => open.pages().length > 0) ?? contexts[0];
  return context ? { context } : undefined;
}

/**
 * Attach to a browser that is already running with a debugging port.
 *
 * Returns undefined only when nothing is listening at the endpoint (the caller may then open its
 * own window). Once a port answers, every failure is an explicit error: returning undefined here
 * would make the caller launch a second browser on the same profile, which hangs or fails on the
 * profile lock. Every await is bounded and the context is chosen by the JobPilot tab it owns.
 */
export async function attachToBrowser(
  endpoint: string = cdpEndpoint(),
  options: AttachOptions = {}
): Promise<AttachedDesk | undefined> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_ATTACH_TIMEOUT_MS;
  const pageTimeoutMs = options.pageTimeoutMs ?? DEFAULT_PAGE_TIMEOUT_MS;
  const contextWaitMs = options.contextWaitMs ?? DEFAULT_CONTEXT_WAIT_MS;
  if (!(await endpointIsOpen(endpoint))) return undefined;

  let browser: Browser;
  try {
    browser = await chromium.connectOverCDP(endpoint, { timeout: timeoutMs });
  } catch (error) {
    const detail = error instanceof Error ? error.message.split('\n')[0] : String(error);
    throw new Error(
      `The browser on ${endpoint} is listening but did not accept the runner within ${timeoutMs}ms (${detail}). The runner did not launch a second window on the same profile; close or restart that browser window and retry.`
    );
  }
  if (!browser.isConnected())
    throw new Error(
      `The browser on ${endpoint} accepted the connection and then disconnected before the runner could use it. Nothing was sent; retry once the window is open.`
    );

  // Right after the debugging port starts listening Edge may not have exposed its first window yet.
  const until = Date.now() + contextWaitMs;
  let contexts = browser.contexts();
  while (!contexts.length && Date.now() < until) {
    await new Promise((done) => setTimeout(done, 100));
    contexts = browser.contexts();
  }
  if (!contexts.length)
    throw new Error(
      `The browser on ${endpoint} has no open window. Open the JobPilot window again, or stop it and run the runner without it.`
    );

  const choice = chooseDeskContext(contexts);
  if (!choice)
    throw new Error(
      `The browser on ${endpoint} has no open window. Open the JobPilot window again, or stop it and run the runner without it.`
    );
  const { context, existing } = choice;
  let desk = existing;
  if (!desk) {
    try {
      desk = await withTimeout(
        context.newPage(),
        pageTimeoutMs,
        `The browser on ${endpoint} accepted the runner but opened no tab within ${pageTimeoutMs}ms. Close its extra windows and run the runner again.`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(
        message.includes(endpoint)
          ? message
          : `The browser on ${endpoint} accepted the runner but opened no tab (${message}). Close its extra windows and run the runner again.`
      );
    }
  }
  return { browser, context, desk, reused: Boolean(existing), port: cdpPort() };
}

/**
 * Launch the runner's own browser window when no attachable window is listening.
 *
 * Bounded so a locked profile (another Edge window already uses the same profile without a
 * debugging port) reports a clear error instead of hanging inside launchPersistentContext.
 */
export function launchPersistentRunnerContext(
  profile: string = profileDir(),
  timeoutMs = 30_000
): Promise<BrowserContext> {
  return new Promise<BrowserContext>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      settled = true;
      reject(
        new Error(
          `The runner could not open its own browser window on ${profile} within ${Math.round(timeoutMs / 1000)}s. Close any browser already using that profile, or start the runner window with runner/start-browser.command, then retry.`
        )
      );
    }, timeoutMs);
    chromium
      .launchPersistentContext(profile, {
        channel: channel(),
        ...dedicatedEdgeOptions(profile, channel()),
        headless: false,
        viewport: null
      })
      .then(
        (context) => {
          if (settled) {
            void context.close().catch(() => {});
            return;
          }
          settled = true;
          clearTimeout(timer);
          resolve(context);
        },
        (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          const detail = error instanceof Error ? error.message.split('\n')[0] : String(error);
          reject(
            new Error(
              `The runner could not open its own browser window on ${profile}: ${detail}. Close any browser already using that profile, or start the runner window with runner/start-browser.command, then retry.`
            )
          );
        }
      );
  });
}
