/**
 * One click on Apply starts the local runner.
 *
 * When the runner is not connected to the page (`window.jobPilotSend` missing), handing the URL to
 * the operating system is part of the launch: macOS routes `jobpilot-runner://apply?job=<id>` to the
 * JobPilot Runner app installed once by runner/install-runner-app.command, which starts the runner
 * with that job. The handler lives on the owner's machine; nothing is sent anywhere by this.
 *
 * Navigation alone cannot prove the handler exists, so the handoff is bounded and acknowledged:
 * the page watches for the runner taking over (the window blurs or becomes hidden) and otherwise
 * reports an explicit unacknowledged state with a recovery path. The last observed state is kept
 * for the job so it survives a reload.
 *
 * The `__jobPilotRunnerLaunches` array is a test hook: when a test pre-creates it, the URL is
 * recorded there instead of navigating, so automated runs never leave the page.
 */
declare global {
  interface Window {
    __jobPilotRunnerLaunches?: string[];
    /** Test hook: shortens the bounded acknowledgement wait in browser fixtures. */
    __jobPilotRunnerAckTimeoutMs?: number;
  }
}

export function runnerLaunchUrl(jobId: string, nonce?: string): string {
  const base = `jobpilot-runner://apply?job=${encodeURIComponent(jobId)}`;
  return nonce ? `${base}&nonce=${encodeURIComponent(nonce)}` : base;
}

export function batchRunnerLaunchUrl(batchId: string, nonce?: string): string {
  const base = `jobpilot-runner://batch?batch=${encodeURIComponent(batchId)}`;
  return nonce ? `${base}&nonce=${encodeURIComponent(nonce)}` : base;
}


function handoffNonce(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    // Fall through to a non-cryptographic id; the nonce binds a local handoff, it is not a secret.
  }
  return `nonce-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface RunnerLaunchResult {
  ok: boolean;
  url: string;
  reason?: string;
  /** Bounded acknowledgement watch for a handoff that was actually requested. */
  handoff?: RunnerHandoffWatch;
}

export type RunnerHandoffState = 'requested' | 'focus-lost-unverified' | 'runner-started' | 'signin-required' | 'acknowledged' | 'missing-job' | 'error' | 'unacknowledged';

export interface RunnerHandoff {
  jobId: string;
  url: string;
  /** One-time code sent in the launch URL; only a matching callback may acknowledge. */
  nonce: string;
  state: RunnerHandoffState;
  at: string;
  detail: string;
}

export interface RunnerHandoffWatch {
  /** The record at launch time. */
  handoff: RunnerHandoff;
  /** Resolves at a final state: acknowledged, missing-job, error or unacknowledged. */
  done: Promise<RunnerHandoff>;
  cancel(): void;
}

/** A local Runner confirmation. Anything without the matching job id AND nonce is ignored. */
export interface RunnerAckDetail {
  jobId: string;
  nonce: string;
}

export const RUNNER_ACK_TIMEOUT_MS = 15_000;
export const RUNNER_DESK_TIMEOUT_MS = 180_000;
export const RUNNER_STATUS_URL = 'http://127.0.0.1:32177/jobpilot-runner/status';
export const RUNNER_ACK_EVENT = 'jobpilot:runner-ack';
const HANDOFF_PREFIX = 'jobpilot:runner-handoff:';

/**
 * What the page actually observed. A lost focus is NOT a launch proof (the owner
 * may switch tabs, another app may take focus); only the token-bound Runner
 * callback turns a handoff into an acknowledgement. Submit wording stays
 * owner-only until the batch contract (#331).
 */
export function runnerHandoffDetail(state: RunnerHandoffState): string {
  if (state === 'requested')
    return 'The runner handoff was requested. Waiting for the runner to confirm this job…';
  if (state === 'focus-lost-unverified')
    return 'This window lost focus after the handoff, which does not prove the runner started. Waiting for a runner confirmation carrying this job’s one-time code…';
  if (state === 'runner-started')
    return 'The dedicated Runner started and is opening its signed-in JobPilot workspace…';
  if (state === 'signin-required')
    return 'The dedicated Edge Runner is open. Sign in to JobPilot there; the application will continue automatically after authentication.';
  if (state === 'acknowledged')
    return 'The dedicated Runner confirmed this job and is attached to the signed-in JobPilot desk. It will prepare the form and stop before Submit; you review and click Submit yourself.';
  if (state === 'missing-job')
    return 'The Runner opened, but this job is not present in the signed-in workspace. Nothing was opened at the employer.';
  if (state === 'error')
    return 'The Runner started but could not prepare the JobPilot desk. Check the dedicated Edge window and Runner log. Nothing was submitted.';
  return 'No Runner confirmation arrived within the time limit. The jobpilot-runner:// handler may not be installed, or the Runner did not start. Nothing was submitted.';
}

function handoffStorage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}

export function saveRunnerHandoff(handoff: RunnerHandoff): void {
  try {
    handoffStorage()?.setItem(HANDOFF_PREFIX + handoff.jobId, JSON.stringify(handoff));
  } catch {
    // Private browsing can refuse storage; the on-page status still works.
  }
}

export function readRunnerHandoff(jobId: string): RunnerHandoff | undefined {
  const raw = handoffStorage()?.getItem(HANDOFF_PREFIX + jobId);
  if (!raw) return undefined;
  try {
    const saved = JSON.parse(raw) as Partial<RunnerHandoff>;
    if (saved.jobId !== jobId || typeof saved.nonce !== 'string' || typeof saved.url !== 'string') return undefined;
    const allowedStates: RunnerHandoffState[] = ['requested', 'focus-lost-unverified', 'runner-started', 'signin-required', 'acknowledged', 'missing-job', 'error', 'unacknowledged'];
    if (typeof saved.state !== 'string' || !allowedStates.includes(saved.state as RunnerHandoffState)) return undefined;
    const state = saved.state as RunnerHandoffState;
    return { jobId, url: saved.url, nonce: saved.nonce, state, at: saved.at ?? new Date().toISOString(), detail: runnerHandoffDetail(state) };
  } catch {
    return undefined;
  }
}

// One live handoff per job: a new launch supersedes the old watch (the old
// nonce can never acknowledge the new one), and nothing retries automatically.
const activeHandoffs = new Map<string, RunnerHandoffWatch>();

export function watchRunnerHandoff(
  jobId: string,
  url: string,
  nonce: string,
  options: { timeoutMs?: number; onUpdate?: (handoff: RunnerHandoff) => void } = {}
): RunnerHandoffWatch {
  const startedAt = new Date().toISOString();
  if (typeof window === 'undefined') {
    const handoff: RunnerHandoff = { jobId, url, nonce, state: 'unacknowledged', at: startedAt, detail: 'The runner handoff can only be acknowledged in the JobPilot page.' };
    return { handoff, done: Promise.resolve(handoff), cancel: () => undefined };
  }
  activeHandoffs.get(jobId)?.cancel();
  const timeoutMs = options.timeoutMs ?? window.__jobPilotRunnerAckTimeoutMs ?? RUNNER_ACK_TIMEOUT_MS;
  let state: RunnerHandoffState = 'requested';
  const handoff: RunnerHandoff = { jobId, url, nonce, state, at: startedAt, detail: runnerHandoffDetail(state) };
  let resolveDone!: (value: RunnerHandoff) => void;
  const done = new Promise<RunnerHandoff>((resolve) => { resolveDone = resolve; });
  let timer: number | undefined;
  let active = true;
  const record = (next: RunnerHandoffState): RunnerHandoff => {
    state = next;
    const value: RunnerHandoff = { jobId, url, nonce, state, at: new Date().toISOString(), detail: runnerHandoffDetail(state) };
    saveRunnerHandoff(value);
    options.onUpdate?.(value);
    return value;
  };
  const cleanup = () => {
    window.removeEventListener('blur', onFocusLost);
    window.removeEventListener('pagehide', onFocusLost);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener(RUNNER_ACK_EVENT, onRunnerAck as EventListener);
    if (timer !== undefined) window.clearTimeout(timer);
  };
  const armTimeout = (ms: number) => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => settle('unacknowledged'), ms);
  };
  const settle = (next: 'acknowledged' | 'missing-job' | 'error' | 'unacknowledged') => {
    if (!active) return;
    active = false;
    cleanup();
    resolveDone(record(next));
  };
  const onFocusLost = () => {
    if (!active || state !== 'requested') return;
    record('focus-lost-unverified');
  };
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') onFocusLost();
  };
  const onRunnerAck = (event: Event) => {
    const detail = (event as CustomEvent<Partial<RunnerAckDetail>>).detail;
    // A stale nonce from an earlier launch, a wrong job, or a bare message never confirms.
    if (!detail || detail.jobId !== jobId || detail.nonce !== nonce) return;
    settle('acknowledged');
  };
  window.addEventListener('blur', onFocusLost);
  window.addEventListener('pagehide', onFocusLost);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener(RUNNER_ACK_EVENT, onRunnerAck as EventListener);
  armTimeout(timeoutMs);
  // The Runner publishes status from a loopback-only server after the custom URL
  // handler starts. The one-time job+nonce pair prevents stale processes from
  // acknowledging a later launch. A blur alone never changes this to acknowledged.
  const pollLoopback = async () => {
    while (active) {
      try {
        const url = new URL(RUNNER_STATUS_URL);
        url.searchParams.set('jobId', jobId);
        url.searchParams.set('nonce', nonce);
        const response = await fetch(url.toString(), { cache: 'no-store', mode: 'cors' });
        if (response.ok) {
          const status = await response.json() as { jobId?: string; nonce?: string; state?: string; detail?: string };
          if (status.jobId === jobId && status.nonce === nonce) {
            if (status.state === 'started' && state !== 'runner-started') {
              record('runner-started');
              armTimeout(RUNNER_DESK_TIMEOUT_MS);
            } else if (status.state === 'signin-required' && state !== 'signin-required') {
              record('signin-required');
              armTimeout(RUNNER_DESK_TIMEOUT_MS);
            } else if (status.state === 'acknowledged') {
              settle('acknowledged');
              return;
            } else if (status.state === 'missing-job') {
              settle('missing-job');
              return;
            } else if (status.state === 'error') {
              settle('error');
              return;
            }
          }
        }
      } catch {
        // The loopback server may not exist yet; keep polling until the bounded timeout.
      }
      await new Promise((resolve) => window.setTimeout(resolve, 400));
    }
  };
  void pollLoopback();
  saveRunnerHandoff(handoff);
  const watch: RunnerHandoffWatch = {
    handoff,
    done,
    cancel: () => {
      if (!active) return;
      active = false;
      cleanup();
    }
  };
  activeHandoffs.set(jobId, watch);
  return watch;
}

/** Re-arm the bounded wait for a saved non-final handoff (for example after a reload). */
export function resumeRunnerHandoff(saved: RunnerHandoff, onUpdate?: (handoff: RunnerHandoff) => void): RunnerHandoffWatch {
  return watchRunnerHandoff(saved.jobId, saved.url, saved.nonce, { onUpdate });
}

export function launchRunner(jobId: string, options: { onUpdate?: (handoff: RunnerHandoff) => void } = {}): RunnerLaunchResult {
  // The nonce is part of the handoff identity, so every reported URL carries it -
  // including the blocked paths, which the tests read back.
  const nonce = handoffNonce();
  const url = runnerLaunchUrl(jobId, nonce);
  if (!jobId.trim()) return { ok: false, url, reason: 'The job id is missing; the runner was not launched.' };
  if (typeof window === 'undefined') return { ok: false, url, reason: 'The runner can only launch from the JobPilot page.' };
  if (window.top !== window.self)
    return { ok: false, url, reason: 'The runner can only launch from the top-level JobPilot tab.' };
  const handoff = watchRunnerHandoff(jobId, url, nonce, options);
  if (window.__jobPilotRunnerLaunches) {
    window.__jobPilotRunnerLaunches.push(url);
  } else {
    try {
      window.location.href = url;
    } catch {
      handoff.cancel();
      return { ok: false, url, reason: 'The browser refused the jobpilot-runner:// handoff. Install the runner app and retry.' };
    }
  }
  return { ok: true, url, handoff };
}

export function launchBatchRunner(batchId: string, options: { onUpdate?: (handoff: RunnerHandoff) => void } = {}): RunnerLaunchResult {
  const nonce = handoffNonce();
  const url = batchRunnerLaunchUrl(batchId, nonce);
  if (!batchId.trim()) return { ok: false, url, reason: 'The batch ID is missing; the runner was not launched.' };
  if (typeof window === 'undefined') return { ok: false, url, reason: 'The batch runner can only launch from the JobPilot page.' };
  if (window.top !== window.self) return { ok: false, url, reason: 'The batch runner can only launch from the top-level JobPilot tab.' };
  const handoff = watchRunnerHandoff('batch:' + batchId, url, nonce, options);
  if (window.__jobPilotRunnerLaunches) window.__jobPilotRunnerLaunches.push(url);
  else {
    try { window.location.href = url; }
    catch {
      handoff.cancel();
      return { ok: false, url, reason: 'The browser refused the jobpilot-runner:// handoff. Install the runner app and retry.' };
    }
  }
  return { ok: true, url, handoff };
}

export type RunnerAvailabilityCode =
  | 'ready'
  | 'missing-employer-url'
  | 'unsupported-employer-url'
  | 'missing-cv'
  | 'selection-blocked'
  | 'unsupported-context'
  | 'attempt-pending'
  | 'submission-uncertain';

export interface RunnerAvailabilityInput {
  /** True when the runner is attached to this page (`window.jobPilotSend` exists). */
  connected: boolean;
  /** True when the Apply card's button opens the original listing to find a direct link. */
  needsEmployerUrl: boolean;
  /** True when the resolved destination is a canonical HTTPS ATS URL accepted by `posting()`. */
  verifiableTarget: boolean;
  cvReady: boolean;
  selectionReason?: string;
  /** False inside an iframe or worker-less embedding that must not launch the local scheme. */
  topLevel?: boolean;
  /**
   * The stored send attempt for this application. A pending, uncertain or confirmed attempt
   * means the card renders no new Apply action, so without the connected bridge there is no
   * launch path to offer.
   */
  attempt?: 'pending' | 'blocked' | 'confirmed' | 'uncertain';
}

export interface RunnerAvailability {
  code: RunnerAvailabilityCode;
  available: boolean;
  action: 'send' | 'launch' | 'find-link' | 'blocked';
  detail: string;
}

/**
 * Explicit answer to "can the runner start for this job, and if not, why?".
 *
 * The Apply card used to disable its button with a single generic line. Every blocker now names
 * itself so the owner knows whether to add an employer URL, pick an active CV, or fix the draft.
 */
export function runnerAvailability(input: RunnerAvailabilityInput): RunnerAvailability {
  if (input.needsEmployerUrl) {
    return {
      code: 'missing-employer-url',
      available: false,
      action: 'find-link',
      detail: 'No verified employer application destination yet. Open the original listing and save its direct HTTPS ATS URL.'
    };
  }
  if (!input.verifiableTarget) {
    return {
      code: 'unsupported-employer-url',
      available: false,
      action: 'find-link',
      detail: 'The application destination is not a supported HTTPS ATS URL. Save a LinkedIn, Lever, Greenhouse, Ashby or Veriff link.'
    };
  }
  if (!input.cvReady) {
    return {
      code: 'missing-cv',
      available: false,
      action: 'blocked',
      detail: 'An active PDF CV is required before the runner can start.'
    };
  }
  if (input.selectionReason) {
    return {
      code: 'selection-blocked',
      available: false,
      action: 'blocked',
      detail: input.selectionReason
    };
  }
  if (input.topLevel === false) {
    return {
      code: 'unsupported-context',
      available: false,
      action: 'blocked',
      detail: 'The runner can only launch from the top-level JobPilot tab.'
    };
  }
  // Without the connected bridge, the OS scheme is the launch path - and the card can only offer
  // it as a button while no attempt is pending or awaiting a decision. A card that renders no
  // button must not report ready (and must not show the Apply promise).
  if (!input.connected && input.attempt === 'pending') {
    return {
      code: 'attempt-pending',
      available: false,
      action: 'blocked',
      detail:
        'A run for this application is already pending and the runner is not connected in this window. Wait for its receipt before starting another.'
    };
  }
  if (!input.connected && input.attempt === 'uncertain') {
    return {
      code: 'submission-uncertain',
      available: false,
      action: 'blocked',
      detail:
        'The last submission is uncertain. Check the employer site or your email before anything else; JobPilot will not retry it automatically.'
    };
  }
  if (!input.connected && input.attempt === 'confirmed') {
    return {
      code: 'selection-blocked',
      available: false,
      action: 'blocked',
      detail: 'This application is already confirmed. Review the outcome in the Pipeline.'
    };
  }
  return input.connected
    ? {
        code: 'ready',
        available: true,
        action: 'send',
        detail: 'The runner is connected. Apply fills the form and still stops before Submit.'
      }
    : {
        code: 'ready',
        available: true,
        action: 'launch',
        detail: 'The runner opens in your Edge window.'
      };
}

export interface ApplyCardOffer {
  /** True only when the runner can actually start for this job. */
  ready: boolean;
  /** Whether the card may promise the run and offer the Apply action. */
  showPromise: boolean;
  /** The explicit reason to show instead of the promise; undefined only when ready. */
  notice?: string;
}

/**
 * One truthful decision for the Apply card: the promise ("opens the form, fills it and stops
 * before Submit") and the Apply action exist only when the runner can start. Every other
 * availability state contributes its explicit reason, which the card shows even while an
 * earlier attempt is still pending.
 */
export function applyCardOffer(availability: RunnerAvailability): ApplyCardOffer {
  return availability.available
    ? { ready: true, showPromise: true }
    : { ready: false, showPromise: false, notice: availability.detail };
}
