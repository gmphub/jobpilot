import { createHash } from 'node:crypto';
import type { BrowserContext, Page } from 'playwright';
import type { AgentField, AgentQuestion, AgentValue } from '../src/lib/agentTypes';
import { italyRemoteEligibility } from '../src/lib/scoring';
import { vacancyIdentity } from '../src/lib/vacancy';
import { posting } from '../src/lib/posting';

const bridge = 'chrome-extension://nikeaokajaccfjjbipodehfmneokdgmn/bridge.html';

interface Options {
  url: string;
  title: string;
  company: string;
  applicant: { email: string; cvSha256: string };
  guard: () => Promise<void>;
  reserve: () => Promise<void>;
  resolve: (field: AgentField) => Promise<AgentValue | undefined>;
}

interface Result {
  state: 'confirmed' | 'excluded' | 'blocked' | 'review' | 'uncertain';
  reason: string;
  questions?: AgentQuestion[];
}

type Control = Omit<AgentField, 'id'> & {
  value: string; invalid: boolean; credential: boolean; unsupported: boolean; form: string; target: string; sha256?: string;
};
type Action = {
  kind: 'submit' | 'next' | 'open'; text: string; url: string; target: string; disabled: boolean; wrongForm: boolean;
  link: boolean; ambiguousNext: boolean;
};
type Snapshot = {
  token: string; url: string; title: string; text: string; unsupported: boolean; overflow: boolean;
  fields: Control[]; actions: Action[];
};
type Command = {mode: 'read'} | {mode: Action['kind']; token: string} |
  {mode: 'fill'; token: string; index: number; answer: AgentValue};
type RunnerWindow = Window & {
  runnerTabId: () => Promise<number>;
  runnerCommand: (arg: {tabId: number; command: Command}) => Promise<Snapshot | boolean | undefined>;
};

export async function agentBridgeReady(context: BrowserContext): Promise<boolean> {
  const page = await context.newPage().catch(() => undefined);
  if (!page) return false;
  try {
    await page.goto(bridge, {timeout: 5000});
    return await page.evaluate(async () => {
      const ext = window as unknown as RunnerWindow;
      return typeof ext.runnerCommand === 'function' && Number.isInteger(await ext.runnerTabId());
    });
  } catch {
    return false;
  } finally {
    await page.close().catch(() => {});
  }
}

const blocked = (reason: string): Result => ({state: 'blocked', reason});
const uncertain: Result = {state: 'uncertain', reason: 'Attempt reserved. Verify employer receipt before any further action.'};
const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const sameOrigin = (value: string, origin: string) => {
  const url = new URL(value);
  return url.origin === origin && !url.username && !url.password && (url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname)));
};
const receipt = (snap: Snapshot) => snap.text.split('\n').map(line => line.trim()).find(line =>
  /^(?:thank you for applying|thanks for applying|we(?:'ve| have) received your application|(?:your )?application (?:was |has been )?(?:successfully )?(?:submitted|received)(?: successfully)?|candidatura (?:inviata|ricevuta))[.!]?$/i.test(line));
const personal = /\b(?:i (?:agree|accept|acknowledge|certify|consent|understand|declare|attest|confirm)|signature|attest|certify|agree|acknowledge|attestation|consent|privacy policy|terms (?:of use|and conditions)|captcha|sign here|assessment|security code|one.time (?:password|code)|password|passcode|ssn|passport|social security|bank|credit card|national id|tax id)\b/i;

function sameRequisition(url: string, initial: string) {
  const expected = vacancyIdentity(initial);
  const target = vacancyIdentity(url);
  if (posting(url)) return expected === target;
  if (expected === target) return !!expected;
  // Some generic forms append a numbered application step to a stable job path.
  return target.startsWith(expected + '/') &&
    /^(?:(?:apply|application|steps?)\/)?(?:review|step[-_]?\d+|\d+)$/i.test(target.slice(expected.length + 1));
}

function targetsOtherJob(url: string, initial: string) {
  const target = new URL(url);
  return !!(posting(url) || /\/(?:jobs?|positions?|openings?|vacancies)\/[^/]+/i.test(target.pathname) ||
    [...target.searchParams.keys()].some(k => /^(?:job_?id|job|gh_jid|reqId)$/i.test(k))) &&
    !sameRequisition(url, initial);
}

function declaresConsent(text: string) {
  const prose = text.replace(/\s+/g,' ');
  return /\b(?:i (?:hereby )?understand|(?:i|you) (?:hereby |explicitly |solemnly )?(?:agree|accept|acknowledge|certify|consent|declare|attest|confirm|authori[sz]e|waive|affirm|swear))\b/i.test(prose) ||
    /\b(?:by (?:clicking|applying|continuing|sending)|submitting|submission of)\b[^.!?]{0,150}\b(?:consent|agree|agreement|certify|certification|authori[sz]e|authori[sz]ation|acknowledge|acknowledgement|acknowledgment|accept|acceptance|attest|attestation|declare|declaration)\b/i.test(prose) ||
    /\b(?:dichiaro|confermo|acconsento|autorizzo|accetto|attesto)\b/i.test(prose);
}

function checkPage(snap: Snapshot, options: Options, origin: string): Result | undefined {
  if (!sameOrigin(snap.url, origin) || !sameRequisition(snap.url, options.url))
    return blocked('Employer destination or vacancy changed.');
  if (receipt(snap) || /already applied|already submitted an application/i.test(snap.text))
    return blocked('Possible prior application. Check the existing receipt.');
  if (/no longer (?:accepting applications|available)|(?:vacancy|position|posting|job) (?:is )?(?:closed|expired|filled)|applications? (?:are )?closed/i.test(snap.text))
    return {state:'excluded',reason:'The vacancy has closed.'};
  if (snap.overflow || snap.unsupported ||
      /checking your browser|verify (?:that )?you are human|are you a robot|sign in to (?:apply|continue)|complete (?:the |this )?assessment|enter (?:the )?verification code/i.test(snap.text))
    return blocked('Review a browser challenge, embedded form or unsupported control.');
  if (declaresConsent(snap.text))
    return blocked('Submission includes a personal declaration or consent.');
  const content = ' ' + plain(snap.title + '\n' + snap.text) + ' ';
  if (![options.title, options.company].every(s => plain(s) && content.includes(' ' + plain(s) + ' ')))
    return blocked('Cannot verify the employer and vacancy on this page.');
  // Remove only the work-permission question stem. The same line can also
  // contain an explicit hiring restriction, even after the question mark.
  const prose = snap.text.replace(/\b(?:are you (?:currently )?(?:legally )?(?:authori[sz]ed|eligible)|do you (?:currently )?have (?:the )?(?:right|permission)) to work in\b/gi, '');
  const geo = italyRemoteEligibility({ title:options.title, description:prose, location:'', remoteEvidence:'', remoteScope:'unknown' });
  if (geo.reason === 'excludes Italy' || geo.reason === 'onsite' || geo.reason.startsWith('country-limited:'))
    return {state:'excluded', reason:'The employer excludes applicants in Italy or requires on-site attendance.'};
  if (snap.actions.length !== 1) return blocked('Cannot identify a single application action.');
  const action = snap.actions[0];
  if (action.kind === 'next' && action.ambiguousNext !== false)
    return blocked('This navigation control could submit the application.');
  if ((action.kind === 'open' || action.link) && !sameRequisition(action.url, options.url))
    return blocked('Cannot bind the application link to this vacancy.');
  if (!sameOrigin(action.url, origin) || targetsOtherJob(action.url,options.url) || (action.target && action.target !== '_self') || action.wrongForm)
    return blocked('The destination or form owner could not be verified.');
  if (action.kind === 'submit' && /^submit$/i.test(action.text) &&
      !/\b(?:job application|application form|apply (?:now|for|to)|your application|apply|resume|curriculum vitae|cv)\b/i.test(snap.text))
    return blocked('This Submit button may be unrelated to the application.');
  for (const field of snap.fields) {
    if ((field.form && (!sameOrigin(field.form, origin) || targetsOtherJob(field.form,options.url))) || (field.target && field.target !== '_self'))
      return blocked('The form has an unexpected destination.');
    if (field.credential || (field.required && (personal.test(field.label) || field.kind === 'checkbox')))
      return blocked('This step needs personal confirmation or sign-in.');
    if (field.required && (!field.label || field.unsupported || !['text','textarea','url','email','tel','date','number','select','radio','file'].includes(field.kind)))
      return blocked('A required field cannot be safely identified or edited.');
    if (!field.required && field.value)
      return blocked('Review prefilled personal information or consent.');
    if (field.required && field.options.length && /country of residence|residence country|where are you from|where (?:do you live|are you based)|current country/i.test(field.label) &&
        !/phone|dial|code|prefix/i.test(field.label) && !field.options.some(o => /\b(?:italy|italia|europe|emea|eu|other|worldwide)\b|^it$/i.test(o)))
      return {state:'excluded', reason:'The required residence choices exclude Italy.'};
  }
}

function question(f: Control, step: number, snap: Snapshot): AgentField {
  const {kind,label,required,options,maxLength} = f;
  const scope = [vacancyIdentity(snap.url), step, snap.title, kind, label, options];
  return {id:createHash('sha256').update(JSON.stringify(scope)).digest('hex'),kind,label,required,options,maxLength};
}

// Equivalent municipality/province formatting only. Never remove digits or
// alter the meaning of arbitrary answers in response to a validator.
function compactCity(field: AgentField, answer: string) {
  if (/\b(?:city|town|location|municipality|comune|città)\b/i.test(field.label) &&
      /^[\p{L} .'’-]+ \([A-Z]{2}\)$/u.test(answer)) return answer.replace(/[()]/g,'');
}

function validAnswer(field: AgentField, value: AgentValue) {
  if (typeof value !== 'string')
    return field.kind === 'file' && value.base64.startsWith('JVBERi0') && /^[^/\\\0]+\.pdf$/i.test(value.name) &&
      createHash('sha256').update(Buffer.from(value.base64,'base64')).digest('hex') === value.sha256;
  return field.kind !== 'file' && !!value.trim() && (field.maxLength == null || value.length <= field.maxLength) &&
    (!['select','radio'].includes(field.kind) || field.options.filter(o => o === value).length === 1);
}

const accepted = (field: Control, answer: AgentValue) => !field.invalid && (typeof answer === 'string'
  ? field.value === answer : field.value === answer.name && field.sha256 === answer.sha256);

// A reviewed reference address or a text question mentioning a résumé cannot
// establish applicant identity. Require a matching label, value and read-back.
function applicantField(field: AgentField) {
  const label = plain(field.label.replace(/([a-z])([A-Z])/g, '$1 $2').normalize('NFD').replace(/\p{M}/gu,''))
    .replace(/\brequired$/, '').trim();
  if (['text','email'].includes(field.kind) &&
      /^(?:please |enter |provide |confirm |what is |your |applicant |candidate |personal |primary )*(?:e ?mail(?: address)?|indirizzo e ?mail|correo electronico|courriel)$/.test(label))
    return 'email';
  if (field.kind === 'file' && /\b(?:cv|resume|curriculum vitae)\b/.test(label)) return 'cv';
}

function signature(snap: Snapshot) {
  return JSON.stringify([snap.url,snap.title,snap.actions.map(a => a.kind),snap.fields.map(f => [f.label,f.kind])]);
}

/** One dedicated tab per vacancy. All access to employer DOM goes through the
 * isolated extension, never a globally exposed page callback. */
export async function runAgentForm(page: Page, options: Options): Promise<Result> {
  let consolePage: Page | undefined;
  let reserved = false;
  try {
    const origin = new URL(options.url).origin;
    if (page.url() !== 'about:blank' || !sameOrigin(options.url, origin))
      return blocked('A new runner tab and a secure employer URL are required.');
    await options.guard();
    await page.goto(bridge, {timeout: 5000});
    const tabId = await page.evaluate(() => (window as unknown as RunnerWindow).runnerTabId());
    if (!Number.isInteger(tabId)) return blocked('Cannot bind the application tab.');
    consolePage = await page.context().newPage();
    await consolePage.goto(bridge, {timeout: 5000});
    const control = await consolePage.evaluateHandle(() => (window as unknown as RunnerWindow).runnerCommand);
    const send = (command: Command) => control.evaluate((fn,args) => fn(args), {tabId,command});
    const read = async () => {
      if (!sameOrigin(page.url(), origin)) throw Error('Employer changed');
      const snap = await send({mode:'read'});
      if (!snap || typeof snap !== 'object' || !snap.token) throw Error('Bridge unavailable');
      return snap;
    };
    await options.guard();
    const response = await page.goto(options.url, {waitUntil:'domcontentloaded',timeout:20000});
    if (response?.status() === 404 || response?.status() === 410) return {state:'excluded',reason:'Posting no longer available.'};
    if (!response?.ok()) return blocked('The employer page could not be loaded.');
    let snap = await read();
    // Client-rendered forms can arrive after DOMContentLoaded.
    for (let i=0; i<20 && !snap.actions.length && !snap.unsupported; i++) {
      await page.waitForTimeout(150);
      snap = await read();
    }
    let step = 0;
    let verifiedOnPriorStep = false;
    const values = new Map<string,AgentValue>();
    const written = new Set<string>();
    for (let iterations = 0; iterations < 100 && step < 12; iterations++) {
      const hold = checkPage(snap, options, origin);
      if (hold) return hold;
      let applicantVerified: boolean = verifiedOnPriorStep;
      const seen = new Set<string>();
      const questions: AgentQuestion[] = [];
      let fill: {index:number;answer:AgentValue;id:string} | undefined;
      for (const [index, raw] of snap.fields.entries()) {
        if (!raw.required) continue;
        const field = question(raw,step,snap);
        if (seen.has(field.id)) return blocked('Cannot distinguish two identical required questions.');
        seen.add(field.id);
        let answer = values.get(field.id) ?? await options.resolve(field);
        if (typeof answer === 'string' && !validAnswer(field, answer))
          answer = compactCity(field,answer) ?? answer;
        if (field.kind === 'file' && (answer === undefined || !validAnswer(field,answer)))
          return blocked('Verify the requested attachment and document type.');
        if (answer === undefined || !validAnswer(field,answer)) {
          questions.push({id:field.id,label:field.label,options:field.options,step:step+1});
          continue;
        }
        const identity = applicantField(field);
        if ((identity === 'email' && answer !== options.applicant.email) ||
            (identity === 'cv' && (typeof answer === 'string' || answer.sha256 !== options.applicant.cvSha256)))
          return blocked('The applicant email or CV differs from the active profile.');
        values.set(field.id, answer);
        if (accepted(raw,answer)) {
          if (identity) applicantVerified = true;
          continue;
        }
        if (written.has(field.id)) {
          // A native pattern or custom validation may prohibit punctuation.
          const retry = typeof answer === 'string' ? compactCity(field, answer) : undefined;
          if (raw.invalid && retry && validAnswer(field, retry)) {
            values.set(field.id,retry);
            fill ??= {index,answer:retry,id:field.id};
            continue;
          }
          return blocked('A value or attachment did not match its verified answer.');
        }
        if (raw.value && !['select','radio'].includes(raw.kind))
          return blocked('A prefilled value differs from the intended answer.');
        fill ??= {index,answer,id:field.id};
      }
      if (questions.length) return {state:'review',reason:'Answer these required questions in Daily Review.',questions};
      if (fill) {
        await options.guard();
        if (await send({mode:'fill',token:snap.token,index:fill.index,answer:fill.answer}) !== true)
          return blocked('Form changed before writing. Review the current fields.');
        written.add(fill.id);
        await page.waitForTimeout(100);
        const after = await read();
        const current = new Set(after.fields.filter(f => f.required).map(f => question(f,step,after).id));
        if ([...written].some(id => !current.has(id)))
          return blocked('Cannot verify all previously filled fields on this step.');
        snap = after;
        continue;
      }

      const action = snap.actions[0];
      if (action.disabled) return blocked('The application action is disabled.');
      if (action.kind === 'submit') {
        if (!applicantVerified) return blocked('No applicant email or CV was verified.');
        await options.guard();
        await options.reserve();
        reserved = true;
        // Navigation can tear down the executing frame before it returns.
        // Look for a receipt even then, and never retry the click.
        if (await send({mode:'submit',token:snap.token}).catch(() => undefined) === false) return uncertain;
        for (let i=0;i<32;i++) {
          await page.waitForTimeout(200);
          const after = await read().catch(() => undefined);
          if (!after) continue;
          if (!sameOrigin(after.url,origin)) return uncertain;
          const proof = receipt(after);
          if (proof && !after.actions.some(a => a.kind === 'submit')) return {state:'confirmed',reason:proof};
        }
        return uncertain;
      }

      await options.guard();
      const last = signature(snap);
      if (await send({mode:action.kind,token:snap.token}) === false) return blocked('Form changed before navigating.');
      for (let i=0;i<30;i++) {
        await page.waitForTimeout(150);
        const after = await read().catch(() => undefined);
        if (!after || signature(after) === last) continue;
        snap = after;
        break;
      }
      if (last === signature(snap)) return blocked('Cannot verify progress to the next page.');
      written.clear();
      verifiedOnPriorStep = applicantVerified;
      step++;
    }
    return blocked('Application reached the safe page or field limit.');
  } catch {
    return reserved ? uncertain : blocked('Check the dedicated extension, session, permissions and current page.');
  } finally {
    await consolePage?.close().catch(() => {});
  }
}
