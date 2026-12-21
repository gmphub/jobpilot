import { resolveWwr, employerMatches } from './wwr.mts';
import { fillVeriff } from './veriff.mts';
import { type Page, type Locator, type Frame } from 'playwright';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { posting } from '../src/lib/posting';
import { atsLabel, detectATSFromPage } from '../src/lib/applicationAssistant';
import type { Selection, Receipt } from '../src/lib/selectedSubmission';
import { canonicalBatchManifest, canonicalBatchManifestItem, validateBatchManifest, type StoredApplicationBatch } from '../src/lib/batchApproval';
import { buildFillScript } from '../src/lib/atsAutofill';
import { fillAshbyForm } from './ashby.mts';
import { fillContextualProfessionalAnswers, fillExplicitLeverAnswers } from './explicitAnswers.mts';
import { fillExtras } from './apply.mts';
import { fillWidgetsWithPlaywright } from './widgetRunner.mts';
import { fieldsFromProfile } from './input.mts';
import { autofillReportProblem, type AutofillReport } from './autofillReport.mts';
import { clickNext } from './apply.mts';
import { atInterview, stepKey, waitForTransition } from './progress.mts';
import { attachToBrowser, JOBPILOT_HOME, launchPersistentRunnerContext, withTimeout } from './launcher.mts';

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

async function confirmation(page: Page, company: string) {
  const texts = await Promise.all(
    page.frames().map((frame) => frame.locator('body').innerText({ timeout: 1500 }).catch(() => ''))
  );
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

// LinkedIn's saved resumes are keyed by file name. Comparison ignores case, spaces and underscores,
// which is all that ever differs between the CV's stored name and the resume saved on LinkedIn.
const resumeFile = /\.(?:pdf|docx?|rtf|txt|odt|pages)\b/i;
const resumeKey = (name: string) => name.toLowerCase().replace(/[\s_]+/g, '');
const stemKey = (name: string) => resumeKey(name.replace(/\.[^./]+$/, ''));

/** One visible radio on LinkedIn's "upload resume" step that names a saved resume. */
export type SavedResume = { index: number; name: string };

/**
 * How a resume is attached on LinkedIn's "upload resume" step. The resume saved under the CV's exact
 * name always wins; a substitute is only considered when nothing is saved under that name, and it is
 * always a resume already saved on LinkedIn — a new file is never uploaded there.
 */
export type ResumeChoice =
  | { kind: 'exact' }
  | { kind: 'substitute'; resume: SavedResume; why: string }
  | { kind: 'blocked'; message: string };

export function chooseSavedResume(want: string, saved: SavedResume[]): ResumeChoice {
  if (saved.some((resume) => resume.name === want)) return { kind: 'exact' };
  const named = saved.filter(
    (resume) => resumeKey(resume.name) === resumeKey(want) || stemKey(resume.name) === stemKey(want)
  );
  if (named.length === 1)
    return {
      kind: 'substitute',
      resume: named[0],
      why: 'the name matches ignoring case, spaces and underscores'
    };
  // A single saved resume is the only unambiguous choice left. Several are not: guessing which one
  // the owner meant would attach the wrong CV, so the run stops and says what to do.
  if (saved.length === 1)
    return { kind: 'substitute', resume: saved[0], why: 'the only resume saved on LinkedIn' };
  return { kind: 'blocked', message: resumeBlockedMessage(want, saved) };
}

function resumeBlockedMessage(want: string, saved: SavedResume[]): string {
  const advice =
    'JobPilot never uploads a new file to LinkedIn: rename the CV in JobPilot to match a resume already saved on LinkedIn, or save this resume on LinkedIn, then prepare again. Nothing sent.';
  return saved.length
    ? `No saved resume on LinkedIn is named "${want}" and ${saved.length} are available (${saved
        .map((resume) => `"${resume.name}"`)
        .join(', ')}), so there is no safe choice. ${advice}`
    : `No saved resume on LinkedIn is named "${want}" and none is available to choose from. ${advice}`;
}

/** The saved-resume radios of the step currently open, in document order. */
async function savedResumes(scope: Locator): Promise<SavedResume[]> {
  const radios = scope.getByRole('radio');
  if (!(await radios.count())) return [];
  return radios.evaluateAll(
    (els, pattern) =>
      els.flatMap((el, index) => {
        const input = el as HTMLInputElement;
        const name =
          (input.getAttribute('aria-label') || '').trim() ||
          (input.getAttribute('aria-labelledby') || '')
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent || '')
            .join(' ')
            .trim() ||
          Array.from(input.labels || [], (label) => (label.textContent || '').trim())
            .join(' ')
            .trim() ||
          input.closest('label')?.textContent?.trim() ||
          (input.textContent || '').trim();
        return el.getClientRects().length && new RegExp(pattern, 'i').test(name) ? [{ index, name }] : [];
      }),
    resumeFile.source
  );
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
    ...(s.answerEvidence?.length ? { answerEvidence: s.answerEvidence } : {}),
    ...(s.batchAuthorization ? { batchId: s.batchAuthorization.batchId, batchManifestSha256: s.batchAuthorization.manifestSha256, batchItemSha256: s.batchAuthorization.itemSha256 } : {})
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
  professionalContext?: Selection['professionalContext']
): Promise<{ filled: string[]; unanswered: string[]; answerEvidence: NonNullable<Selection['answerEvidence']> }> {
  if (!answers.length && !professionalContext) return { filled: [], unanswered: [], answerEvidence: [] };
  const map: Record<string, string> = {};
  for (const item of answers) {
    if (item.question.trim() && item.answer.trim()) map[item.question.trim()] = item.answer.trim();
  }
  const exact = ats === 'lever'
    ? await fillExplicitLeverAnswers(page.locator('body'), answers).catch(() => 0)
    : 0;
  const extras = await fillExtras(page, map).catch(() => undefined);
  const widgets = await fillWidgetsWithPlaywright(page, map).catch(() => undefined);
  const contextual: { question: string; answer: string; source: string; confidence: 'high' | 'medium' }[] = [];
  if (professionalContext) {
    for (const frame of page.frames()) {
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
  if (filled.length) console.log('JobPilot approved form answers:', JSON.stringify(filled));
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
  const frames = page.frames().filter((frame) => frame !== page.mainFrame() && !frame.isDetached());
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
 * Limits for the app-driven desk bridge. The final submission is always the owner's:
 * there is no environment variable or option that lets the runner click it.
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
  autoSubmitAuthorized = false
): Promise<Receipt> {
  if (autoSubmitAuthorized && !s.batchAuthorization) return receiptFor(s, 'blocked', 'Automatic submission requires a Runner-verified immutable batch authorization. Nothing sent.');
  // Per-job Apply remains supervised. Only the dedicated batch bridge may pass the
  // authorization flag, after it re-verifies the owner, manifest digest and item digest.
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
  if (!target || target.site === 'wwr') return blocked('Unsupported employer. Nothing sent.');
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
    const answerEvidence: NonNullable<Selection['answerEvidence']> = [];
    let challengeSince: number | undefined;
    const sameJob = () => posting(page.url())?.key === target.key;
    while (!page.isClosed() && Date.now() < deadline) {
      await page.waitForTimeout(500);
      if (!(await stillSelected()) || !sameJob() || (await atInterview(page)))
        return blocked('Posting changed or interview detected. Nothing sent.');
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
      if (/already applied|you applied (?:on|for)|application already sent/i.test(text))
        return blocked('Previous application detected. Nothing sent.');
      if (CLOSED_TEXT.test(text))
        return blocked('The employer posting is closed or no longer accepting applications. Nothing sent.');
      if (await confirmation(page, s.company)) return blocked('Existing confirmation detected. Nothing sent.');
      const dialog = page.getByRole('dialog').filter({ visible: true });
      const formFrame = linkedIn || wwr ? undefined : await applicationFormFrame(page, target.site);
      if (/^(www\.)?veriff\.com$/.test(new URL(page.url()).hostname) && !formFrame) continue;
      const scope = linkedIn ? dialog : formFrame?.locator('body') ?? body;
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
        const report = await fillAshbyForm(page, fields, s.formAnswers ?? [], pdf);
        filledSteps.add(currentStepKey);
        console.log('JobPilot Ashby fill report', JSON.stringify(report));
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
        console.log('JobPilot profile autofill report', JSON.stringify(autofillReport));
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
          !(await scope.getByRole('radio', { name: s.file, exact: true }).count()) &&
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
              console.log('JobPilot CV attachment verified', JSON.stringify(attachedFile));
              continue;
            }
          }
        }
      }
      if (target.site === 'lever' && s.formAnswers?.length) {
        const count = await fillExplicitLeverAnswers(scope, s.formAnswers);
        if (count) console.log(`JobPilot Lever: filled ${count} explicitly approved application answer(s).`);
      }
      if (!wwr && (s.formAnswers?.length || s.professionalContext)) {
        const answerPass = await fillPreparedAnswers(page, s.formAnswers ?? [], target.site, s.professionalContext);
        for (const label of answerPass.unanswered) unansweredQuestions.add(label);
        answerEvidence.push(...answerPass.answerEvidence);
        s.answerEvidence = answerEvidence;
      }
      if (s.coverLetter?.trim()) {
        const labelledLetter = scope.getByLabel(/cover letter/i);
        const placeholderLetter = scope.locator('textarea[placeholder*="cover letter" i],textarea[name*="cover" i],textarea[aria-label*="cover letter" i]');
        const labelledCount = await labelledLetter.count();
        const placeholderCount = await placeholderLetter.count();
        if (labelledCount + placeholderCount > 1) return blocked('The cover-letter field is ambiguous. Nothing sent.');
        const letterField = labelledCount === 1 ? labelledLetter : placeholderLetter;
        if (labelledCount + placeholderCount === 1) {
          await letterField.fill(s.coverLetter, { timeout: 3000 });
          if ((await letterField.inputValue()) !== s.coverLetter) return blocked('The employer form did not retain the approved cover letter. Nothing sent.');
        }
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
                  const radio = scope.getByRole('radio').nth(choice.resume.index);
                  attached = choice.resume.name;
                  if (!(await radio.isChecked())) {
                    console.log(
                      `LinkedIn saved resume: no "${s.file}" saved there. Picked "${choice.resume.name}" — ${choice.why}.`
                    );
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
                if (/^review$/i.test(label) && (el.type !== 'button' || el.hasAttribute('formaction'))) return false;
                return true;
              });

              if (!safe) {
                await handle.dispose();
                return blocked('Navigation control could not be verified. Nothing sent.');
              }

              advanced.add(key);
              await handle.click({ timeout: 3000 });
              await handle.dispose();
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
      await button.click({ trial: true, timeout: 3000 });
      if (
        !(await stillSelected()) ||
        !sameJob() ||
        (await atInterview(page)) ||
        (await confirmation(page, s.company)) ||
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
        limits.humanWait ?? 1_800_000, notes || undefined, autoSubmitAuthorized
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
 * Supervised hand-over. The form is filled and every pre-send check has passed. The final button is
 * highlighted and the window brought to the front, but it is NEVER clicked here. The owner reviews and clicks.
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
  autoSubmitAuthorized = false
): Promise<Receipt> {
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
  // In ordinary single-application mode, wait for the owner. In a verified batch,
  // the owner has already approved this exact manifest and item; do not emit a false
  // "ready for manual click" progress receipt before the authorized submit action.
  if (!autoSubmitAuthorized) {
    saveReceipt(
      directory,
      receiptFor(
        s,
        'ready',
        'Ready. Switch to the Edge window, review the filled form, then click Submit yourself.' +
          (note ? ' ' + note : '')
      )
    );
  }
  const until = Date.now() + humanWait;
  let goneSince = 0;
  /** Record the attempt; only a fresh lock can carry a confirmed outcome. */
  const reserve = (): 'created' | 'exists' | 'failed' => {
    try {
      writeFileSync(lock, s.id, { flag: 'wx', mode: 0o600 });
      return 'created';
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EEXIST' ? 'exists' : 'failed';
    }
  };
  const reserveUncertain = (message?: string): Receipt => {
    reserve();
    const receipt = message ? receiptFor(s, 'uncertain', message) : uncertain;
    saveReceipt(directory, receipt);
    return receipt;
  };
  /** The employer confirmed it: confirmed only when this attempt owns a recorded lock. */
  const confirmedOutcome = (evidence: string): Receipt => {
    const reserved = reserve();
    if (reserved === 'created') return receiptFor(s, 'confirmed', 'Confirmed · ' + evidence);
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
    if (evidence) return confirmedOutcome(evidence);
    // The click flag travels over an async binding: give an in-flight call a moment to arrive.
    for (let wait = 0; wait < 6 && !ownerSubmitClick; wait += 1)
      await new Promise((done) => setTimeout(done, 125));
    if (ownerSubmitClick || possibleSend) return reserveUncertain();
    return receiptFor(s, 'blocked', 'The form was closed before you submitted. Nothing was sent.');
  };
  if (autoSubmitAuthorized) {
    // The exact batch item has been verified by the Runner bridge. Reserve before
    // the irreversible click: if the process/page disappears, this attempt is
    // uncertain and can never be blindly replayed.
    const reserved = reserve();
    if (reserved !== 'created') return reserveUncertain('A prior attempt lock exists for this posting. Verify the employer record before retrying.');
    try {
      if (page.isClosed() || !(await stillSelected()) || !sameJob() ||
          (await atInterview(page)) || (await confirmation(page, s.company)) ||
          (await submit.count()) !== 1 || !(await submit.isEnabled()) ||
          !finalLabel.test((await submit.first().innerText()).trim())) {
        return reserveUncertain('The approved form changed before the final action. The attempt is locked; verify the employer record before any retry.');
      }
      await button.click({ timeout: 5000 });
    } catch {
      return reserveUncertain('The batch-approved final action may have started but could not be verified. Do not retry until the employer record is checked.');
    }
    const confirmationDeadline = Date.now() + 30_000;
    while (Date.now() < confirmationDeadline) {
      if (page.isClosed()) break;
      const evidence = await confirmation(page, s.company).catch(() => undefined);
      if (evidence) return receiptFor(s, 'confirmed', 'Confirmed · ' + evidence);
      await page.waitForTimeout(500).catch(() => {});
    }
    return reserveUncertain('The batch-approved submit action was triggered, but no reliable employer confirmation was observed. Verify the employer record before any retry.');
  }
  try {
    while (Date.now() < until) {
      if (page.isClosed()) return await closedOutcome();
      await page.waitForTimeout(500).catch(() => {});
      if (page.isClosed()) return await closedOutcome();
      const evidence = await confirmation(page, s.company).catch(() => undefined);
      if (evidence) return confirmedOutcome(evidence);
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
  let batchActive = false;
  const valid = (frame: import('playwright').Frame) => frame === desk.mainFrame() && frame.url().startsWith(home);
  const bindingTimeout = 10_000;

  await withTimeout(
    desk.exposeBinding('jobPilotReceipt', ({ frame }, id: string) => {
      if (!valid(frame) || !uuid.test(id)) return null;
      try {
        const receipt = JSON.parse(readFileSync(join(directory, id + '.json'), 'utf8'));
        return active === id && receipt.result !== 'ready' ? null : receipt;
      } catch {
        return null;
      }
    }),
    bindingTimeout,
    'Connecting the JobPilot desk receipt bridge timed out after 10s. Nothing sent; reload the JobPilot tab and run the runner again.'
  );

  const runSelection = async (frame: import('playwright').Frame, s: Selection, autoSubmitAuthorized = false): Promise<Receipt> => {
    const isApplyRoute = frame.url().startsWith(home + 'apply/') &&
      decodeURIComponent(new URL(frame.url()).pathname.slice('/jobpilot/apply/'.length)) === s.jobId;
    const isBatchRoute = frame.url().startsWith(home + 'batch') && !!s.batchAuthorization;
    if (!valid(frame) || !uuid.test(s.id) || !s.jobId || !(autoSubmitAuthorized ? isBatchRoute : isApplyRoute)) {
      throw Error('Wrong posting or runner route');
    }
    if (active) return receiptFor(s, 'blocked', 'Runner is busy. Nothing sent.');
    if (autoSubmitAuthorized && (!s.batchAuthorization || s.batchAuthorization.manifestSha256.length !== 64 || s.batchAuthorization.itemSha256.length !== 64))
      return receiptFor(s, 'blocked', 'The batch authorization envelope is incomplete. Nothing sent.');
    active = s.id;
    let page: Page | undefined;
    try {
      saveReceipt(directory, receiptFor(s, 'blocked', 'Runner closed before sending. Select again only after checking the employer site.'));
      const match = desk.locator('[data-pending-send="' + s.id + '"]');
      const selected = async () => {
        if (!valid(frame)) return false;
        if (autoSubmitAuthorized) {
          const snapshot = await desk.evaluate(async (value) => {
            const read = window.jobPilotReadBatch;
            if (!read) return null;
            return read(value.batchId);
          }, { batchId: s.batchAuthorization!.batchId }).catch(() => null);
          return valid(frame) && !!snapshot &&
            snapshot.ownerId === s.batchAuthorization!.ownerId &&
            snapshot.batch.manifestSha256 === s.batchAuthorization!.manifestSha256 &&
            snapshot.batch.approval?.manifestSha256 === s.batchAuthorization!.manifestSha256;
        }
        if (!(await desk.locator('[data-pending-send]').count()))
          await match.waitFor({ state: 'attached', timeout: 12000 }).catch(() => {});
        return valid(frame) && (await match.count()) === 1;
      };
      if (!(await selected())) {
        const stopped = receiptFor(s, 'blocked', 'Selection unavailable or its batch approval changed. Nothing sent.');
        saveReceipt(directory, stopped);
        return stopped;
      }
      page = await desk.context().newPage();
      const receipt = await submitSelected(page, s, directory, selected, bridgeSubmitLimits(), () =>
        desk.evaluate((id) => window.jobPilotFile?.(id), s.id),
      autoSubmitAuthorized);
      saveReceipt(directory, receipt);
      if (receipt.result === 'confirmed') await page.close().catch(() => {});
      return receipt;
    } finally {
      active = undefined;
    }
  };

  await withTimeout(
    desk.exposeBinding('__sendOne', async ({ frame }, s: Selection) => runSelection(frame, s, false)),
    bindingTimeout,
    'Connecting the JobPilot send bridge timed out after 10s. Nothing sent; reload the JobPilot tab and run the runner again.'
  );

  await withTimeout(
    desk.exposeBinding('__sendBatch', async ({ frame }, batchId: string) => {
      if (!valid(frame) || !frame.url().startsWith(home + 'batch') || !uuid.test(batchId)) throw Error('Batch requests must originate from the authenticated Batch Review page.');
      if (active || batchActive) throw Error('The JobPilot Runner is already processing an application.');
      batchActive = true;
      try {
        const snapshot = await desk.evaluate(async (id) => {
          if (!window.jobPilotReadBatch || !window.jobPilotBuildBatchSelections) return null;
          const ownerBatch = await window.jobPilotReadBatch(id);
          if (!ownerBatch) return null;
          const selections = await window.jobPilotBuildBatchSelections(id);
          return { ownerId: ownerBatch.ownerId, batch: ownerBatch.batch, selections };
        }, batchId);
        if (!snapshot) throw Error('The authenticated Batch Review page could not provide the stored owner-approved batch.');
        const batch = snapshot.batch as StoredApplicationBatch;
        const { ownerId, selections } = snapshot;
        if (batch.id !== batchId || ownerId !== batch.manifest.ownerId || !batch.approval ||
            batch.approval.ownerId !== ownerId || batch.approval.manifestSha256 !== batch.manifestSha256) {
          throw Error('The stored batch approval is missing or bound to a different owner or manifest.');
        }
        const validation = validateBatchManifest(batch.manifest);
        if (validation.length) throw Error('The batch manifest is invalid: ' + validation.join(' '));
        const digest = createHash('sha256').update(canonicalBatchManifest(batch.manifest)).digest('hex');
        if (digest !== batch.manifestSha256 || digest !== batch.approval.manifestSha256) throw Error('The batch manifest SHA-256 does not match the owner approval.');
        const eligible = batch.manifest.items.filter((item) => item.eligible && item.blockers.length === 0 &&
          item.employerUrlVerified && item.answersComplete &&
          ['location', 'workAuthorization', 'sponsorship', 'salary', 'availability', 'consent'].every((key) =>
            item.eligibility.some((entry) => entry.key === key && entry.confirmed && entry.value.trim())));
        if (!eligible.length) throw Error('The approved batch contains no eligible applications.');
        if (selections.length !== eligible.length) throw Error('The page could not build one exact, byte-verified selection for every eligible manifest item.');
        const receipts: Receipt[] = [];
        for (const item of eligible) {
          const selection = selections.find((entry) => entry.jobId === item.jobId);
          if (!selection) throw Error('The Runner did not receive a selection for ' + item.jobId + '.');
          const itemDigest = createHash('sha256').update(canonicalBatchManifestItem(item)).digest('hex');
          const authorization = selection.batchAuthorization;
          if (!authorization || authorization.batchId !== batch.id || authorization.ownerId !== ownerId ||
              authorization.manifestSha256 !== digest || authorization.itemSha256 !== itemDigest ||
              batch.itemDigests[item.jobId] !== itemDigest || selection.draftId !== item.draftId ||
              selection.url !== item.employerUrl || selection.title !== item.title || selection.company !== item.employer ||
              selection.file !== item.cvFileName || selection.fileSha256 !== (item.tailoredCvSha256 ?? item.cvSha256) ||
              selection.coverLetter !== item.coverLetterText ||
              selection.name !== item.ownerIdentity?.name || selection.email !== item.ownerIdentity?.email ||
              selection.phone !== (item.ownerIdentity?.phone ?? '') || selection.location !== item.ownerIdentity?.location ||
              selection.linkedin !== item.ownerIdentity?.linkedin || selection.portfolio !== item.ownerIdentity?.portfolio ||
              JSON.stringify(selection.professionalContext) !== JSON.stringify(item.professionalContext) ||
              JSON.stringify(selection.formAnswers ?? []) !== JSON.stringify(item.answers.map((answer) => ({
                question: answer.question, answer: answer.answer, source: answer.source, confidence: answer.confidence
              }))) || JSON.stringify(selection.answerEvidence ?? []) !== JSON.stringify(item.answers.map((answer) => ({
                question: answer.question, answer: answer.answer, source: answer.source, confidence: answer.confidence
              })))) {
            throw Error('A selected application does not match the approved manifest item ' + item.jobId + '.');
          }
          receipts.push(await runSelection(frame, selection, true));
        }
        return receipts;
      } finally {
        batchActive = false;
      }
    }),
    bindingTimeout,
    'Connecting the immutable batch Runner bridge timed out. No employer form was opened.'
  );

  await withTimeout(
    desk.addInitScript(() => {
      if (window !== window.top || !location.href.startsWith('https://gmphub.github.io/jobpilot/')) return;
      const w = window as Window & {
        __sendOne?: (s: Selection) => Promise<Receipt>;
        __sendBatch?: (id: string) => Promise<Receipt[]>;
      };
      const send = w.__sendOne;
      const sendBatch = w.__sendBatch;
      if (!send || !sendBatch) return;
      delete w.__sendOne;
      delete w.__sendBatch;
      let allowedDraft: string | undefined;
      let allowedBatch: string | undefined;
      window.addEventListener('click', (event) => {
        const target = event.isTrusted && event.target instanceof Element ? event.target : undefined;
        allowedDraft = target?.closest<HTMLElement>('button[data-jobpilot-send]')?.dataset.jobpilotSend;
        allowedBatch = target?.closest<HTMLElement>('button[data-jobpilot-batch-send]')?.dataset.batchId;
        setTimeout(() => { allowedDraft = undefined; allowedBatch = undefined; }, 0);
      }, true);
      window.jobPilotSend = async (s) => {
        if (!allowedDraft || s.draftId !== allowedDraft) throw Error('Explicit selection required');
        allowedDraft = undefined;
        return send(s);
      };
      window.jobPilotSendBatch = async (id) => {
        if (!allowedBatch || id !== allowedBatch) throw Error('A trusted click on the approved batch action is required');
        allowedBatch = undefined;
        return sendBatch(id);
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
export async function start() {
  const profile = resolve(process.env.JOBPILOT_PROFILE || join(homedir(), '.cache/jobpilot-playwright'));
  const attached = await attachToBrowser();
  if (attached) {
    const { desk, port, reused } = attached;
    await connectDesk(desk, join(profile, 'jobpilot-receipts'));
    await desk.goto(home, { waitUntil: 'domcontentloaded', timeout: 20_000 });
    await announce(desk, false);
    await desk.bringToFront();
    console.log(
      `Attached to your browser window on port ${port}${
        reused ? '. Employer forms open as new tabs in this window.' : ' and opened the JobPilot tab in it.'
      }`
    );
    console.log('JobPilot runner ready. Choose a job in this window. No automatic queue.');
    return;
  }
  const context = await launchPersistentRunnerContext(profile);
  const desk = await context.newPage();
  await connectDesk(desk, join(profile, 'jobpilot-receipts'));
  await desk.goto(home, { waitUntil: 'domcontentloaded', timeout: 20_000 });
  await announce(desk, true);
  for (const blank of context.pages()) if (blank !== desk && blank.url() === 'about:blank') await blank.close();
  await desk.bringToFront();
  console.log('JobPilot runner ready. Choose a job in this window. No automatic queue.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  start().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
