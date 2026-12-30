import { conflictingText, declaresConsent, priorApplication } from './formSafeguards.mts';
import { italyRemoteEligibility } from '../src/lib/scoring';
import { applicationFrames } from './formFrames.mts';
import { chooseSavedResume, savedResumes } from './savedResumes.mts';
export { chooseSavedResume, type ResumeChoice, type SavedResume } from './savedResumes.mts';
import { resolveWwr, employerMatches } from './wwr.mts';
import { fillVeriff } from './veriff.mts';
import { type Page, type Locator, type Frame } from 'playwright';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { posting } from '../src/lib/posting';
import { atsLabel, detectATSFromPage } from '../src/lib/applicationAssistant';
import type { Selection, Receipt } from '../src/lib/selectedSubmission';
import type { BatchSubmissionAuthorization } from './batchExecution.mts';
import { verifyStoredApplicationBatch } from '../src/lib/batchApproval';
import { buildFillScript } from '../src/lib/atsAutofill';
import { fillAshbyForm } from './ashby.mts';
import { fillContextualProfessionalAnswers, fillExplicitLeverAnswers } from './explicitAnswers.mts';
import { fillExtras } from './apply.mts';
import { clickNonSubmit, fillWidgetsWithPlaywright } from './widgetRunner.mts';
import { fieldsFromProfile } from './input.mts';
import { autofillReportProblem, type AutofillReport } from './autofillReport.mts';
import { clickNext } from './apply.mts';
import { atInterview, stepKey, waitForTransition } from './progress.mts';
import { attachToBrowser, JOBPILOT_HOME, launchPersistentRunnerContext, withTimeout } from './launcher.mts';
import { receiptMatchesItem, runApprovedBatch, type BatchReconciliation } from './batchExecution.mts';


const home = JOBPILOT_HOME;
const uuid = /^[a-f0-9-]{36}$/;
const norm = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();
const sha256Pattern = /^[a-f0-9]{64}$/i;

/**
 * When the owner approved a tailored PDF, the browser serves those exact bytes and their SHA-256
 * travels in the Selection. Verify the decoded bytes before any upload; a mismatch means nothing
 * is sent rather than silently attaching a different file.
 */
function pdfHashProblem(s: Selection, buffer: Buffer): string | undefined {
  if (!s.fileSha256) return undefined;
  if (!sha256Pattern.test(s.fileSha256)) return 'The approved CV hash is invalid. Nothing sent.';
  const actual = createHash('sha256').update(buffer).digest('hex');
  if (actual !== s.fileSha256.toLowerCase())
    return 'The CV bytes provided do not match the owner-approved SHA-256. Nothing sent.';
  return undefined;
}

/** HTTP status of the page the runner is on: closed postings, refusals and auth walls never advance. */
function statusGuard(status: number | undefined): string | undefined {
  if (status === undefined) return undefined;
  if (status === 404 || status === 410)
    return `The employer posting is closed or removed (${status}). Mark the job as closed in JobPilot; nothing was sent.`;
  if (status === 403) return 'The employer site refused access (403). Nothing was sent.';
  if (status === 401) return 'The employer page requires sign-in (401). Nothing was sent.';
  if (status === 429) return 'The employer site is rate-limiting requests (429). Nothing was sent; try again later.';
  if (status >= 500) return `The employer site returned a server error (${status}). Nothing was sent.`;
  return undefined;
}

const CHALLENGE_TEXT =
  /just a moment|checking your browser|verify you are human|unusual traffic|attention required|human verification|are you a robot|cf-chl|complete the security check/i;
const CLOSED_TEXT =
  /job posting.{0,40}(?:closed|removed)|couldn.t find anything here|position (?:is )?(?:no longer|already) (?:available|filled)|this job (?:is )?(?:no longer|has been) (?:available|closed|removed|filled)|posting (?:is )?(?:closed|expired|no longer (?:available|open))|no longer accepting applications|applications? (?:are|is) (?:now )?closed|job (?:not found|does not exist|has expired)|vacancy (?:is )?(?:closed|filled)/i;
const finalLabel = /^(submit application|submit my application|send application|finish application)$/i;
const success =
  /^(?:your )?application (?:was |has been )?(?:successfully )?(?:submitted|received)(?: successfully)?[.!]?$|^thank you for applying[.!]?$|^we(?:'ve| have) received your application[.!]?$/i;

// A visible title is insufficient if a form or its submit button posts to
// another requisition. Check actual resolved URLs, including <base> and overrides.
async function destinationMatches(scope: Locator, key: string, automatic: boolean) {
  const links = await scope.evaluate((root, automatic) => {
    const forms = [...root.querySelectorAll('form')].filter(f => {
      const fields = [...f.querySelectorAll('input:not([type=hidden],[type=submit]), textarea, select')];
      return fields.length > 0 && !fields.every(n => n.matches('input[type=search]'));
    });
    const controls = [...root.querySelectorAll<HTMLButtonElement|HTMLInputElement>('button[formaction],input[formaction]')]
      .filter(n => !n.form || forms.includes(n.form));
    if (forms.some(f => (automatic || f.hasAttribute('method') || f.hasAttribute('action')) && f.method !== 'post') ||
        [...root.querySelectorAll('[formmethod]')].some(c => c.getAttribute('formmethod')?.toLowerCase() !== 'post'))
      return null;
    return { here:location.href, destinations:[
      ...forms.map(f => f.action), ...controls.map(c => c.formAction)
    ] };
  }, automatic).catch(() => undefined);
  if (!links) return false;
  return links.destinations.every(dest => {
    if (dest === links.here) return true;
    const url = new URL(dest);
    return posting(dest)?.key === key && url.origin === new URL(links.here).origin &&
      ![...url.searchParams.keys()].some(k=>/^(?:job_?id|posting_?id|req_?id|redirect|returnurl|next)$/i.test(k));
  });
}

// The approved vacancy snapshot cannot authorize a different declaration
// or a new location restriction that appears only on the employer's form.
async function batchPageBlocked(page: Page, title: string) {
  const bodies = await Promise.all(applicationFrames(page).map(frame =>
    frame.locator('body').innerText({timeout:1500}).catch(() => undefined)));
  if (!bodies.length || bodies.some(body => !body)) return true;
  const text = bodies.join(' ').replace(/\s+/g, ' ');
  if (declaresConsent(text) || priorApplication.test(text) || CLOSED_TEXT.test(text) || CHALLENGE_TEXT.test(text)) return true;
  const geo = italyRemoteEligibility({title, description:text, location:'', remoteEvidence:'', remoteScope:'unknown'});
  return geo.reason === 'excludes Italy' || geo.reason === 'onsite' || geo.reason.startsWith('country-limited:');
}

// Pin the real button and its form. Unrelated site search controls and
// filenames from a saved LinkedIn resume are not submission evidence.
async function approvedAttachment(button: import('playwright').ElementHandle, s: Selection) {
  return button.evaluate(async (el, file) => {
    if (!(el instanceof HTMLButtonElement) || !file.hash) return false;
    const form = el.form;
    if (!form || form.method !== 'post' || (el.hasAttribute('formmethod') && el.formMethod !== 'post')) return false;
    const action = el.hasAttribute('formaction') ? el.formAction : form.action;
    if (action !== location.href) return false;
    const files = Array.from(form.elements).flatMap(n =>
      n instanceof HTMLInputElement && n.type === 'file' && !n.disabled ? Array.from(n.files ?? []) : []);
    if (files.length !== 1 || files[0].name !== file.name || files[0].size > 10 * 1024 * 1024) return false;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await files[0].arrayBuffer()));
    return Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('') === file.hash;
  }, {name:s.file, hash:s.fileSha256}).catch(() => false);
}

async function confirmation(page: Page, company: string) {
  const texts = await Promise.all(
    applicationFrames(page).map((frame) => frame.locator('body').innerText({ timeout: 1500 }).catch(() => ''))
  );
  if (conflictingText([await page.title(), ...texts].join('\n')) || texts.some(text => /(?:could not|failed to|unable to|not (?:yet )?(?:complete|received|submitted)|already (?:have|applied)|confirm your email|verify your email|finish your application|submission error|application (?:was |is )?unsuccessful|error occurred|saved as (?:a )?draft|previously applied|already sent an application)/i.test(text))) return;
  const lines = texts.join('\n').split('\n').map((line) => line.trim());
  return lines.find(
    (line) =>
      success.test(line) || norm(line).replace(/[.!]$/, '') === 'your application was sent to ' + norm(company)
  );
}

/**
 * The resume attached to the form. It is the CV JobPilot asked for, except on LinkedIn when the
 * resume saved there is named differently and a substitute was picked instead (see chooseSavedResume).
 */
async function identityMatches(
  scope: Locator,
  request: Selection,
  linkedIn: boolean,
  attached?: string
) {
  const files = attached ? [request.file, attached] : [request.file];
  const text = await scope.innerText();
  const values = await scope
    .locator('input:visible:not([type=password]), textarea:visible')
    .evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value));
  if (linkedIn) {
    const lines = text.split('\n').map(norm);
    return (
      /review your application/i.test(text) &&
      lines.includes(norm(request.name)) &&
      lines.includes(norm(request.email)) &&
      files.some((file) => lines.includes(norm(file)))
    );
  }
  const normalized = values.map(norm);
  const names = norm(request.name).split(' ');
  const nameOk =
    normalized.includes(norm(request.name)) ||
    (names.length > 1 && normalized.includes(names.slice(0, -1).join(' ')) && normalized.includes(names.at(-1)!));
  const uploads = await scope
    .locator('input[type=file]')
    .evaluateAll((els) => els.flatMap((el) => Array.from((el as HTMLInputElement).files ?? [], (f) => f.name)));
  return nameOk && normalized.includes(norm(request.email)) && files.some((file) => uploads.includes(file));
}

/**
 * The owner-facing wait description. The wait is configurable, so the receipt states the wait that
 * actually applies instead of a constant: whole minutes, rounded, never "0 minutes".
 */
export function waitMessage(wait: number): string {
  const minutes = Math.max(1, Math.round(wait / 60_000));
  return `Prepared, but not submitted within ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}. Nothing was sent.`;
}

function receiptFor(s: Selection, result: Receipt['result'], message: string): Receipt {
  return {
    id: s.id,
    jobId: s.jobId,
    draftId: s.draftId,
    url: s.url,
    at: new Date().toISOString(),
    result,
    message,
    ...(s.answerEvidence?.length ? { answerEvidence: s.answerEvidence } : {})
  };
}

// Persist the uncertain state BEFORE the only irreversible click. Never replay a send.
/**
 * Fill only answers explicitly carried by the approved selection.
 * This pass never clicks Next, Review or Submit.
 */
async function fillPreparedAnswers(
  page: Page,
  answers: { question: string; answer: string }[],
  ats: string,
  professionalContext?: Selection['professionalContext'],
  coverLetter?: string
): Promise<{ filled: string[]; unanswered: string[]; answerEvidence: NonNullable<Selection['answerEvidence']> }> {
  if (!answers.length && !professionalContext && !coverLetter) return { filled: [], unanswered: [], answerEvidence: [] };
  const map: Record<string, string> = {};
  for (const item of answers) {
    if (item.question.trim() && item.answer.trim()) map[item.question.trim()] = item.answer.trim();
  }
  const exact = ats === 'lever'
    ? await fillExplicitLeverAnswers(page.locator('body'), answers).catch(() => 0)
    : 0;
  const extras = await fillExtras(page, map, coverLetter).catch(() => undefined);
  const widgets = await fillWidgetsWithPlaywright(page, map).catch(() => undefined);
  const contextual: { question: string; answer: string; source: string; confidence: 'high' | 'medium' }[] = [];
  if (professionalContext) {
    for (const frame of applicationFrames(page)) {
      const result = await fillContextualProfessionalAnswers(frame.locator('body'), professionalContext).catch(() => []);
      contextual.push(...result);
    }
  }
  const answerEvidence: NonNullable<Selection['answerEvidence']> = contextual.map((item) => ({
    question: item.question, answer: item.answer, source: item.source as 'jobpilot-generated' | 'generated' | 'cv' | 'profile', confidence: item.confidence
  }));
  const filled = [
    ...(exact ? [`Lever exact matches: ${exact}`] : []),
    ...(extras?.filled ?? []).map((item) => `${item.label} → ${item.value}`),
    ...(widgets?.filled ?? []).map((item) => `${item.label} → ${item.value}`),
    ...contextual.map((item) => `${item.question} → contextual answer (${item.source})`)
  ];
  const unanswered = (extras?.unanswered ?? [])
    .map((item) => item.label)
    .filter((label, index, all) => !!label && all.indexOf(label) === index);
  if (filled.length) console.log('JobPilot approved answer count:', filled.length);
  return { filled, unanswered, answerEvidence };
}

/**
 * Greenhouse's branded career pages (including Veriff) render the real application
 * in a cross-origin job-boards.greenhouse.io iframe. Page.locator('body') only sees
 * the wrapper page, so choose the child frame that actually contains the form.
 * Playwright can operate in that frame without violating browser same-origin rules.
 */
async function applicationFormFrame(page: Page, ats: string): Promise<Frame | undefined> {
  if (ats !== 'greenhouse') return undefined;
  const frames = applicationFrames(page).filter((frame) => frame !== page.mainFrame() && !frame.isDetached());
  for (const frame of frames) {
    if (/^(www\.)?veriff\.com$/.test(new URL(page.url()).hostname)) {
      const embed = new URL(frame.url());
      if (embed.origin !== 'https://job-boards.greenhouse.io' || embed.pathname !== '/embed/job_app' ||
          embed.searchParams.get('for') !== 'veriff' ||
          embed.searchParams.get('token') !== new URL(page.url()).pathname.split('/').filter(Boolean).pop()) continue;
    }
    const body = frame.locator('body');
    const [fields, forms] = await Promise.all([
      body.locator('input:not([type=hidden]), textarea, select').count().catch(() => 0),
      body.locator('form').count().catch(() => 0)
    ]);
    if (fields >= 2 || forms > 0) return frame;
  }
  return undefined;
}

/**
 * Limits for the app-driven desk bridge. Single-job Apply remains owner-submitted;
 * the immutable-batch path requires a verified owner/digest authorization object.
 */
export function bridgeSubmitLimits(): { preparation: number; confirmation: number } {
  return { preparation: 600_000, confirmation: 30_000 };
}

export async function submitSelected(
  page: Page,
  s: Selection,
  directory: string,
  stillSelected: () => Promise<boolean>,
  limits: { preparation: number; confirmation: number; humanWait?: number; challengeWait?: number } = {
    preparation: 600_000,
    confirmation: 30_000
  },
  getFile?: () => Promise<string | undefined>,
  batchAuthorization?: BatchSubmissionAuthorization,
  verifyBatchBeforeSubmit?: () => Promise<boolean>,
  checkBatchBeforeDisclosure?: () => Promise<boolean>
): Promise<Receipt> {
  // Single-job mode remains supervised. Only the verified immutable-batch path may
  // authorize the final click, and it passes a cryptographic owner/digest binding.
  if (batchAuthorization) {
    const verifiedBatch = await verifyStoredApplicationBatch(batchAuthorization.batch, batchAuthorization.ownerId);
    const approvedItem = verifiedBatch.ok ? verifiedBatch.eligibleItems.find(item => item.jobId === s.jobId) : undefined;
    const manifestAnswers = approvedItem?.answers.map(answer => [answer.question, answer.answer, answer.source, answer.confidence]) ?? [];
    const selectedAnswers = (s.formAnswers ?? []).map(answer => [answer.question, answer.answer, answer.source, answer.confidence]);
    const approvedCvSha256 = approvedItem?.tailoredCvSha256 ?? approvedItem?.cvSha256;
    if (!verifiedBatch.ok || verifiedBatch.digest !== batchAuthorization.manifestSha256 ||
        batchAuthorization.batch.id !== batchAuthorization.batchId || !approvedItem ||
        approvedItem.employerUrl !== s.url || approvedItem.title !== s.title || approvedItem.employer !== s.company ||
        !approvedCvSha256 || approvedCvSha256 !== s.fileSha256 ||
        JSON.stringify(manifestAnswers) !== JSON.stringify(selectedAnswers)) {
      return receiptFor(s, 'blocked', 'Independent Runner verification of the owner-approved batch, destination, CV or answers failed. Nothing sent.');
    }
  }
  // Check the actual bytes before any identity input can trigger an autosave.
  // Cache only the verified payload for this call, never a later/newer file.
  if (batchAuthorization) {
    const item = batchAuthorization.batch.manifest.items.find(item => item.jobId === s.jobId);
    const data = await getFile?.().catch(() => undefined);
    const bytes = data ? Buffer.from(data, 'base64') : undefined;
    if (!item || !data || !bytes || bytes.length > 10 * 1024 * 1024 || bytes.subarray(0,5).toString() !== '%PDF-' ||
        pdfHashProblem(s, bytes) || !s.coverLetter?.trim() ||
        createHash('sha256').update(s.coverLetter.trim()).digest('hex') !== item.coverLetterSha256 ||
        !checkBatchBeforeDisclosure || !await checkBatchBeforeDisclosure().catch(() => false))
      return receiptFor(s, 'blocked', 'The approved documents or owner authorization changed. Review and approve the batch again before sharing data.');
    getFile = async () => data;
    // Do not generate any new answer after approval.
    s = { ...s, professionalContext: undefined };
  }
  const challengeWait = limits.challengeWait ?? 30_000;
  const source = posting(s.url);
  const blocked = (msg: string) => receiptFor(s, 'blocked', msg);
  if (
    !source ||
    !uuid.test(s.id) ||
    !s.jobId ||
    !s.draftId ||
    !s.title.trim() ||
    !s.company.trim() ||
    !s.name.trim() ||
    /^your name$/i.test(s.name) ||
    !s.file ||
    !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.email) ||
    /@example\.com$/i.test(s.email) ||
    /\brise\b|risedatalabs/i.test(s.company + ' ' + s.url)
  )
    return blocked('Unsupported target or incomplete identity. Nothing sent.');
  const wwr = source.site === 'wwr';
  const destination = wwr ? await resolveWwr(page, s, stillSelected, message => {
    console.log(message);
    saveReceipt(directory, receiptFor(s, 'ready', message));
  }, limits.preparation).catch(() => undefined) : s;
  if (!destination) return blocked('Could not verify a unique WWR employer link. Nothing sent.');
  const target = posting(destination.url);
  if (!target || ['wwr','himalayas','uxjobs'].includes(target.site)) return blocked('Unsupported employer. Nothing sent.');
  const linkedIn = target.site === 'linkedin';
  const lock = join(directory, createHash('sha256').update(target.key).digest('hex') + '.attempt');
  const uncertain = receiptFor(
    s,
    'uncertain',
    'No reliable receipt. Check the employer site. Automatic retry is disabled.'
  );
  if (existsSync(lock))
    return receiptFor(
      s,
      'uncertain',
      'A previous attempt is recorded for this posting. Verify the employer record before taking further action.'
    );
  try {
    const opening = await page.goto(destination.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    // HTTP status first: closed postings, refusals and auth walls never advance.
    const statusProblem = statusGuard(opening?.status());
    if (statusProblem) return blocked(statusProblem);
    // A closed/removed posting can also return 200 with a "not found" body (e.g. Lever).
    // It must be an explicit blocker, not a stall that burns the preparation deadline.
    const closedText = norm(await page.innerText('body').catch(() => ''));
    if (CLOSED_TEXT.test(closedText))
      return blocked('The employer posting is closed or no longer accepting applications. Nothing sent.');
    // Page-based ATS evidence: a branded/custom careers URL can render a different embedded ATS.
    // If the rendered page clearly embeds another supported vendor, stop rather than filling the
    // wrong system; absence of embedded signals is fine and never blocks.
    const renderedAts = detectATSFromPage({ url: page.url(), html: await page.content().catch(() => '') });
    if (renderedAts !== 'generic' && renderedAts !== target.site && target.site !== 'linkedin')
      return blocked(
        `The page loads a different applicant system (${atsLabel(renderedAts)}) than the verified destination. Nothing sent.`
      );
    const deadline = Date.now() + limits.preparation;
    const advanced = new Set<string>();
    let opened = false;
    const filledSteps = new Set<string>();
    let attemptedUpload = false;
    // The resume actually attached to the form, when a differently named saved LinkedIn resume was
    // picked instead of the CV's own name.
    let attached: string | undefined;
    let resumeStep = '';
    let resumeStepSince = 0;
    const unansweredQuestions = new Set<string>();
    const answerEvidence: NonNullable<Selection['answerEvidence']> = [...(s.answerEvidence ?? [])];
    let challengeSince: number | undefined;
    const sameJob = () => posting(page.url())?.key === target.key;
    while (!page.isClosed() && Date.now() < deadline) {
      await page.waitForTimeout(500);
      if (!(await stillSelected()) || !sameJob())
        return blocked('The approved posting selection changed. Nothing sent.');
      if (await atInterview(page))
        return blocked('Voice/AI interview gate detected. Automation paused; review and complete any interview manually. Nothing sent.');
      const body = page.locator('body');
      const text = norm(await body.innerText());
      // A bot-check interstitial can replace the posting entirely, so it is checked before
      // the title/company evidence, with a bounded human window then an explicit report.
      if (CHALLENGE_TEXT.test(text)) {
        challengeSince ??= Date.now();
        if (Date.now() - challengeSince > challengeWait)
          return blocked('The employer page is showing a bot-check/security interstitial. Complete it in the browser window, then retry. Nothing sent.');
        continue;
      }
      if (wwr && !(await employerMatches(page, destination.title, s.company))) continue;
      if (!text.includes(norm(destination.title)) || !text.includes(norm(s.company))) continue;
      if (linkedIn && !norm(await page.title()).includes(norm(s.title))) continue;
      if (/previously applied|already sent an application|already applied|you applied (?:on|for)|application already sent/i.test(text))
        return blocked('Previous application detected. Nothing sent.');
      if (CLOSED_TEXT.test(text))
        return blocked('The employer posting is closed or no longer accepting applications. Nothing sent.');
      if (await confirmation(page, s.company)) return blocked('Existing confirmation detected. Nothing sent.');
      if (batchAuthorization && await batchPageBlocked(page, s.title))
        return blocked('Review new declarations, prior applications or location requirements before sharing any details.');
      if (batchAuthorization && (!await checkBatchBeforeDisclosure?.().catch(() => false) || !sameJob()))
        return blocked('The job, documents or permission changed. Review the current posting and approve a fresh batch.');
      const dialog = page.getByRole('dialog').filter({ visible: true });
      const formFrame = linkedIn || wwr ? undefined : await applicationFormFrame(page, target.site);
      if (/^(www\.)?veriff\.com$/.test(new URL(page.url()).hostname) && !formFrame) continue;
      const scope = linkedIn ? dialog : formFrame?.locator('body') ?? body;
      if ((!linkedIn || await dialog.count() === 1) && !(await destinationMatches(scope, target.key, !!batchAuthorization)))
        return blocked('The form destination is not the verified employer posting. Check the link before sharing any details.');
      if (linkedIn && (await dialog.count()) !== 1) {
        if (opened) return blocked('The application was closed. Nothing sent.');
        const open = page.getByRole('button', {
          name: /^(easy apply( to this job)?|continue application|resume application)$/i
        });
        if ((await open.count()) === 1 && (await open.isVisible())) {
          await open.click({ timeout: 3000 });
          opened = true;
          await dialog.first().waitFor({ timeout: 10000 });
        }
        continue;
      }
      const formText = norm(await scope.innerText());
      if (linkedIn && !formText.includes('apply to ' + norm(s.company))) continue;
      if (
        (await scope.locator('iframe[title*="challenge" i]:visible, [data-sitekey]:visible').count()) &&
        !(await scope
          .locator('textarea[name="g-recaptcha-response"],input[name="cf-turnstile-response"]')
          .evaluateAll((els: Element[]) => els.some((el: Element) => !!(el as HTMLInputElement).value)))
      ) {
        // A bot check is on screen: give the human a bounded window to solve it, then
        // report it explicitly instead of silently burning the preparation deadline.
        challengeSince ??= Date.now();
        if (Date.now() - challengeSince > challengeWait)
          return blocked('Bot check (CAPTCHA/Turnstile) is waiting for human verification. Solve it in the browser window, then retry. Nothing sent.');
        continue;
      }
      if (/just a moment|checking your browser|verify you are human|unusual traffic/i.test(formText)) {
        challengeSince ??= Date.now();
        if (Date.now() - challengeSince > challengeWait)
          return blocked('The employer page is showing a bot-check/security interstitial. Complete it in the browser window, then retry. Nothing sent.');
        continue;
      }
      challengeSince = undefined;
      if (linkedIn && formText.includes('contact info')) {
        const email = scope.getByRole('combobox', { name: /email address/i });
        if (
          (await email.count()) === 1 &&
          (await email.getByRole('option', { name: s.email, exact: true }).count()) === 1 &&
          !(await email.getByRole('option', { name: s.email, exact: true, selected: true }).count())
        )
          await email.selectOption({ label: s.email });
      }
      if (
        (await scope.locator('input[type=password]:visible').count()) ||
        /start (?:your )?(?:voice |video )?interview/i.test(formText)
      )
        return blocked('Login or interview required. Nothing sent.');
      const formStepFields = await scope
        .locator('input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]):not([type=submit]),textarea,select')
        .evaluateAll((els) => JSON.stringify(els.map((el) => [
          el.tagName,
          (el as HTMLInputElement).type || '',
          (el as HTMLInputElement).name || '',
          el.id || '',
          el.getAttribute('aria-label') || '',
          el.getAttribute('placeholder') || ''
        ])));
      const currentStepKey = `${await stepKey(page)}|${formText.slice(0, 240)}|${formStepFields}`;
      if (target.site === 'ashby' && !filledSteps.has(currentStepKey)) {
        // Ashby may render the application in a same-origin or cross-origin iframe.
        // Select the unique visible form scope instead of scanning an empty wrapper page.
        const ashbyScopes: (Page | Frame)[] = [page, ...applicationFrames(page).filter((frame) => frame !== page.mainFrame() && !frame.isDetached())];
        const scopedCounts = await Promise.all(ashbyScopes.map(async (candidate) =>
          candidate.locator('input:visible:not([type=hidden]):not([type=submit]),textarea:visible,[role=combobox]:visible,[role=textbox]:visible,[contenteditable=true]:visible,select:visible')
            .count().catch(() => 0)
        ));
        const highest = Math.max(0, ...scopedCounts);
        const winners = ashbyScopes.filter((_, index) => scopedCounts[index] === highest && highest > 0);
        if (winners.length !== 1) {
          if (highest > 0) return blocked('Multiple Ashby form frames are visible; no fields were changed. Nothing sent.');
          return blocked('Ashby application form controls were not detected. Nothing sent.');
        }
        const ashbyScope = winners[0];
        if (!await destinationMatches(ashbyScope.locator('body'), target.key, !!batchAuthorization)) return blocked('Check the Ashby form destination before sharing details.');
        const fields = fieldsFromProfile(s);
        const data = getFile ? await getFile().catch(() => undefined) : undefined;
        if (!data && s.fileSha256) return blocked('The approved tailored CV could not be loaded from JobPilot. Nothing sent.');
        const buffer = data ? Buffer.from(data, 'base64') : undefined;
        if (buffer) {
          const hashProblem = pdfHashProblem(s, buffer);
          if (hashProblem) return blocked(hashProblem);
        }
        const pdf = buffer ? { fileName: s.file, buffer, approved: Boolean(s.fileSha256) } : undefined;
        if (pdf && (pdf.buffer.subarray(0,5).toString() !== '%PDF-' || pdf.buffer.length > 10 * 1024 * 1024)) {
          return blocked('The selected CV is not a valid PDF or exceeds the 10 MB limit. Nothing sent.');
        }
        const report = await fillAshbyForm(ashbyScope, fields, s.formAnswers ?? [], pdf, s.professionalContext);
        for (const item of report.unanswered) unansweredQuestions.add(item);
        answerEvidence.push(...report.answerEvidence.map((item) => ({
          question: item.question,
          answer: item.answer,
          source: item.source as 'jobpilot-generated' | 'generated' | 'cv' | 'profile',
          confidence: item.confidence
        })));
        s.answerEvidence = answerEvidence;
        filledSteps.add(currentStepKey);
        console.log('JobPilot Ashby fill counts:', report.filled.length, report.unanswered.length);
        continue;
      }
      if (
        !filledSteps.has(currentStepKey) &&
        (await scope.locator('input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]):not([type=submit]):visible,textarea:visible').count()) > 0 &&
        (!linkedIn || formText.includes('contact info') || formText.includes('upload resume') || formText.includes('review your application'))
      ) {
        const fields = fieldsFromProfile(s);
        if (formFrame && /^(www\.)?veriff\.com$/.test(new URL(page.url()).hostname)) {
          if (await formFrame.getByRole('combobox', { name: 'Country', exact: true }).count()) fields.phone = '';
          if (await formFrame.getByRole('combobox', { name: 'Location (City)', exact: true }).count()) fields.location = '';
        }
        if (linkedIn && fields.phone.startsWith('+39') && formText.includes('italy (+39)'))
          fields.phone = fields.phone.slice(3).trim();
        // Execute in the selected form's own frame. For Greenhouse on Veriff this
        // is the cross-origin Greenhouse iframe, not the empty Veriff wrapper document.
        const fillScript = buildFillScript({ ats: target.site, fields, showBanner: false });
        if (formFrame) await formFrame.evaluate(fillScript);
        else await page.evaluate(fillScript);
        const autofillReport = formFrame
          ? await formFrame.evaluate(() => (window as Window & { __jobpilotAutofillReport?: AutofillReport }).__jobpilotAutofillReport ?? null)
          : await page.evaluate(() => (window as Window & { __jobpilotAutofillReport?: AutofillReport }).__jobpilotAutofillReport ?? null);
        const reportProblem = autofillReportProblem(autofillReport, fields);
        console.log('JobPilot profile fields filled:', autofillReport?.filled?.length ?? 0);
        if (reportProblem) return blocked(`${reportProblem} Nothing sent.`);
        if (formFrame && /^(www\.)?veriff\.com$/.test(new URL(page.url()).hostname)) await fillVeriff(formFrame, s);
        filledSteps.add(currentStepKey);
        continue;
      }
      if (!attemptedUpload && getFile && (!linkedIn || formText.includes('upload resume'))) {
        const inputs = scope.locator('input[type=file]');
        // Greenhouse offers a separate cover letter. Never choose by input order.
        const file = target.site === 'greenhouse' && (await inputs.count()) > 1
          ? scope.locator('input[type=file][id="resume"]')
          : inputs;
        if (
          (await file.count()) === 1 &&
          (s.fileSha256 || !(await scope.getByRole('radio', { name: s.file, exact: true }).count())) &&
          (await file.evaluate((el: SVGElement | HTMLElement, hasApprovedHash: boolean) => {
            const input = el as HTMLInputElement;
            const label = [
              input.name,
              input.id,
              input.getAttribute('aria-label'),
              ...Array.from(input.labels || [], (l) => l.textContent)
            ].join(' ');
            // With an owner-approved hash we always re-attach the verified bytes,
            // even if the ATS already shows an attachment (same name, unknown bytes).
            return (!input.files?.length || hasApprovedHash) && /resume|résumé|\bcv\b/i.test(label) && !/cover|photo/i.test(label);
          }, Boolean(s.fileSha256)))
        ) {
          attemptedUpload = true;
          const data = await getFile().catch(() => undefined);
          if (!data && s.fileSha256)
            return blocked('The approved tailored CV could not be loaded from JobPilot. Nothing sent.');
          if (data && sameJob() && (await stillSelected())) {
            const buffer = Buffer.from(data, 'base64');
            const hashProblem = pdfHashProblem(s, buffer);
            if (hashProblem) return blocked(hashProblem);
            if (buffer.subarray(0, 5).toString() === '%PDF-' && buffer.length <= 10 * 1024 * 1024) {
              await file.setInputFiles({ name: s.file, mimeType: 'application/pdf', buffer });
              const attachedFile = await file.evaluate((el: HTMLInputElement) => {
                const selected = el.files?.[0];
                return selected ? { name: selected.name, size: selected.size } : null;
              });
              if (!attachedFile || attachedFile.name !== s.file || attachedFile.size !== buffer.length || attachedFile.size <= 0)
                return blocked('The CV upload control did not retain the selected PDF. Nothing sent.');
              attached = attachedFile.name;
              console.log('JobPilot CV attachment verified.');
              continue;
            }
          }
        }
      }
      if (target.site === 'lever' && s.formAnswers?.length) {
        const count = await fillExplicitLeverAnswers(scope, s.formAnswers);
        if (count) console.log(`JobPilot Lever: filled ${count} explicitly approved application answer(s).`);
      }
      if (!wwr && (s.formAnswers?.length || s.professionalContext || s.coverLetter)) {
        const answerPass = await fillPreparedAnswers(page, s.formAnswers ?? [], target.site, s.professionalContext, s.coverLetter);
        for (const label of answerPass.unanswered) unansweredQuestions.add(label);
        answerEvidence.push(...answerPass.answerEvidence);
        s.answerEvidence = answerEvidence;
      }
      const submit = scope.getByRole('button', { name: finalLabel }).filter({ visible: true });
      const count = await submit.count();
      if (count > 1) return blocked('Ambiguous submission controls. Nothing sent.');
      if (!count) {
        if (linkedIn && !/review your application/i.test(formText)) {
          const key = await stepKey(page);
          if (
            !advanced.has(key) &&
            !(await scope.locator(':invalid:visible,[aria-invalid=true]:visible').count())
          ) {
            if (formText.includes('upload resume')) {
              if (s.fileSha256 && !attemptedUpload)
                return blocked('The saved LinkedIn resume cannot be verified by filename. Upload the reviewed PDF before continuing.');
              const cv = scope.getByRole('radio', { name: s.file, exact: true });
              if ((await cv.count()) === 1) {
                if (!(await cv.isChecked())) {
                  await cv.check({ timeout: 3000 });
                  continue;
                }
              } else {
                // Nothing is saved under the CV's exact name. That used to spin here until the
                // preparation deadline, so the posting was left un-applied and the receipt blamed
                // the form. Pick a safe substitute from the resumes already saved on LinkedIn, or
                // stop and say what has to change.
                const choice = chooseSavedResume(s.file, await savedResumes(scope));
                if (choice.kind === 'blocked') {
                  // A dialog that has not rendered its saved resumes yet is not a failure. Give the
                  // list a moment to settle before reporting the owner-facing outcome.
                  const now = Date.now();
                  if (key !== resumeStep) {
                    resumeStep = key;
                    resumeStepSince = now;
                  } else if (now - resumeStepSince >= 3000) return blocked(choice.message);
                  continue;
                }
                if (choice.kind === 'substitute') {
                  if (batchAuthorization) return blocked('Saved resume is not the approved document. Verify it and approve a new batch.');
                  const radio = scope.getByRole('radio').nth(choice.resume.index);
                  attached = choice.resume.name;
                  if (!(await radio.isChecked())) {
                    console.log('Picked ' + JSON.stringify(choice.resume.name) + ' — ' + choice.why + '.');
                    await radio.check({ timeout: 3000 });
                    continue;
                  }
                }
              }
            }
            if ((await clickNext(page, 'generic')) === 'next') {
              advanced.add(key);
              await waitForTransition(page, key);
            }
          }
        } else if (!wwr) {
          // Direct ATS forms may use several pages on the same URL.
          // Navigate only through one unambiguous Next/Continue/Review button.
          const key = currentStepKey;
          if (
            !advanced.has(key) &&
            !(await scope.locator(':invalid:visible,[aria-invalid=true]:visible').count())
          ) {
            const next = scope.getByRole('button', {
              name: /^(?:next(?: step)?|continue|save and continue|review)\s*[→›»]?$/i
            }).filter({ visible: true });

            const count = await next.count();
            if (count > 1)
              return blocked('Ambiguous form navigation controls. Nothing sent.');

            if (count === 1 && await next.isEnabled()) {
              const handle = await next.elementHandle({ timeout: 1500 });
              if (!handle)
                return blocked('Navigation control disappeared. Nothing sent.');

              const safe = await handle.evaluate((el) => {
                if (!(el instanceof HTMLButtonElement)) return false;
                const label = (el.innerText || el.getAttribute('aria-label') || '').trim();
                if (!/^(next(?: step)?|continue|save and continue|review)\s*[→›»]?$/i.test(label)) return false;
                if (el.hasAttribute('formaction') || (el.form && el.type !== 'button')) return false;
                return true;
              });

              if (!safe) {
                await handle.dispose();
                return blocked('Navigation control could not be verified. Nothing sent.');
              }

              advanced.add(key);
              const progressed = await clickNonSubmit(handle, 3000).finally(() => handle.dispose());
              if (!progressed) return blocked('Navigation changed. Nothing sent.');
              await page.waitForTimeout(350);
              continue;
            }
          }
        }
        continue;
      }
      if (
        !(await submit.isEnabled()) ||
        (await scope.locator(':invalid:visible,[aria-invalid=true]:visible').count()) ||
        !(await identityMatches(scope, s, linkedIn, attached))
      )
        continue;
      const button = await submit.elementHandle({ timeout: 1500 });
      if (
        !button ||
        !(await button.evaluate((el: SVGElement | HTMLElement) => {
          if (!(el instanceof HTMLButtonElement)) return false;
          const action = el.getAttribute('formaction') || el.form?.getAttribute('action');
          return !action || new URL(action, location.href).origin === location.origin;
        })) ||
        !finalLabel.test((await button.innerText()).trim())
      )
        continue;
      if (batchAuthorization && !await approvedAttachment(button, s))
        return blocked('Could not verify the exact approved PDF on this form. Review the attachment before submitting.');
      await button.click({ trial: true, timeout: 3000 });
      if (
        !(await stillSelected()) ||
        !sameJob() ||
        (await atInterview(page)) ||
        (await confirmation(page, s.company)) ||
        !(await destinationMatches(scope, target.key, !!batchAuthorization)) ||
        !(await identityMatches(scope, s, linkedIn, attached)) ||
        (await submit.count()) !== 1 ||
        !(await button.isEnabled()) ||
        !finalLabel.test((await button.innerText()).trim())
      )
        return blocked('Selection or page changed. Nothing sent.');
      const notes = [
        attached ? `Attached the saved LinkedIn resume "${attached}"; none is saved there as "${s.file}".` : '',
        unansweredQuestions.size
          ? `Questions left for your review: ${[...unansweredQuestions].slice(0, 5).map((label) => `"${label}"`).join(', ')}${unansweredQuestions.size > 5 ? ` and ${unansweredQuestions.size - 5} more` : ''}.`
          : ''
      ].filter(Boolean).join(' ');
      return await handOver(
        page, button, s, directory, lock, submit, uncertain,
        limits.humanWait ?? 1_800_000, notes || undefined, batchAuthorization, stillSelected, verifyBatchBeforeSubmit
      );
    }
    return blocked(
      'Timed out waiting for the selected posting, matching identity, CV or required answers. Nothing sent.'
    );
  } catch {
    return existsSync(lock)
      ? uncertain
      : blocked('Runner stopped before sending. Check the form and connection.');
  }
}

/**
 * One click binding per page. A page can host several hand-overs (one per prepared posting), and
 * `exposeFunction` refuses a second registration with the same name; without this the later runs
 * would silently have no sink. The entry routes clicks to the current hand-over.
 */
const clickSinks = new WeakMap<Page, { current: () => void }>();
async function clickSink(page: Page): Promise<{ current: () => void }> {
  const existing = clickSinks.get(page);
  if (existing) return existing;
  const entry = { current: () => {} };
  clickSinks.set(page, entry);
  await page.exposeFunction('jobpilotSubmitClick', () => entry.current()).catch(() => {});
  return entry;
}

/**
 * Final hand-over. Single-job mode highlights the final button for the owner. Immutable-batch mode
 * clicks only after the owner/digest authorization and live selection have been independently reverified.
 * The attempt lock is written only once something suggests the owner did click, so a form that is simply
 * closed leaves no lock and can be prepared again.
 *
 * Only a click on the exact handed-over button counts as evidence (an unrelated "Confirm email" or
 * "Apply filter" click must never lock the posting), and once such a click is seen the outcome can
 * never be "nothing was sent": a timeout or a vanished button reserves the attempt and reports
 * uncertain instead, so the posting cannot be sent a second time.
 */
async function handOver(
  page: Page,
  button: import('playwright').ElementHandle,
  s: Selection,
  directory: string,
  lock: string,
  submit: Locator,
  uncertain: Receipt,
  humanWait: number,
  note?: string,
  batchAuthorization?: BatchSubmissionAuthorization,
  stillSelected: () => Promise<boolean> = async () => true,
  verifyBatchBeforeSubmit: () => Promise<boolean> = async () => false
): Promise<Receipt> {
  const verifiedPosting = posting(page.url())?.key;
  // Another process may have reserved this posting while this one was preparing it.
  if (existsSync(lock))
    return receiptFor(
      s,
      'uncertain',
      'A previous attempt is recorded for this posting. Verify the employer record before taking further action.'
    );
  await button
    .evaluate((el) => {
      const node = el as HTMLElement;
      node.style.outline = '4px solid #16a34a';
      node.style.outlineOffset = '3px';
      node.scrollIntoView({ block: 'center' });
    })
    .catch(() => {});
  await page.bringToFront().catch(() => {});
  // Two independent pieces of evidence, because a tab can close right after the click:
  // - the handed-over button is marked, so only ITS click counts (never "Confirm email" etc.);
  // - any non-GET request or document navigation after hand-over also means a send may have
  //   happened, and that event is delivered before the page can close.
  const FINAL_MARK = 'data-jobpilot-final-submit';
  await button.evaluate((el, mark) => (el as HTMLElement).setAttribute(mark, '1'), FINAL_MARK).catch(() => {});
  let ownerSubmitClick = false;
  const sink = await clickSink(page);
  sink.current = () => {
    ownerSubmitClick = true;
  };
  let possibleSend = false;
  const noteRequest = (request: import('playwright').Request) => {
    if (request.method() !== 'GET' || request.isNavigationRequest()) possibleSend = true;
  };
  page.on('request', noteRequest);
  const watchSubmitClick = (finalSource: string) => {
    const final = new RegExp(finalSource, 'i');
    const textOf = (el: Element) =>
      (((el as HTMLElement).innerText || (el as HTMLInputElement).value || el.getAttribute('aria-label') || '') + '').trim();
    // The marked button, or the one unambiguous control with the exact final label. An unrelated
    // "Confirm email" or "Apply filter" is neither, so it can never lock the posting.
    const isFinal = (el: Element) => {
      if (el.closest('[data-jobpilot-final-submit]')) return true;
      if (!final.test(textOf(el))) return false;
      return [...document.querySelectorAll('button,[role=button],input[type=submit],input[type=button]')]
        .filter((candidate) => (candidate as HTMLElement).getClientRects().length > 0 && final.test(textOf(candidate)))
        .length === 1;
    };
    document.addEventListener(
      'click',
      (event) => {
        if (!event.isTrusted || !(event.target instanceof Element)) return;
        const el = event.target.closest('button,[role=button],input[type=submit],input[type=button]');
        if (!el || !isFinal(el)) return;
        const call = (window as Window & { jobpilotSubmitClick?: () => Promise<void> }).jobpilotSubmitClick;
        void call?.();
      },
      true
    );
  };
  const submitFrame = await button.ownerFrame().catch(() => null);
  if (submitFrame) await submitFrame.evaluate(watchSubmitClick, finalLabel.source).catch(() => {});
  else await page.evaluate(watchSubmitClick, finalLabel.source).catch(() => {});
  await page.addInitScript(watchSubmitClick, finalLabel.source).catch(() => {});
  /** Reserve before an authorized batch click, so a crash can never trigger a blind retry. */
  const reserve = (): 'created' | 'exists' | 'failed' => {
    try {
      writeFileSync(lock, JSON.stringify({
        selectionId: s.id, pid: process.pid, state: 'in-flight', createdAt: new Date().toISOString()
      }), { flag: 'wx', mode: 0o600 });
      return 'created';
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EEXIST' ? 'exists' : 'failed';
    }
  };
  let autoLockOwned = false;
  let lockOwned = false;
  const markLockFinished = (outcome: 'confirmed' | 'uncertain') => {
    if (!lockOwned) return;
    try {
      const marker = JSON.parse(readFileSync(lock, 'utf8')) as { selectionId?: string; pid?: number; state?: string; createdAt?: string };
      if (marker.selectionId !== s.id) return;
      writeFileSync(lock + '.tmp', JSON.stringify({ ...marker, state: 'finished', outcome, updatedAt: new Date().toISOString() }), { mode: 0o600 });
      renameSync(lock + '.tmp', lock);
    } catch { /* Preserve the original lock if its durable state cannot be updated. */ }
  };
  if (batchAuthorization) {
    const verifiedBatch = await verifyStoredApplicationBatch(batchAuthorization.batch, batchAuthorization.ownerId);
    const approvedItem = verifiedBatch.ok ? verifiedBatch.eligibleItems.find(item => item.jobId === s.jobId) : undefined;
    const manifestAnswers = approvedItem?.answers.map(answer => [answer.question, answer.answer, answer.source, answer.confidence]) ?? [];
    const selectedAnswers = (s.formAnswers ?? []).map(answer => [answer.question, answer.answer, answer.source, answer.confidence]);
    const approvedCvSha256 = approvedItem?.tailoredCvSha256 ?? approvedItem?.cvSha256;
    if (!verifiedBatch.ok || verifiedBatch.digest !== batchAuthorization.manifestSha256 ||
        batchAuthorization.batch.id !== batchAuthorization.batchId || !approvedItem ||
        approvedItem.employerUrl !== s.url || approvedItem.title !== s.title || approvedItem.employer !== s.company ||
        !approvedCvSha256 || approvedCvSha256 !== s.fileSha256 ||
        JSON.stringify(manifestAnswers) !== JSON.stringify(selectedAnswers) ||
        !await stillSelected() || !batchAuthorization.ownerId || !sha256Pattern.test(batchAuthorization.manifestSha256)) {
      return receiptFor(s, 'blocked', 'Batch authorization, destination, CV or answers changed. Nothing sent.');
    }
  }
  // The pending batch attempt is already durable. Publishing a progress
  // receipt here could race the owner's draft revalidation before reservation.
  if (!batchAuthorization) {
    saveReceipt(directory, receiptFor(s, 'ready',
      'Ready. Switch to the Edge window, review the filled form, then click Submit yourself.' +
      (note ? ' ' + note : '')));
  }
  const until = Date.now() + humanWait;
  let goneSince = 0;
  if (batchAuthorization) {
    const targetKey = posting(s.url)?.key;
    const liveKey = posting(page.url())?.key;
    const bodyText = norm(await page.locator('body').innerText().catch(() => ''));
    if (!targetKey || liveKey !== targetKey || !await stillSelected()) {
      const stopped = receiptFor(s, 'blocked', 'The approved posting or live owner workspace changed before final submission. Nothing sent; review the batch again.');
      saveReceipt(directory, stopped);
      return stopped;
    }
    if (CHALLENGE_TEXT.test(bodyText)) {
      const stopped = receiptFor(s, 'blocked', 'CAPTCHA or anti-bot security challenge detected. Complete it manually; JobPilot will not bypass it. Nothing sent.');
      saveReceipt(directory, stopped);
      return stopped;
    }
    if (await atInterview(page)) {
      const stopped = receiptFor(s, 'blocked', 'Voice/AI interview gate detected. Automation paused; review and complete any interview manually. Nothing sent.');
      saveReceipt(directory, stopped);
      return stopped;
    }
    if (await confirmation(page, s.company)) {
      const stopped = receiptFor(s, 'uncertain', 'The employer page already shows an application confirmation. Verify the employer record before retrying.');
      saveReceipt(directory, stopped);
      return stopped;
    }
    if (!(await submit.isVisible().catch(() => false)) ||
        !(await submit.isEnabled().catch(() => false)) || (await submit.count()) !== 1) {
      const stopped = receiptFor(s, 'blocked', 'The final Submit control is missing, disabled or ambiguous. Nothing sent.');
      saveReceipt(directory, stopped);
      return stopped;
    }
    const reserved = reserve();
    if (reserved !== 'created') {
      const held = receiptFor(s, 'uncertain', 'A previous attempt or reservation exists for this posting. Reconcile before retrying.');
      saveReceipt(directory, held);
      return held;
    }
    // Only the local lock holder can take the cross-device reservation.
    // The verifier includes document hashes, live approval and the Firestore transaction.
    // A denied transaction is safe to stop here. Never erase a remote reservation.
    const allowed = await verifyBatchBeforeSubmit().catch(() => false);
    if (!allowed) {
      try {
        const marker = JSON.parse(readFileSync(lock, 'utf8'));
        if (marker.selectionId === s.id && marker.pid === process.pid && marker.state === 'in-flight') unlinkSync(lock);
      } catch { /* An unreadable marker must remain for manual reconciliation. */ }
      const stopped = receiptFor(s, 'blocked', 'Could not verify or reserve the approved application. No final click was issued by this runner. Check other attempts before retrying.');
      saveReceipt(directory, stopped);
      return stopped;
    }
    autoLockOwned = true;
    lockOwned = true;
    // The workspace and page can change while the network check is in flight.
    if (!await stillSelected().catch(() => false) || posting(page.url())?.key !== targetKey ||
        await batchPageBlocked(page, s.title).catch(() => true) ||
        !await approvedAttachment(button, s) ||
        !await button.isEnabled().catch(() => false) || !await button.isVisible().catch(() => false) ||
        await submit.count().catch(() => 0) !== 1 || await atInterview(page).catch(() => true) ||
        CHALLENGE_TEXT.test(norm(await page.locator('body').innerText().catch(() => 'captcha')))) {
      const stopped = receiptFor(s, 'uncertain', 'The page or approval changed during reservation. Verify the employer record before any retry.');
      markLockFinished('uncertain');
      saveReceipt(directory, stopped);
      return stopped;
    }
    ownerSubmitClick = true;
    possibleSend = true;
    try {
      await button.click({ timeout: 5000 });
    } catch {
      const stopped = receiptFor(s, 'uncertain', 'The final submit action may have reached the employer, but confirmation was not observed. Reconcile before retrying.');
      markLockFinished('uncertain');
      saveReceipt(directory, stopped);
      return stopped;
    }
  }
  const reserveUncertain = (message?: string): Receipt => {
    if (!autoLockOwned) lockOwned = reserve() === 'created';
    const receipt = message ? receiptFor(s, 'uncertain', message) : uncertain;
    markLockFinished('uncertain');
    saveReceipt(directory, receipt);
    return receipt;
  };
  /** The employer confirmed it: confirmed only when this attempt owns a recorded lock. */
  const confirmedOutcome = (evidence: string): Receipt => {
    const reserved = autoLockOwned ? 'created' : reserve();
    if (reserved === 'created') {
      lockOwned = true;
      markLockFinished('confirmed');
      return receiptFor(s, 'confirmed', 'Confirmed · ' + evidence);
    }
    return receiptFor(
      s,
      'uncertain',
      `The employer page showed a confirmation (${evidence}) but ${
        reserved === 'exists' ? 'an attempt was already recorded' : 'the attempt could not be recorded'
      } for this posting. Verify the employer record before retrying.`
    );
  };
  // The tab can close inside a poll right after the owner clicked Submit. isClosed() alone cannot tell a
  // cancelled preparation from a sent one, so one final confirmation read is attempted; when there is
  // evidence of a send, the attempt is reserved and the outcome is uncertain instead of "nothing was
  // sent", so the posting can never be prepared and sent a second time.
  const closedOutcome = async (): Promise<Receipt> => {
    const evidence = await confirmation(page, s.company).catch(() => undefined);
    if (evidence && verifiedPosting && posting(page.url())?.key === verifiedPosting && (ownerSubmitClick || possibleSend))
        return confirmedOutcome(evidence);
    // The click flag travels over an async binding: give an in-flight call a moment to arrive.
    for (let wait = 0; wait < 6 && !ownerSubmitClick; wait += 1)
      await new Promise((done) => setTimeout(done, 125));
    if (ownerSubmitClick || possibleSend) return reserveUncertain();
    return receiptFor(s, 'blocked', 'The form was closed before you submitted. Nothing was sent.');
  };
  try {
    while (Date.now() < until) {
      if (page.isClosed()) return await closedOutcome();
      await page.waitForTimeout(500).catch(() => {});
      if (page.isClosed()) return await closedOutcome();
      const evidence = await confirmation(page, s.company).catch(() => undefined);
      if (evidence && verifiedPosting && posting(page.url())?.key === verifiedPosting && (ownerSubmitClick || possibleSend))
        return confirmedOutcome(evidence);
      const present = await submit.count().catch(() => 1);
      if (present) goneSince = 0;
      else if (!goneSince) goneSince = Date.now();
      else if (Date.now() - goneSince > 30_000)
        return ownerSubmitClick || possibleSend
          ? reserveUncertain()
          : receiptFor(s, 'blocked', 'The form changed before you submitted. Nothing was sent.');
    }
  } finally {
    page.off('request', noteRequest);
  }
  // A click or a request was seen, so the send may have happened even without a recognised confirmation.
  if (ownerSubmitClick || possibleSend) return reserveUncertain();
  return receiptFor(s, 'blocked', waitMessage(humanWait));
}

function saveReceipt(directory: string, receipt: Receipt) {
  const path = join(directory, receipt.id + '.json');
  writeFileSync(path + '.tmp', JSON.stringify(receipt), { mode: 0o600 });
  renameSync(path + '.tmp', path);
}

// Only the dedicated JobPilot tab gets the binding. The ATS tabs never get it.
export async function connectDesk(desk: Page, directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  let active: string | undefined;
  const valid = (frame: import('playwright').Frame) => frame === desk.mainFrame() && frame.url().startsWith(home);
  const bindingTimeout = 10_000;
  await withTimeout(
    desk.exposeBinding('jobPilotReceipt', ({ frame }, id: string) => {
      if (!valid(frame) || !uuid.test(id)) return null;
      try {
        const receipt = JSON.parse(readFileSync(join(directory, id + '.json'), 'utf8'));
        // While a send is running only progress may be read; an outcome is returned by the send itself.
        return active === id && receipt.result !== 'ready' ? null : receipt;
      } catch {
        return null;
      }
    }),
    bindingTimeout,
    'Connecting the JobPilot desk receipt bridge timed out after 10s. Nothing sent; reload the JobPilot tab and run the runner again.'
  );
  await withTimeout(
    desk.exposeBinding('__sendOne', async ({ frame }, s: Selection) => {
    if (
      !valid(frame) ||
      !uuid.test(s.id) ||
      !s.jobId ||
      !frame.url().startsWith(home + 'apply/') ||
      decodeURIComponent(new URL(frame.url()).pathname.slice('/jobpilot/apply/'.length)) !== s.jobId
    )
      throw Error('Wrong posting');
    if (active) return receiptFor(s, 'blocked', 'Runner is busy. Nothing sent.');
    active = s.id;
    let page: Page | undefined;
    try {
      saveReceipt(
        directory,
        receiptFor(
          s,
          'blocked',
          'Runner closed before sending. Select again only after checking the employer site.'
        )
      );
      // Wait for React to commit this exact attempt before Edge backgrounds the desk.
      const match = desk.locator('[data-pending-send="' + s.id + '"]');
      const selected = async () => {
        // Workspace hydration can temporarily unmount the entire application section.
        if (!valid(frame)) return false;
        if (!(await desk.locator('[data-pending-send]').count()))
          await match.waitFor({ state: 'attached', timeout: 12000 }).catch(() => {});
        return valid(frame) && (await match.count()) === 1;
      };
      if (!(await selected())) {
        const stopped = receiptFor(s, 'blocked', 'Selection unavailable. Nothing sent.');
        saveReceipt(directory, stopped);
        return stopped;
      }
      page = await desk.context().newPage();
      const receipt = await submitSelected(page, s, directory, selected, bridgeSubmitLimits(), () =>
        desk.evaluate((id) => window.jobPilotFile?.(id), s.id)
      );
      saveReceipt(directory, receipt);
      if (receipt.result === 'confirmed') await page.close().catch(() => {});
      return receipt;
    } finally {
      active = undefined;
    }
    }),
    bindingTimeout,
    'Connecting the JobPilot send bridge timed out after 10s. Nothing sent; reload the JobPilot tab and run the runner again.'
  );
  await withTimeout(
    desk.addInitScript(() => {
    if (window !== window.top || !location.href.startsWith('https://gmphub.github.io/jobpilot/')) return;
    const w = window as Window & { __sendOne?: (s: Selection) => Promise<Receipt> };
    const send = w.__sendOne;
    if (!send) return;
    delete w.__sendOne;
    let allowed: string | undefined;
    window.addEventListener(
      'click',
      (event) => {
        allowed =
          event.isTrusted && event.target instanceof Element
            ? event.target.closest<HTMLElement>('button[data-jobpilot-send]')?.dataset.jobpilotSend
            : undefined;
        setTimeout(() => {
          allowed = undefined;
        }, 0);
      },
      true
    );
    window.jobPilotSend = async (s) => {
      if (!allowed || s.draftId !== allowed) throw Error('Explicit selection required');
      allowed = undefined;
      return send(s);
    };
    }),
    bindingTimeout,
    'Installing the JobPilot desk guard timed out after 10s. Nothing sent; reload the JobPilot tab and run the runner again.'
  );
}

/**
 * The bridge lines are identical whichever window is used. `mine` is false when the window belongs to
 * the owner, so the sign-in prompt never tells them to sign in somewhere they are not.
 */
async function announce(desk: Page, mine: boolean) {
  console.log('Desktop bridge:', await desk.evaluate(() => typeof window.jobPilotSend === 'function'));
  await desk.bringToFront();
  const login = desk.getByText('Continue with Google', { exact: true });
  const connected = desk.getByText('Submission runner connected', { exact: true });
  await login.or(connected).first().waitFor({ timeout: 15000 }).catch(() => {});
  if (await connected.isVisible()) console.log('Submission runner connected');
  if (await login.isVisible()) console.log(mine ? 'Sign in to JobPilot in the runner window.' : 'Sign in to JobPilot in this window.');
}

/**
 * Attach to the window the owner signed into, and fall back to launching the runner's own Edge
 * window when no browser is listening on the debugging port. The attached browser is never closed
 * here: the process simply ends, which leaves the owner's window exactly as it was.
 */

let batchPollBusy = false;
let batchPollTimer: NodeJS.Timeout | undefined;

/** Poll the authenticated owner workspace; only immutable, digest-verified batches are visible. */
async function runApprovedBatches(desk: Page, directory: string) {
  if (batchPollBusy) return;
  batchPollBusy = true;
  try {
    const batches = await desk.evaluate(async () => window.jobPilotBatchSnapshot?.() ?? []);
    for (const batch of batches) {
      const ownerId = batch.manifest.ownerId;
      try {
        const result = await runApprovedBatch(batch, {
          ownerId,
          execute: async (item, authorization) => {
            const retry = authorization.batch.execution[item.jobId];
            if (retry?.status === 'queued' && retry.retryAuthorizedBy === authorization.ownerId &&
                retry.retryAuthorizedAt && Number.isFinite(Date.parse(retry.retryAuthorizedAt))) {
              const key = posting(item.employerUrl)?.key;
              const lock = key ? join(directory, createHash('sha256').update(key).digest('hex') + '.attempt') : '';
              if (lock && existsSync(lock)) {
                let marker: { selectionId?: string; pid?: number; state?: string };
                try { marker = JSON.parse(readFileSync(lock, 'utf8')); }
                catch { throw new Error('The previous attempt lock is legacy or unreadable. It was kept; close the Runner and inspect the lock before retrying.'); }
                if (!retry.receiptId || marker.selectionId !== retry.receiptId) {
                  throw new Error('The owner retry authorization does not match the previous attempt lock. No lock was removed.');
                }
                let releasable = marker.state === 'finished';
                if (!releasable && Number.isInteger(marker.pid)) {
                  try {
                    process.kill(marker.pid as number, 0);
                    throw new Error('The previous Runner process still owns this attempt lock. Retry is paused until it exits.');
                  } catch (error) {
                    if ((error as NodeJS.ErrnoException).code === 'ESRCH') releasable = true;
                    else throw error;
                  }
                }
                if (!releasable) throw new Error('The previous attempt lock is still active or cannot be verified. No retry was made.');
                unlinkSync(lock);
              }
            }
            let prepared: import('../src/lib/batchRunnerBridge').PreparedBatchSelection;
            try {
              prepared = await desk.evaluate(async ({ batchId, jobId }) => {
                if (!window.jobPilotPrepareBatchItem) throw new Error('The authenticated batch preparation bridge is unavailable.');
                return window.jobPilotPrepareBatchItem(batchId, jobId);
              }, { batchId: batch.id, jobId: item.jobId });
            } catch (error) {
              const receipt: Receipt = {
                id: createHash('sha256').update(authorization.batchId + '\\u0000' + item.jobId).digest('hex'),
                jobId: item.jobId, draftId: '', url: item.employerUrl,
                at: new Date().toISOString(), result: 'blocked',
                message: error instanceof Error ? error.message : 'The approved item could not be prepared safely.'
              };
              saveReceipt(directory, receipt);
              return receipt;
            }
            const page = await desk.context().newPage();
            const receipt = await submitSelected(
              page, prepared.selection, directory, async () => desk.evaluate(async ({ batchId, jobId, digest }) => {
                return window.jobPilotBatchLive?.(batchId, jobId, digest) ?? false;
              }, { batchId: batch.id, jobId: item.jobId, digest: authorization.manifestSha256 }),
              { ...bridgeSubmitLimits(), humanWait: 30_000 },
              async () => prepared.fileBase64,
              authorization,
              async () => desk.evaluate(({ batchId, jobId, digest, selectionId }) =>
                window.jobPilotVerifyBatchItem?.(batchId, jobId, digest, selectionId) ?? false,
                { batchId: batch.id, jobId: item.jobId, digest: authorization.manifestSha256, selectionId: prepared.selection.id }),
              async () => desk.evaluate(({ batchId, jobId, digest, selectionId }) =>
                window.jobPilotCheckBatchItem?.(batchId, jobId, digest, selectionId) ?? false,
                { batchId: batch.id, jobId: item.jobId, digest: authorization.manifestSha256, selectionId: prepared.selection.id })
            );
            if (!receiptMatchesItem(item, receipt, prepared.selection.id))
              throw new Error('The receipt did not match the prepared selection.');
            saveReceipt(directory, receipt);
            await desk.evaluate((value) => window.jobPilotRecordBatchReceipt?.(value), receipt);
            return receipt;
          },
          reconcile: async (item, previous): Promise<BatchReconciliation> => {
            if (previous.receiptId && (uuid.test(previous.receiptId) || sha256Pattern.test(previous.receiptId))) {
              try {
                const receipt = JSON.parse(readFileSync(join(directory, previous.receiptId + '.json'), 'utf8')) as Receipt;
                if (!receiptMatchesItem(item, receipt, previous.receiptId))
                  return {outcome:'unknown', authoritative:false, message:'Receipt mismatch. No retry was made.'};
                await desk.evaluate((value) => window.jobPilotRecordBatchReceipt?.(value), receipt);
                if (receipt.result === 'confirmed') return { outcome: 'confirmed', authoritative: true, receipt, message: receipt.message };
                if (receipt.result === 'blocked') return { outcome: 'blocked', authoritative: true, receipt, message: receipt.message };
                if (receipt.result === 'ready') {
                  const key = posting(item.employerUrl)?.key;
                  const lock = key ? join(directory, createHash('sha256').update(key).digest('hex') + '.attempt') : '';
                  if (!lock || !existsSync(lock)) {
                    const recovered = await desk.evaluate(({ batchId, jobId, receiptId }) =>
                      window.jobPilotRecoverBatchBeforeSubmit?.(batchId, jobId, receiptId) ?? false,
                      { batchId: batch.id, jobId: item.jobId, receiptId: receipt.id });
                    if (!recovered) return { outcome: 'unknown', authoritative: false, receipt, message: 'The ready receipt had no final-submit lock, but the pending draft could not be safely reset. Owner review required.' };
                    return { outcome: 'not-found', authoritative: true, receipt, message: 'The ready receipt had no final-submit lock; the draft was safely reset before retry.' };
                  }
                }
                return { outcome: 'unknown', authoritative: false, receipt, message: receipt.message };
              } catch { /* Continue with the durable attempt lock check below. */ }
            }
            const key = posting(item.employerUrl)?.key;
            const lock = key ? join(directory, createHash('sha256').update(key).digest('hex') + '.attempt') : '';
            if (lock && existsSync(lock)) return { outcome: 'unknown', authoritative: false, message: 'A durable submission lock exists but no authoritative receipt is available.' };
            return { outcome: 'unknown', authoritative: false, message: 'The local receipt and final-submit lock are unavailable. Verify the employer account manually before any retry.' };
          },
          persist: async (execution) => {
            await desk.evaluate(({ batchId, execution }) => {
              window.jobPilotPersistBatchExecution?.(batchId, execution, 'running');
            }, { batchId: batch.id, execution });
          }
        });
        await desk.evaluate(({ batchId, state }) => window.jobPilotPersistBatchState?.(batchId, state), { batchId: batch.id, state: result.state });
        console.log(`[JobPilot batch] ${batch.id}: ${result.confirmed.length} confirmed, ${result.blocked.length} blocked, ${result.uncertain.length} uncertain.`);
      } catch (error) {
        console.error(`[JobPilot batch] ${batch.id} paused:`, error instanceof Error ? error.message : String(error));
      }
    }
  } catch (error) {
    // Sign-in/hydration may not be ready yet. The next poll retries the read, never a submission.
    console.log('[JobPilot batch] Waiting for authenticated workspace:', error instanceof Error ? error.message : String(error));
  } finally {
    batchPollBusy = false;
  }
}

function stopApprovedBatchPolling() {
  if (batchPollTimer) clearInterval(batchPollTimer);
  batchPollTimer = undefined;
}

function startApprovedBatchPolling(desk: Page, directory: string) {
  stopApprovedBatchPolling();
  // The Runner can be attached to a browser that the owner closes independently.
  // Do not let the background poll timer keep the process alive after its desk page exits.
  desk.once('close', stopApprovedBatchPolling);
  desk.once('crash', stopApprovedBatchPolling);
  void runApprovedBatches(desk, directory);
  batchPollTimer = setInterval(() => void runApprovedBatches(desk, directory), 10_000);
}

export async function start() {
  const profile = resolve(process.env.JOBPILOT_PROFILE || join(homedir(), '.cache/jobpilot-playwright'));
  const attached = await attachToBrowser();
  if (attached) {
    const { desk, port, reused } = attached;
    await connectDesk(desk, join(profile, 'jobpilot-receipts'));
    await desk.goto(home, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await announce(desk, false);
    startApprovedBatchPolling(desk, join(profile, 'jobpilot-receipts'));
    await desk.bringToFront();
    console.log(
      `Attached to your browser window on port ${port}${
        reused ? '. Employer forms open as new tabs in this window.' : ' and opened the JobPilot tab in it.'
      }`
    );
    console.log('JobPilot runner ready. Owner-approved batches are checked automatically; single-job Apply remains supervised.');
    return;
  }
  const context = await launchPersistentRunnerContext(profile);
  const desk = await context.newPage();
  await connectDesk(desk, join(profile, 'jobpilot-receipts'));
  await desk.goto(home, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await announce(desk, true);
  startApprovedBatchPolling(desk, join(profile, 'jobpilot-receipts'));
  for (const blank of context.pages()) if (blank !== desk && blank.url() === 'about:blank') await blank.close();
  await desk.bringToFront();
  console.log('JobPilot runner ready. Owner-approved batches are checked automatically; single-job Apply remains supervised.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  start().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
