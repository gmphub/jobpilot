import type { Browser, BrowserContext, Page } from '@cloudflare/playwright';
import type { Browser as LocalBrowser, Page as LocalPage } from 'playwright';
import type { AgentTask } from '../src/lib/agentDesk';
import type { AgentValue } from '../src/lib/agentTypes';
import { resolveAgentField } from '../runner/agentAnswers.mts';
import { isSavedDesignQuestion } from '../runner/designAnswers.mts';
import { runCloudForm } from './bridge.mts';

const home = 'https://gmphub.github.io/jobpilot/';
// These runner findings concern the applicant, independent of which browser
// opens the form. Never let a fresh browser forget a prior-application signal.
const ownerHolds = new Set([
  'Possible prior application. Check the existing receipt.',
  'Submission includes a personal declaration or consent.',
  'Application processing consent was declined.',
  'Interview step detected. Review this application manually.',
  'This step needs personal confirmation or sign-in.',
  'Review prefilled personal information or consent.',
  'The applicant email or CV differs from the active profile.',
  'A prefilled value differs from the intended answer.'
]);
type Desk = {
  page: Page | LocalPage;
  health(): Promise<{
    ready:boolean; synced:boolean; hydrated:boolean; scope:boolean; enabled:boolean; warning:string; pending:number; held?:number;
  }>;
};

/** Drain the authorized queue for one scheduled run. The caller owns the desk.
 * Only aggregate counts can leave this function, even on browser/SDK errors. */
export async function processDesk(desk: Desk, browser: Pick<Browser,'newContext'> | Pick<LocalBrowser,'newContext'>,
  inspectSource: string, confirmedEnvelope: unknown, deadline: number) {
  const counts = {processed:0, deferred:0, held:0, confirmed:0, uncertain:0, review:0, excluded:0, blocked:0, pending:0};
  if (!Number.isSafeInteger(deadline) || deadline <= Date.now() ||
      !inspectSource.startsWith('async function inspect(cmd) {')) return {...counts, complete:false};
  const page = desk.page as Page;
  const seen = new Set<string>();
  const end = Math.min(deadline, Date.now() + 120_000);
  let context: BrowserContext | undefined;
  let stopped = false;
  let deferred = 0;
  function check(margin = 0) {
    if (stopped || Date.now() + margin >= end || page.url() !== home) throw Error();
  }
  async function ready() {
    check();
    const h = await desk.health();
    check();
    if (h.warning !== '' || h.enabled !== true || h.scope !== true ||
        !Number.isSafeInteger(h.pending) || h.pending < 0) throw Error();
    counts.pending = h.pending;
    counts.held = h.held ?? 0;
    if (!Number.isSafeInteger(counts.held) || counts.held < 0) throw Error();
    return h.ready === true && h.hydrated === true && h.synced === true;
  }

  async function drain() {
    check();
    // Keep a handle to this exact private document for all queue operations.
    const handle = await page.evaluateHandle(expected => {
      if (self !== top || location.href !== expected || !window.jobPilotAgent) throw Error();
      return window.jobPilotAgent;
    },home);
    async function run(task: AgentTask) {
      // Cloud email has its own queue consumer. Some browser forms need
      // the dedicated desktop extension and the site's original session.
      if (task.email || /^https:\/\/(?:[a-z0-9-]+\.teamtailor\.com|careers\.investengine\.com|careers\.belkadigital\.com)\/jobs\//.test(task.url) ||
          /^https:\/\/[a-z0-9-]+(?:\.jobs\.personio\.(?:de|com)\/job\/|\.recruitee\.com\/o\/)/.test(task.url) ||
          /^https:\/\/(?:www|[a-z0-9-]+)\.careers-page\.com\//.test(task.url)) {
        deferred++;
        return;
      }
      const {key,token,url,title,company,materials,answers} = task;
      const attempt = {key,token};
      let guarding = false;
      const guard = async () => {
        guarding = true;
        check(8500);
        if (!await ready()) throw Error();
        await handle.evaluate((api,a) => api.guard(a.key,a.token),attempt);
        check(8500);
        guarding = false;
      };
      let reserving = false;
      const reserve = async () => {
        // Leave time for the receipt poll and the final durable write. A
        // reservation with a lost acknowledgement must remain locked.
        if (reserving) throw Error();
        reserving = true;
        if (!await ready()) throw Error();
        check(8500);
        await handle.evaluate((api,a) => api.reserve(a.key,a.token),attempt);
        check(7000);
      };
      let letter: ReturnType<NonNullable<Window['jobPilotAgent']>['letter']> | undefined;
      const fetchLetter = () => letter ??= handle.evaluate((api,a) => api.letter(a.key,a.token),attempt);
      const values = new Map<string,AgentValue|undefined>();
      context = await (browser as Browser).newContext({serviceWorkers:'block',acceptDownloads:false});
      try {
        check();
        const target = await context.newPage();
        check();
        const outcome = await runCloudForm(target,{url,title,company,guard,reserve,
          applicant:{email:materials.profile.email,cvSha256:materials.cv.sha256},
          resolve: async field => {
            const id = JSON.stringify(field);
            if (!values.has(id)) {
              await guard();
              values.set(id,await resolveAgentField(field,materials,answers,fetchLetter,confirmedEnvelope ?? null));
            }
            return values.get(id);
          }
        },inspectSource);
        check();
        if (guarding) throw Error();
        if ((outcome.state === 'blocked' && !ownerHolds.has(outcome.reason)) ||
            (outcome.state === 'review' && outcome.questions?.some(q => isSavedDesignQuestion(q.label)))) {
          if (reserving) throw Error();
          // A desktop extension may support this form. Let the preparation
          // lease expire rather than writing a permanent cloud-only block.
          deferred++;
          return;
        }
        if (reserving !== (outcome.state === 'uncertain' || outcome.state === 'confirmed')) throw Error();
        await handle.evaluate((api,a) => api.finish(a.key,a.token,a.outcome),{...attempt,outcome});
        counts[outcome.state]++;
        counts.processed++;
      } finally {
        await context.close();
        context = undefined;
      }
    }

    try {
      let quiet = 0, waiting = 0;
      for (let poll = 0; poll < 80; poll++) {
        if (poll) await new Promise(resolve => setTimeout(resolve,200));
        if (!await ready()) { quiet = waiting = 0; continue; }
        if (counts.pending) check(8500);
        // next() also imports history, enqueues new rows, and reconciles one
        // confirmed receipt at a time. A single null is never proof of idle.
        const task = await handle.evaluate(api => api.next());
        check();
        if (!task) {
          if (!await ready()) { quiet = waiting = 0; continue; }
          quiet = counts.pending === 0 ? quiet + 1 : 0;
          waiting = counts.pending > 0 ? waiting + 1 : 0;
          if (quiet >= 3) return true;
          if (waiting >= 3) {
            // Only settled unsupported leases may suppress a future wake-up.
            if (counts.pending === deferred) counts.deferred = deferred;
            return false;
          }
          continue;
        }
        quiet = waiting = 0;
        if (seen.has(task.key)) return false;
        seen.add(task.key);
        counts.pending = Math.max(1,counts.pending);
        check(8500);
        await run(task);
      }
      return false;
    } finally { await handle.dispose().catch(() => {}); }
  }

  // SDK operations can stall indefinitely on a disconnected browser. Fence
  // later callbacks and close the employer context on the hard deadline.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false),end-Date.now()); });
  try {
    const complete = await Promise.race([drain(),timeout]);
    return {...counts,complete};
  } catch {
    return {...counts,complete:false};
  } finally {
    stopped = true;
    clearTimeout(timer);
    if (context) void context.close().catch(() => {});
  }
}
