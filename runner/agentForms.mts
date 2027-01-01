import { priorApplication, conflictingText, declaresConsent } from './formSafeguards.mts';
import { createHash } from 'node:crypto';
import type { BrowserContext, Page, Request, Response as BrowserResponse } from 'playwright';
import type { AgentField, AgentQuestion, AgentValue } from '../src/lib/agentTypes';
import { italyRemoteEligibility } from '../src/lib/scoring';
import { vacancyIdentity } from '../src/lib/vacancy';
import { applicationBoardKey, applicationPortalKey, posting, teamtailorHost } from '../src/lib/posting';
import { canReviewProcessing, municipalityField } from './agentAnswers.mts';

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
  policyUrl?: string; teamLocation?: boolean; phoneCountry?: string;
};
type Portal = {kind:'personio'|'recruitee'; id:string};
type Action = {
  kind: 'submit' | 'next' | 'open'; text: string; url: string; target: string; disabled: boolean; wrongForm: boolean;
  link: boolean; ambiguousNext: boolean; ownerMethod: string; method: string; client?: Portal;
};
type Snapshot = {
  token: string; url: string; title: string; text: string; unsupported: boolean; overflow: boolean;
  fields: Control[]; actions: Action[]; teamLoading?: boolean; applicationOpen?: boolean; receiptHeadings?: string[];
};
type Command = {mode: 'read'; receipt?: boolean} | {mode: Action['kind']; token: string; client?:string} |
  {mode: 'search'; token: string; index: number; query: string} |
  {mode: 'fill'; token: string; index: number; answer: AgentValue; client?:string};
export type FormTransport = (command: Command) => Promise<Snapshot | boolean | undefined>;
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
const isReceiptLine = (line:string) =>
  /^we have received your application and will contact you shortly[.!]$/i.test(line) ||
  /^your application was successfully submitted\. we['’]ll contact you if there are next steps\.$/i.test(line) ||
  /^(?:thank you for applying|thanks for applying|we(?:'ve| have) received your application|(?:your )?application (?:was |has been )?(?:successfully )?(?:submitted|received)(?: successfully)?|candidatura (?:inviata|ricevuta))[.!]?$/i.test(line);
const receipt = (snap: Snapshot) => snap.text.split('\n').map(line => line.trim()).find(isReceiptLine);
// Map only unequivocal acknowledgements to the receipt vocabulary shared
// by History and the cloud reconciler. A thank-you alone is insufficient.
function italianReceipt(line:string) {
  if (/^(?:abbiamo ricevuto la tua candidatura|la tua candidatura è stata ricevuta)[.!]?$/iu.test(line))
    return 'Candidatura ricevuta!';
  if (/^(?:la tua candidatura è stata inviata|candidatura inviata) con successo[.!]?$/iu.test(line))
    return 'Candidatura inviata!';
}
function teamReceipt(snap:Snapshot) {
  for (const line of snap.receiptHeadings ?? []) {
    if (isReceiptLine(line)) return line;
    const translated = italianReceipt(line);
    if (translated) return translated;
  }
}

const priorItalian = /\b(?:hai già (?:inviato|presentato) (?:la tua |la |una )?candidatura|candidatura (?:già (?:inviata|ricevuta)|duplicata))\b/iu;
function conflictingReceipt(snap: Snapshot) {
  const text = (snap.title + '\n' + snap.text).replace(/\s+/g,' ');
  return conflictingText(snap.title + '\n' + snap.text) ||
    priorItalian.test(text) ||
    /\b(?:errore|riprova|bozza|invio (?:fallito|non riuscito)|in attesa di (?:verifica|conferma)|(?:completa|conferma) la tua candidatura|(?:verifica|conferma) (?:il tuo indirizzo |la tua )?e-?mail|candidatura (?:incompleta|non (?:è stata |ancora )?(?:inviata|ricevuta)))\b/iu.test(text) ||
    snap.fields.some(field => field.required && (field.invalid || !field.value));
}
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
  // Posting identity intentionally ignores tracking parameters. It is not
  // sufficient for a form that introduces a second selector or redirect.
  const expected = new URL(initial);
  for (const [key,value] of target.searchParams) {
    if (/^(?:redirect(?:_?uri|_?url)?|return_?url|next|continue|destination)$/i.test(key)) return true;
    if (/^(?:(?:current)?job(?:_?id)?|gh_jid|(?:req|requisition|posting|opportunity|vacancy|position)_?id|id)$/i.test(key) &&
        (expected.searchParams.get(key) !== value || target.searchParams.getAll(key).length !== 1)) return true;
  }
  if (target.hash !== expected.hash && target.hash && !/^#(?:app|apply|apply-now|application)$/i.test(target.hash)) return true;
  return !!(posting(url) || /\/(?:jobs?|positions?|openings?|vacancies)\/[^/]+/i.test(target.pathname) ||
    [...target.searchParams.keys()].some(k => /^(?:job_?id|job|gh_jid|reqId)$/i.test(k))) &&
    !sameRequisition(url, initial);
}

function unrelatedDestination(url: string) {
  // A board login or alert sign-up on the same origin is not an employer
  // application, even when it contains the vacancy title and company name.
  return !!applicationBoardKey(url) ||
    /\/(?:sign[-_]?up|sign[-_]?in|login|register|registration|account\/create|subscribe|newsletter|job[-_]?alerts?|talent[-_]?pool)(?:\/|$)/i.test(decodeURIComponent(new URL(url).pathname));
}

// Teamtailor can replace a Turbo frame in place or return a receipt under
// the same job path. A suffix alone never establishes a submission.
function teamReceiptPath(url:string, initial:string) {
  const base = initial.replace(/\/applications\/new\/?$/,'');
  return base !== initial && url.startsWith(base+'/applications/') &&
    /^\/applications\/(?:success|submitted|received|confirmation|thanks|thank[-_]you)\/?$/.test(url.slice(base.length));
}

// Observe the exact form owner after reservation, without copying applicant
// data or initiating a request. Only the original top-frame POST and its
// same-origin redirect chain can corroborate an on-screen receipt.
function observeTeamSubmission(page:Page, endpoint:string, initial:string) {
  const origin = new URL(initial).origin;
  let post: Request | undefined;
  let accepted = false, failed = false;
  const request = (req:Request) => {
    if (req.url() !== endpoint || req.method() !== 'POST') return;
    try {
      if (post || req.redirectedFrom() || req.frame() !== page.mainFrame()
        || !['document','xhr','fetch'].includes(req.resourceType())) failed = true;
      else post = req;
    } catch { failed = true; } // Service workers can have no owning frame.
  };
  const response = (res:BrowserResponse) => {
    if (!post) return;
    let req = res.request();
    while (req.redirectedFrom()) req = req.redirectedFrom()!;
    if (req !== post) return;
    try {
      const url = res.url();
      if (!sameOrigin(url, origin) || unrelatedDestination(url) ||
          (targetsOtherJob(url,initial) && !teamReceiptPath(url,initial))) failed = true;
      else if (res.status() === 200 || res.status() === 201) accepted = true;
      else if (![301,302,303].includes(res.status())) failed = true;
    } catch { failed = true; }
  };
  page.on('request',request);
  page.on('response',response);
  return {
    accepted:()=>accepted, failed:()=>failed,
    close(){page.off('request',request); page.off('response',response);}
  };
}

function identifiesVacancy(snap: Snapshot, options: Options) {
  const role = plain(options.title), company = plain(options.company);
  if (!role || !company) return false;
  const portal = snap.actions[0]?.client;
  if (portal && snap.text.split('\n',20).some(line=>plain(line)===role)) {
    const expected = portal.kind === 'personio' ? role+' jobs at '+company : company+' '+role+' application';
    return plain(snap.title)===expected;
  }
  // Avoid matching substrings of other roles and employers ("Designer" in
  // "Senior Designer") or an incidental mention buried in a job description.
  const headings = [snap.title,...snap.text.split('\n',20)].flatMap(line =>
    [line,...line.replace(/\s+/g,' ').split(/ [|·•@–—-] /)]).map(line => plain(line).replace(/^(?:job application for|apply for|position) /,''));
  if (headings.some(line => line === role + ' at ' + company ||
      line === role + ' ' + company || line === company + ' ' + role)) return true;
  return headings.includes(role) && headings.some(line => line === company ||
    line.replace(/^(?:about|company|employer|careers at) /,'').replace(/ (?:ltd|llc|inc|limited|corp)$/,'') === company);
}

// The bridge has also checked the requisition ID, checkbox, link and form
// owner. Permit only this entire declaration, never adjacent or extra terms.
function applicationDeclaration(snap: Snapshot, options: Options, origin: string) {
  const consent = snap.fields.filter(f => f.kind === 'application-consent');
  const field = consent[0];
  const host = teamtailorHost(options.company.toLowerCase());
  if (!host || origin !== 'https://' + host || !applicationPortalKey(snap.url) ||
      applicationPortalKey(snap.url) !== applicationPortalKey(options.url) ||
      consent.length !== 1 || !field.required || field.unsupported ||
      field.policyUrl !== origin + '/privacy-policy' || field.form !== origin + '/applications' ||
      snap.actions.length !== 1 || snap.actions[0].kind !== 'submit' || snap.actions[0].url !== field.form ||
      field.options.length !== 2 || field.options[0] !== 'Yes' || field.options[1] !== 'No') return;
  const declaration = 'By submitting this application, I agree that I have read the Privacy Policy and confirm that ' +
    options.company + ' stores my personal details to be able to process my job application.';
  const italian = 'Inviando questa candidatura, dichiaro di aver letto la Informativa sulla Privacy e accetto che ' +
    options.company + ' memorizzi i miei dati personali per poter elaborare la mia candidatura.';
  if (field.label === declaration || field.label === italian) return field;
}

function checkPage(snap: Snapshot, options: Options, origin: string): Result | undefined {
  if (!sameOrigin(snap.url, origin) || !sameRequisition(snap.url, options.url) ||
      unrelatedDestination(snap.url) || targetsOtherJob(snap.url, options.url))
    return blocked('Employer destination or vacancy changed.');
  if (receipt(snap) || teamReceipt(snap) || priorItalian.test(snap.text) || snap.text.split('\n').some(line=>italianReceipt(line.trim())) ||
      priorApplication.test((snap.title + '\n' + snap.text).replace(/\s+/g,' ')))
    return blocked('Possible prior application. Check the existing receipt.');
  if (/no longer (?:accepting applications|available)|(?:vacancy|position|posting|job) (?:is )?(?:closed|expired|filled)|applications? (?:are )?closed/i.test(snap.text))
    return {state:'excluded',reason:'The vacancy has closed.'};
  if (/\b(?:start|begin|resume|record|complete|take) (?:(?:your|our|a|an|the|this) )?(?:(?:ai|voice|video|automated|recorded|one-way) )*(?:interview|assessment)\b/i.test(snap.text.replace(/\s+/g,' ')) ||
      /\b(?:ai|voice|video|automated|recorded|one-way) interview\b/i.test(snap.title))
    return blocked('Interview step detected. Review this application manually.');
  if (snap.overflow || snap.unsupported ||
      /checking your browser|verify (?:that )?you are (?:a )?human|are you a robot|i(?: am|['’]m) not a robot|(?:complete|solve) (?:the |this |a )?(?:re)?captcha|sign in to (?:apply|continue)|complete (?:the |this )?assessment|enter (?:the )?verification code/i.test(snap.text))
    return blocked('Review a browser challenge, embedded form or unsupported control.');
  // Only an exact, standalone, single-application question can be reviewed
  // separately. Any surrounding terms or declaration still stop the run.
  const processing = new Set(snap.fields.filter(canReviewProcessing).map(f=>f.label));
  const consent = applicationDeclaration(snap, options, origin);
  if (!consent && snap.fields.some(f => f.kind === 'application-consent'))
    return blocked('Submission includes a personal declaration or consent.');
  let declarations = snap.text.split('\n').filter(line=>
    !processing.has(line.trim().replace(/\s*[*✱]+$/, '').replace(/\s+/g,' '))).join('\n');
  if (consent) {
    declarations = declarations.replace(/\s+/g,' ');
    if (!declarations.includes(consent.label)) return blocked('Cannot verify the privacy declaration on this page.');
    declarations = declarations.replace(consent.label, '');
  }
  if (declaresConsent(declarations))
    return blocked('Submission includes a personal declaration or consent.');
  if (!identifiesVacancy(snap, options))
    return blocked('Cannot verify the employer and vacancy on this page.');
  // Remove only the work-permission question stem. The same line can also
  // contain an explicit hiring restriction, even after the question mark.
  let prose = snap.text.replace(/\b(?:are you (?:currently )?(?:legally )?(?:authori[sz]ed|eligible)|do you (?:currently )?have (?:the )?(?:right|permission)) to work in\b/gi, '');
  // A prior-experience question is not an on-site requirement. Remove only
  // its own title and explicit history choices, never nearby employer terms.
  for (const f of snap.fields) {
    if (consent && f.kind === 'radio' &&
        f.label === 'Do you require visa sponsorship to work in the UK, or in the European country where you are based?')
      prose = prose.replace(f.label, '');
    if (f.kind !== 'radio' || !/^have you (?:previously |ever )?worked in a remote or hybrid environment\??$/i.test(f.label)) continue;
    prose = prose.replace(f.label, '');
    for (const choice of f.options) {
      if (/^(?:yes|no)[, ]+(?:fully |only )?(?:hybrid|in office|in person|on[- ]?site)$/i.test(choice))
        prose = prose.replace(choice, '');
    }
  }
  const geo = italyRemoteEligibility({ title:options.title, description:prose, location:'', remoteEvidence:'', remoteScope:'unknown' });
  if (geo.reason === 'excludes Italy' || geo.reason === 'onsite' || geo.reason.startsWith('country-limited:'))
    return {state:'excluded', reason:'The employer excludes applicants in Italy or requires on-site attendance.'};
  if (snap.actions.length !== 1) return blocked('Cannot identify a single application action.');
  const action = snap.actions[0];
  // GET puts applicant details in browser history, request URLs and logs.
  // Reject older bridges without method evidence and unsafe native defaults
  // before requesting answers, uploading documents or touching controls.
  if (action.client) {
    // Missing native method on one of two known JS-only forms is never
    // authority to click a GET submitter. Only use the sealed JS transport.
    const {kind,id}=action.client;
    const path = new URL(snap.url);
    if (action.kind !== 'submit' || action.url !== snap.url || action.method !== 'get' || action.ownerMethod !== 'get' ||
        !applicationPortalKey(snap.url) || path.search || path.hash || !/^[1-9]\d{0,14}$/.test(id) ||
        !((kind === 'personio' && /^[a-z0-9-]+\.jobs\.personio\.(?:de|com)$/.test(path.hostname) &&
          path.pathname === '/job/'+id+'/apply') ||
          (kind === 'recruitee' && /^[a-z0-9-]+\.recruitee\.com$/.test(path.hostname) &&
          /^\/o\/[a-z0-9-]+\/c\/new$/.test(path.pathname))) ||
        snap.fields.some(f=>f.form !== snap.url) ||
        !['email','cv'].every(k=>snap.fields.filter(f=>f.required && applicantField(f)===k).length===1))
      return blocked('The application form could not be bound to this vacancy.');
  } else if ((action.kind === 'submit' || snap.fields.some(field => field.form)) &&
      (action.ownerMethod !== 'post' || action.method !== 'post'))
    return blocked('The destination or form owner could not be verified.');
  if (action.kind === 'next' && action.ambiguousNext !== false)
    return blocked('This navigation control could submit the application.');
  if ((action.kind === 'open' || action.link) && !sameRequisition(action.url, options.url))
    return blocked('Cannot bind the application link to this vacancy.');
  if (!sameOrigin(action.url, origin) || unrelatedDestination(action.url) || targetsOtherJob(action.url,options.url) || (action.target && action.target !== '_self') || action.wrongForm)
    return blocked('The destination or form owner could not be verified.');
  if (action.kind === 'submit' && /^submit$/i.test(action.text) &&
      !/\b(?:job application|application form|apply (?:now|for|to)|your application|apply|resume|curriculum vitae|cv)\b/i.test(snap.text))
    return blocked('This Submit button may be unrelated to the application.');
  for (const field of snap.fields) {
    if ((field.form && (!sameOrigin(field.form, origin) || unrelatedDestination(field.form) || targetsOtherJob(field.form,options.url))) || (field.target && field.target !== '_self'))
      return blocked('The form has an unexpected destination.');
    if (field.credential || (field !== consent && field.required && ((personal.test(field.label) && !canReviewProcessing(field)) || field.kind === 'checkbox')))
      return blocked('This step needs personal confirmation or sign-in.');
    if (field.required && (!field.label || field.unsupported || !['text','textarea','url','email','tel','date','number','select','radio','file','combobox','application-consent'].includes(field.kind)))
      return blocked('A required field cannot be safely identified or edited.');
    if (!field.required && field.value)
      return blocked('Review prefilled personal information or consent.');
    if (field.required && field.options.length && /country of residence|residence country|where are you from|where (?:do you live|are you based)|current country/i.test(field.label) &&
        !/phone|dial|code|prefix/i.test(field.label) && !field.options.some(o => /\b(?:italy|italia|europe|european economic area|eea|emea|eu|other|worldwide)\b|^it$/i.test(o)))
      return {state:'excluded', reason:'The required residence choices exclude Italy.'};
  }
}

function question(f: Control, step: number, snap: Snapshot): AgentField {
  const {kind,required,options,maxLength,min,max} = f;
  const label = kind === 'application-consent' ? f.label + '\nPrivacy Policy: ' + f.policyUrl : f.label;
  const scope = [vacancyIdentity(snap.url), step, snap.title, kind, label, options];
  if (kind === 'application-consent') scope.push(snap.url, f.form);
  if (canReviewProcessing(f)) scope.push(snap.url, f.form, snap.actions[0]?.url);
  if (min != null || max != null) scope.push(JSON.stringify([min,max]));
  return {id:createHash('sha256').update(JSON.stringify(scope)).digest('hex'),kind,label,required,options,maxLength,min,max};
}

// Equivalent municipality/province formatting only. Never remove digits or
// alter the meaning of arbitrary answers in response to a validator.
function compactCity(field: AgentField, answer: string) {
  if (['text','textarea'].includes(field.kind) && (municipalityField(field.label) || /\blocation\b/i.test(field.label)) &&
      /^[\p{L} .'’-]+ \([A-Z]{2}\)$/u.test(answer)) return answer.replace(/[()]/g,'');
}

function validAnswer(field: AgentField, value: AgentValue) {
  if (typeof value !== 'string')
    return field.kind === 'file' && value.base64.startsWith('JVBERi0') && /^[^/\\\0]+\.pdf$/i.test(value.name) &&
      createHash('sha256').update(Buffer.from(value.base64,'base64')).digest('hex') === value.sha256;
  if (field.kind === 'number' && (!Number.isFinite(Number(value)) ||
      (field.min != null && Number(value)<field.min) || (field.max != null && Number(value)>field.max))) return false;
  return field.kind !== 'file' && !!value.trim() && (field.maxLength == null || value.length <= field.maxLength) &&
    ((!['select','radio'].includes(field.kind) && !field.options.length) || field.options.filter(o => o === value).length === 1);
}

const internationalPhone = (value:string) => /^\+[\d ()-]+$/.test(value) ? value.replace(/[ ()-]/g,'') : '';
function accepted(field: Control, answer: AgentValue) {
  if (field.invalid) return false;
  if (typeof answer !== 'string') return field.value === answer.name && field.sha256 === answer.sha256;
  if (field.phoneCountry && field.kind === 'tel')
    return field.phoneCountry === 'Italy' && /^\+39\d{6,12}$/.test(internationalPhone(answer)) &&
      internationalPhone(answer) === internationalPhone(field.value);
  return field.value === answer;
}

// JS-only forms must not fall through to native GET. Allow the portal's
// own requests only after reservation. No redirect, retry, unrelated API
// or second attempt, even if the form's JS changes after inspection.
async function guardPortal(page:Page, url:string, client:Portal, applicant:Options['applicant'], reserved:()=>boolean) {
  const {origin} = new URL(url);
  const personio = client.kind === 'personio';
  const documents = origin+'/api/v1/documents?jobId='+client.id;
  const application = origin+(personio ? '/api/v1/jobs/'+client.id+'/application' : '/candidates');
  let uploaded = false, started = false, success = false, failed = false;
  let cvId:string|undefined;
  await page.route('**/*',async route=>{
    const req = route.request();
    const attachment = personio && req.url()===documents;
    const reject = () => { failed=true; return route.abort().catch(()=>{}); };
    if (!reserved() || started || failed || (!attachment && req.url()!==application))
      return route.abort();
    if (req.method()!=='POST' || req.isNavigationRequest() || req.redirectedFrom() || (attachment && uploaded))
      return reject();
    if (attachment) uploaded=true;
    else started=true;
    try {
      if (attachment || !personio) {
        const content = req.headers()['content-type'];
        const bytes = req.postDataBuffer();
        if (!bytes || !content?.startsWith('multipart/form-data;')) return reject();
        const data = await new Response(new Uint8Array(bytes),{headers:{'Content-Type':content}}).formData();
        const files = [...data.values()].filter(v=>typeof v!=='string');
        const cv = data.get(attachment ? 'file' : 'candidate[cv]');
        if (!cv || typeof cv==='string' || files.length!==1 || data.getAll(attachment ? 'file' : 'candidate[cv]').length!==1 ||
            createHash('sha256').update(new Uint8Array(await cv.arrayBuffer())).digest('hex')!==applicant.cvSha256 ||
            (!attachment && (data.getAll('offerId').length!==1 || data.get('offerId')!==client.id ||
              data.getAll('candidate[email]').length!==1 || data.get('candidate[email]')!==applicant.email)))
          return reject();
      } else {
        const body = req.postDataJSON();
        if (!cvId || body?.email!==applicant.email || body.files?.length!==1 ||
            body.files[0]?.category!=='cv' || body.files[0].uuid!==cvId) return reject();
      }
      const response = await route.fetch({maxRedirects:0,maxRetries:0,timeout:15000});
      if (!response.ok()) return reject();
      if (attachment) {
        const doc = await response.json();
        if (typeof doc?.uuid !== 'string' || !doc.uuid) return reject();
        cvId=doc.uuid;
      } else success=true;
      await route.fulfill({response});
    } catch { await reject(); }
  });
  return {client,url,confirmed:()=>success,failed:()=>failed};
}

// A reviewed reference address or a text question mentioning a résumé cannot
// establish applicant identity. Require a matching label, value and read-back.
function applicantField(field: Pick<AgentField, 'kind'|'label'>) {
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

/** One dedicated tab per vacancy. The default extension and the optional cloud
 * transport both run inspection in an isolated world, without page callbacks. */
export async function runAgentForm(page: Page, options: Options, transport?: FormTransport): Promise<Result> {
  let consolePage: Page | undefined;
  let team: ReturnType<typeof observeTeamSubmission> | undefined;
  let reserved = false;
  try {
    const origin = new URL(options.url).origin;
    if (page.url() !== 'about:blank' || !sameOrigin(options.url, origin))
      return blocked('A new runner tab and a secure employer URL are required.');
    await options.guard();
    let send = transport;
    if (!send) {
      await page.goto(bridge, {timeout: 5000});
      const tabId = await page.evaluate(() => (window as unknown as RunnerWindow).runnerTabId());
      if (!Number.isInteger(tabId)) return blocked('Cannot bind the application tab.');
      consolePage = await page.context().newPage();
      await consolePage.goto(bridge, {timeout: 5000});
      const control = await consolePage.evaluateHandle(() => (window as unknown as RunnerWindow).runnerCommand);
      send = command => control.evaluate((fn,args) => fn(args), {tabId,command});
    }
    const read = async (captureReceipt=false) => {
      if (!sameOrigin(page.url(), origin)) throw Error('Employer changed');
      const snap = await send(captureReceipt ? {mode:'read',receipt:true} : {mode:'read'});
      if (!snap || typeof snap !== 'object' || !snap.token) throw Error('Bridge unavailable');
      return snap;
    };
    await options.guard();
    const response = await page.goto(options.url, {waitUntil:'domcontentloaded',timeout:20000});
    if (response?.status() === 404 || response?.status() === 410) return {state:'excluded',reason:'Posting no longer available.'};
    if (!response?.ok()) return blocked('The employer page could not be loaded.');
    let snap = await read();
    // Client-rendered forms can arrive after DOMContentLoaded.
    for (let i=0; i<(snap.teamLoading ? 60 : 20) && (snap.teamLoading || (!snap.actions.length && !snap.unsupported)); i++) {
      await page.waitForTimeout(150);
      snap = await read();
    }
    if (snap.actions[0]?.client) {
      // The server-rendered fields may be visible before the JS submit
      // handler, file widget, and normal browser checks have initialized.
      // Let those finish before locking down requests or writing any data.
      await page.waitForLoadState('networkidle',{timeout:5000}).catch(()=>{});
      snap = await read();
    }
    let step = 0;
    let verifiedOnPriorStep = false;
    let disabledSince = 0;
    let portal: Awaited<ReturnType<typeof guardPortal>> | undefined;
    const values = new Map<string,AgentValue>();
    const written = new Set<string>();
    for (let iterations = 0; iterations < 100 && step < 12; iterations++) {
      const hold = checkPage(snap, options, origin);
      if (hold) return hold;
      const client=snap.actions[0].client;
      if (portal && (portal.url!==snap.url || portal.client.kind!==client?.kind || portal.client.id!==client?.id))
        return blocked('The application form changed before submission.');
      if (client && !portal) portal=await guardPortal(page,snap.url,client,options.applicant,()=>reserved);
      let applicantVerified: boolean = verifiedOnPriorStep;
      // Only a single, required employment-country field in this verified form
      // supplies jurisdiction. Residence and citizenship cannot substitute.
      const countries = snap.fields.filter(f => f.required && /^select your country of employment$/i.test(f.label));
      const country = countries.length === 1 ? countries[0] : undefined;
      let employmentCountry: string | undefined;
      if (country) {
        const field = question(country,step,snap);
        const answer = values.get(field.id) ?? await options.resolve(field);
        if (typeof answer === 'string' && validAnswer(field,answer) && (!country.value || accepted(country,answer))) {
          employmentCountry = answer;
          values.set(field.id, answer);
        }
      }
      const locations = snap.fields.filter(f => f.teamLocation && f.required);
      let applicationRegion: string | undefined;
      if (locations.length === 1) {
        const location = locations[0];
        const field = {...question(location,step,snap), employmentCountry, teamLocation:true};
        const answer = values.get(field.id) ?? await options.resolve(field);
        if (answer === 'Europe' && validAnswer(field,answer) && (!location.value || accepted(location,answer))) {
          applicationRegion = answer;
          values.set(field.id, answer);
        }
      }
      const seen = new Set<string>();
      const questions: AgentQuestion[] = [];
      let fill: {index:number;answer:AgentValue;id:string} | undefined;
      for (const [index, raw] of snap.fields.entries()) {
        if (!raw.required) continue;
        const field: AgentField & { applicationRegion?: string } = question(raw,step,snap);
        if (applicationRegion && !raw.teamLocation) field.applicationRegion = applicationRegion;
        const processing = raw.kind === 'application-consent' || canReviewProcessing(raw);
        if (processing && raw.value && !written.has(field.id))
          return blocked('Review prefilled personal information or consent.');
        if (employmentCountry && country !== raw) field.employmentCountry = employmentCountry;
        if (seen.has(field.id)) return blocked('Cannot distinguish two identical required questions.');
        seen.add(field.id);
        let answer = values.get(field.id) ?? await options.resolve(field);
        if (raw.teamLocation && answer && answer !== 'Europe')
          return blocked('Review the location and applicable work permission.');
        if (processing && typeof answer === 'string' && /^no$/i.test(answer))
          return blocked('Application processing consent was declined.');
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
          // A portal may reject a zero amount without publishing min=1. Ask
          // the normal resolver again, keeping the reviewed answer's identity.
          if (field.kind==='number' && raw.invalid && typeof answer==='string' && /^0+$/.test(answer) &&
              (field.min == null || field.min===0) && validAnswer(field,'1') &&
              await options.resolve({...field,min:1})==='1') {
            values.set(field.id,'1');
            fill ??= {index,answer:'1',id:field.id};
            continue;
          }
          // A native pattern or custom validation may prohibit punctuation.
          const retry = typeof answer === 'string' ? compactCity(field, answer) : undefined;
          if (raw.invalid && raw.value === answer && retry && validAnswer(field, retry)) {
            values.set(field.id,retry);
            fill ??= {index,answer:retry,id:field.id};
            continue;
          }
          return blocked('A value or attachment did not match its verified answer.');
        }
        const defaultDialCode = portal?.client.kind==='recruitee' && raw.kind==='tel' && raw.phoneCountry &&
          /^\+\d{1,3}$/.test(raw.value) && typeof answer==='string' && /^\+39\d{6,12}$/.test(internationalPhone(answer));
        if (raw.value && !defaultDialCode && !['select','radio'].includes(raw.kind))
          return blocked('A prefilled value differs from the intended answer.');
        if (!fill || raw===country) fill = {index,answer,id:field.id};
      }
      // Firestore accepts 50 questions per review. Check the entire form
      // first. On resume, saved answers resolve by ID and expose the rest.
      if (questions.length) return {
        state:'review', reason:'Answer these required questions in Daily Review.', questions:questions.slice(0,50)
      };
      if (snap.actions[0].kind === 'submit' && !verifiedOnPriorStep &&
          !snap.fields.some(f => f.required && applicantField(f)))
        return blocked('No applicant email or CV was verified.');
      if (fill) {
        await options.guard();
        const raw = snap.fields[fill.index];
        if (raw.kind === 'combobox' && typeof fill.answer === 'string') {
          // Find the options through the bound input only. Reject changed
          // fields, redirected forms, and non-unique or unverified selections.
          const municipality = municipalityField(raw.label);
          const city = municipality || /\blocation\b/i.test(raw.label);
          const query = city ? fill.answer.split(',')[0].trim().replace(
            municipality === 'pair' ? / (?:\([A-Z]{2}\)|[A-Z]{2})$/ : / \([A-Z]{2}\)$/, '') : fill.answer;
          if (await send({mode:'search',token:snap.token,index:fill.index,query}) !== true)
            return blocked('The choice field changed before searching.');
          let expanded: Snapshot | undefined;
          for (let i=0;i<20;i++) {
            await page.waitForTimeout(125);
            const current = await read();
            if (current.fields[fill.index]?.options.length) { expanded = current; break; }
          }
          if (!expanded || expanded.url !== snap.url || signature(expanded)!==signature(snap) ||
              JSON.stringify(expanded.actions)!==JSON.stringify(snap.actions))
            return blocked('Cannot verify a unique choice list for this question.');
          const hold = checkPage(expanded, options, origin);
          if (hold) return hold;
          const field = question(expanded.fields[fill.index],step,expanded);
          if (raw !== country) field.employmentCountry = employmentCountry;
          // A reviewed literal can match a newly opened option exactly. A
          // longer place name needs its own independent evidence or review.
          // Recheck the expanded city list even on a literal hit. Multiple
          // renderings of the same municipality may map to distinct records.
          const selected = !municipality && validAnswer(field,fill.answer) ? fill.answer : await options.resolve(field);
          if (typeof selected !== 'string' || !validAnswer(field,selected)) {
            return {state:'review',reason:'Choose a verified answer in Daily Review.',questions:[
              {id:field.id,label:field.label,options:field.options,step:step+1}
            ]};
          }
          if (raw === country && plain(selected)!==plain(fill.answer))
            return blocked('The employment country selection changed.');
          fill.answer = selected;
          values.set(fill.id,selected);
          snap = expanded;
          await options.guard();
        }
        if (await send({mode:'fill',token:snap.token,index:fill.index,answer:fill.answer,client:client?.id}) !== true)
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
      if (action.disabled) {
        // Upload/validation callbacks often re-enable Submit asynchronously.
        // Re-run the entire read-back rather than clicking a stale action.
        disabledSince ||= Date.now();
        if (Date.now()-disabledSince >= 4000) return blocked('The application action is disabled.');
        await page.waitForTimeout(250);
        snap=await read();
        continue;
      }
      disabledSince = 0;
      if (action.kind === 'submit') {
        if (!applicantVerified) return blocked('No applicant email or CV was verified.');
        await options.guard();
        await options.reserve();
        reserved = true;
        if (applicationDeclaration(snap,options,origin)) team = observeTeamSubmission(page,action.url,snap.url);
        // Navigation can tear down the executing frame before it returns.
        // Look for a receipt even then, and never retry the click.
        if (await send({mode:'submit',token:snap.token,client:client?.id}).catch(() => undefined) === false) return uncertain;
        for (let i=0;i<(portal || team ? 160 : 32);i++) {
          await page.waitForTimeout(200);
          if (portal?.failed() || team?.failed()) return uncertain;
          const after = await read(!!team).catch(() => undefined);
          if (!after) continue;
          if (!sameOrigin(after.url,origin) || unrelatedDestination(after.url) ||
              (targetsOtherJob(after.url,options.url) && !(team && teamReceiptPath(after.url,snap.url)))) return uncertain;
          const proof = team ? teamReceipt(after) : receipt(after);
          if (proof && conflictingReceipt(after)) return uncertain;
          if (team && (!team.accepted() || team.failed() || after.applicationOpen !== false)) continue;
          if (portal && proof && !(after.url===portal.url ||
              (portal.client.kind==='recruitee' && after.url===portal.url.replace(/\/c\/new$/, '/applied')))) return uncertain;
          if (portal && !portal.confirmed()) continue;
          if (proof && !after.overflow && !after.unsupported && !after.actions.some(a => a.kind === 'submit')) return {state:'confirmed',reason:proof};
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
    team?.close();
    await consolePage?.close().catch(() => {});
  }
}
