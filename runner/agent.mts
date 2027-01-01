import { chromium, type Page } from 'playwright';
import { lstatSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runManatalForm } from './manatal.mts';
import { agentBridgeReady, runAgentForm } from './agentForms.mts';
import { letterEvidence, resolveAgentField } from './agentAnswers.mts';
import { runEmailApplication } from './applicationEmail.mts';
import { JOBPILOT_HOME } from './launcher.mts';
import type { AgentTask } from '../src/lib/agentDesk';
import type { AgentValue } from '../src/lib/agentTypes';

const extension = fileURLToPath(new URL('../edge-autofill/runner-bridge',import.meta.url));
export const agentArgs = ['--disable-extensions-except='+extension,'--load-extension='+extension];

// A marker lets an already running desktop hand off mail without a restart.
// Never infer that mail is local from a permission or filesystem error.
function cloudMailEnabled() {
  if (process.env.JOBPILOT_CLOUD_MAIL === '1') return true;
  const answers = process.env.JOBPILOT_ANSWER_FILE;
  if (!answers) return false;
  try {
    lstatSync(join(dirname(answers),'cloud-mail.enabled'));
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw Error('Cannot verify email handoff.');
  }
}

async function trustedDesk(desk:Page) {
  if (!desk.url().startsWith(JOBPILOT_HOME)) throw Error('Return to the JobPilot workspace.');
  // A handle belongs to this document only. Never transfer an application to
  // a replacement window, a login redirect, or a stale signed-out session.
  return desk.evaluateHandle(home => {
    if (!location.href.startsWith(home)) throw Error('Unexpected runner page.');
    return window.jobPilotAgent;
  },JOBPILOT_HOME);
}

export async function processNext(desk:Page, mode: 'all' | 'standby' = 'all', validUntil?: number) {
  const midnight = (Math.floor(Date.now()/86400000)+1)*86400000;
  const until = mode !== 'all' ? 0 : validUntil === undefined ? undefined :
    Number.isSafeInteger(validUntil) ? Math.min(validUntil,midnight) : 0;
  const handle = await trustedDesk(desk);
  let page: Page | undefined;
  try {
    // Older clients may ignore arguments to next(). Require explicit support
    // for a time-limited claim, even when the handoff is valid right now.
    const formsOnly = cloudMailEnabled();
    const next:AgentTask|null = await handle.evaluate((api,{expiry,formsOnly}) => {
      if (formsOnly) return api?.nextForms?.(expiry) ?? null;
      if (expiry === undefined) return api?.next() ?? null;
      if (expiry <= Date.now()) return api?.nextDeferred?.() ?? null;
      return api?.nextUntil?.(expiry) ?? null;
    },{expiry:until,formsOnly});
    // A stale client or a mid-claim handoff must never dispatch mail locally.
    // Leave an accidental preparation to expire for the cloud sender.
    if (!next || (next.email && (formsOnly || cloudMailEnabled()))) return false;
    const {key,token,url,title,company,materials,answers} = next;
    const attempt = {key,token};
    const guard = () => {
      if (next.email && cloudMailEnabled()) throw Error('Email moved to Cloudflare.');
      return handle.evaluate((api, a) => api!.guard(a.key,a.token),attempt);
    };
    const reserve = () => handle.evaluate((api,a) => api!.reserve(a.key,a.token),attempt);
    let letter:ReturnType<NonNullable<Window['jobPilotAgent']>['letter']> | undefined;
    const fetchLetter = () => letter ??= (async () => {
      const indices = await letterEvidence(materials);
      return handle.evaluate((api,a) => api!.letter(a.key,a.token,a.indices),{...attempt,indices});
    })();
    if (next.email) {
      const outcome = await runEmailApplication(next,{guard,reserve,fetchLetter});
      await handle.evaluate((api,a) => api!.finish(a.key,a.token,a.outcome),{...attempt,outcome});
      return true;
    }
    const values = new Map<string,AgentValue|undefined>();
    page = await desk.context().newPage();
    const runForm = /^https:\/\/www\.careers-page\.com\//.test(url) ? runManatalForm : runAgentForm;
    const outcome = await runForm(page,{url,title,company,guard,reserve,
      applicant:{email:materials.profile.email,cvSha256:materials.cv.sha256},
      resolve:async field => {
      const cacheKey = JSON.stringify([field.id, field.label, field.kind, field.options, field.min,
        field.max, field.maxLength, field.employmentCountry, field.required]);
      if (!values.has(cacheKey)) {
        await guard();
        values.set(cacheKey, await resolveAgentField(field, materials, answers, fetchLetter));
      }
      return values.get(cacheKey);
    }});
    await handle.evaluate((api,a) => api!.finish(a.key,a.token,a.outcome),{...attempt,outcome});
    return true;
  } finally {
    await handle.dispose().catch(()=>{});
    await page?.close().catch(()=>{});
  }
}

async function start() {
  const profile = resolve(process.env.JOBPILOT_AGENT_PROFILE || join(homedir(),'.cache/jobpilot-agent'));
  const browser = await chromium.launchPersistentContext(profile,{
    channel:'chromium',headless:false,args:agentArgs,serviceWorkers:'block',acceptDownloads:false
  });
  try {
    if (!await agentBridgeReady(browser)) throw Error('Could not load the dedicated JobPilot extension.');
    const desk = await browser.newPage();
    await desk.addInitScript(home=>{
      if (location.href.startsWith(home) && window.top === window)
        Object.defineProperty(window,'jobPilotRunner',{value:true});
    },JOBPILOT_HOME);
    await desk.goto(JOBPILOT_HOME,{waitUntil:'domcontentloaded'});
    console.log('Dedicated application runner ready. Sign in, then open Automation to check the current policy. Close this window to stop this runner.');
    let lastFailure = 0;
    while (!desk.isClosed()) {
      try {
        const busy = await processNext(desk);
        await desk.waitForTimeout(busy ? 1000 : 10000);
      } catch {
        if (desk.isClosed()) break;
        if (Date.now()-lastFailure>60000) {
          lastFailure = Date.now();
          console.warn('Check the workspace, connection or authorization. Reserved attempts will not be repeated.');
        }
        await desk.waitForTimeout(10000).catch(()=>{});
      }
    }
  } finally { await browser.close().catch(()=>{}); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  start().catch(()=>{console.error('Cannot open the dedicated application runner. Check Chromium installation, connection and profile availability.');process.exitCode=1;});
