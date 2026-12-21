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
    __jobPilotRunnerHandoffs?: Record<string, RunnerHandoff>;
  }
}

export function runnerLaunchUrl(jobId: string): string {
  return `jobpilot-runner://apply?job=${encodeURIComponent(jobId)}`;
}

export type RunnerHandoffState = 'requested' | 'unacknowledged';
export interface RunnerHandoff {
  jobId: string;
  state: RunnerHandoffState;
  requestedAt: number;
}

const HANDOFF_PREFIX = 'jobpilot:runner-handoff:';
const HANDOFF_TIMEOUT_MS = 12_000;

function handoffKey(jobId: string) {
  return HANDOFF_PREFIX + encodeURIComponent(jobId);
}

function storeHandoff(handoff: RunnerHandoff) {
  try {
    window.sessionStorage.setItem(handoffKey(handoff.jobId), JSON.stringify(handoff));
  } catch {
    // The in-memory fallback still lets this page show the current request.
  }
  window.__jobPilotRunnerHandoffs ??= {};
  window.__jobPilotRunnerHandoffs[handoff.jobId] = handoff;
  window.dispatchEvent(new CustomEvent('jobpilot:runner-handoff', { detail: handoff }));
}

/**
 * The web page cannot prove that the operating system opened the custom URL handler.
 * Keep that distinction explicit: "requested" is not "acknowledged" or "connected".
 */
export function readRunnerHandoff(jobId: string): RunnerHandoff | undefined {
  if (typeof window === 'undefined' || !jobId) return undefined;
  let handoff = window.__jobPilotRunnerHandoffs?.[jobId];
  try {
    const saved = window.sessionStorage.getItem(handoffKey(jobId));
    if (saved) handoff = JSON.parse(saved) as RunnerHandoff;
  } catch {
    // Use the in-memory state when sessionStorage is unavailable.
  }
  if (!handoff || handoff.jobId !== jobId) return undefined;
  if (handoff.state === 'requested' && Date.now() - handoff.requestedAt >= HANDOFF_TIMEOUT_MS) {
    handoff = { ...handoff, state: 'unacknowledged' };
    storeHandoff(handoff);
  }
  return handoff;
}

export function runnerHandoffDetail(state: RunnerHandoffState): string {
  return state === 'requested'
    ? 'Runner launch requested. This browser tab has not received confirmation that the dedicated Runner started; check its Edge window.'
    : 'No Runner acknowledgement was received by this tab. Check the dedicated Edge window and Runner log before retrying; JobPilot will not start a duplicate run automatically.';
}

export interface RunnerLaunchResult {
  ok: boolean;
  url: string;
  reason?: string;
  handoff?: RunnerHandoff;
}

export function launchRunner(jobId: string): RunnerLaunchResult {
  const url = runnerLaunchUrl(jobId);
  if (!jobId.trim()) return { ok: false, url, reason: 'The job id is missing; the runner was not launched.' };
  if (typeof window === 'undefined') return { ok: false, url, reason: 'The runner can only launch from the JobPilot page.' };
  if (window.top !== window.self)
    return { ok: false, url, reason: 'The runner can only launch from the top-level JobPilot tab.' };
  if (window.__jobPilotRunnerLaunches) {
    window.__jobPilotRunnerLaunches.push(url);
    return { ok: true, url };
  }
  const handoff: RunnerHandoff = { jobId, state: 'requested', requestedAt: Date.now() };
  storeHandoff(handoff);
  window.setTimeout(() => {
    const current = readRunnerHandoff(jobId);
    if (current?.state === 'requested' && current.requestedAt === handoff.requestedAt) {
      storeHandoff({ ...current, state: 'unacknowledged' });
    }
  }, HANDOFF_TIMEOUT_MS);
  window.location.href = url;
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
