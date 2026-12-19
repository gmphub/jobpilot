/**
 * JobPilot application runner (desktop, Playwright).
 *
 * Opens an ATS application page in your own browser profile, injects the same
 * autofill program the bookmarklet uses in EVERY frame, fills select/radio
 * questions only when you supplied an answer, prints the reports and then
 * STOPS. With --allow-submit you may type `submit` on the review page; it is
 * never clicked without that explicit confirmation.
 *
 * Usage:
 *   pnpm apply --url "https://job-boards.greenhouse.io/..." --backup ~/jobpilot-backup.json
 *   pnpm apply --job scheduled:jobicy:168154 --backup ~/jobpilot-backup.json --cv master
 *   pnpm apply --url "..." --backup ~/backup.json --answers ~/answers.json --auto-next
 */
import { chromium } from 'playwright';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { atsFromUrl, buildFillScript, detectATSFromPage } from '../src/lib/atsAutofill';
import { cvFromAsset, fieldsFromProfile, normalizeAnswers, pickCv, selectDefaultsFromProfile, toBase64, type RunnerFields } from './input.mts';
import { buildExtrasScript } from './extras.mts';
import { fillWidgetsWithPlaywright } from './widgetRunner.mts';
import { answersFromDraft, coverLetterFromDraft, findDraft, mergeAnswers } from './draft.mts';
import { atInterview, observeProgress, stepKey, waitForTransition } from './progress.mts';
import { looksLikeLoginWall, nextTexts, reviewTexts, submitSelectors, submitTexts } from './ats.mts';
import { confirmationEvidence, detectConfirmation } from './confirm.mts';
import { applyOutcomeToBackup, type RunnerOutcome } from './outcome.mts';
import { hostOf, upsertSiteEntry, type SiteEntry, type SiteRegistry } from './sites.mts';
import type { ATSPlatform } from '../src/types';
import type { ApplicationDraft, CVAsset, Job, Profile } from '../src/types';

interface Args {
  url?: string;
  job?: string;
  backup?: string;
  profileFile?: string;
  answersFile?: string;
  draft?: string;
  cv?: string;
  profileDir: string;
  channel: string;
  headless: boolean;
  dryRun: boolean;
  autoNext: boolean;
  allowSubmit: boolean;
  outcomeFile?: string;
  outcomeBackup?: string;
  sites: boolean;
  supervise: boolean;
  note?: string;
}

interface FillReport {
  filled: string[];
  missing: string[];
  cv?: string;
}

interface ExtrasReport {
  filled: { type: string; label: string; value: string }[];
  unanswered: { type: string; label: string; options: string[]; note?: string }[];
  coverLetter?: string;
}

interface WidgetsReport {
  filled: { kind: string; label: string; value: string }[];
  unanswered: { kind: string; label: string; options?: string[]; note?: string }[];
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function parseArgs(argv: string[]): Args {
  const args: Args = {
    profileDir: `${homedir()}/.cache/jobpilot-playwright`,
    channel: 'chrome',
    headless: false,
    dryRun: false,
    autoNext: false,
    allowSubmit: false,
    sites: false,
    supervise: false
  };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) throw new Error(`${flag} needs a value`);
      i += 1;
      return next;
    };
    if (flag === '--url') args.url = value();
    else if (flag === '--job') args.job = value();
    else if (flag === '--backup') args.backup = value();
    else if (flag === '--profile') args.profileFile = value();
    else if (flag === '--answers') args.answersFile = value();
    else if (flag === '--draft') args.draft = value();
    else if (flag === '--cv') args.cv = value();
    else if (flag === '--profile-dir') args.profileDir = value();
    else if (flag === '--channel') args.channel = value();
    else if (flag === '--headless') args.headless = true;
    else if (flag === '--dry-run') args.dryRun = true;
    else if (flag === '--auto-next') args.autoNext = true;
    else if (flag === '--allow-submit') args.allowSubmit = true;
    else if (flag === '--outcome') args.outcomeFile = value();
    else if (flag === '--outcome-backup') args.outcomeBackup = value();
    else if (flag === '--sites') args.sites = true;
    else if (flag === '--supervise') args.supervise = true;
    else if (flag === '--note') args.note = value();
    else if (flag === '--help' || flag === '-h') {
      console.log(
        'Options: --url <ats url> | --job <job id> --backup <json> [--draft <draft id|job id>] [--cv <id|label|file|master>] [--profile <json>] [--answers <json>] [--auto-next] [--allow-submit] [--outcome <json>] [--outcome-backup <json>] [--sites] [--supervise] [--note <text>] [--profile-dir <dir>] [--channel chrome|msedge|chromium] [--headless] [--dry-run]'
      );
      process.exit(0);
    } else throw new Error(`Unknown option ${flag}`);
  }
  return args;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** Local per-site notes live next to the browser profile. No credentials are stored. */
function registryPath(dir: string): string {
  return `${dir}/sites.json`;
}

function loadRegistry(dir: string): SiteRegistry {
  try {
    return readJson<SiteRegistry>(registryPath(dir));
  } catch {
    return {};
  }
}

function saveRegistry(dir: string, registry: SiteRegistry): void {
  writeFileSync(registryPath(dir), `${JSON.stringify(registry, null, 2)}\n`);
}

interface BackupShape {
  [key: string]: unknown;
  profile?: Partial<Profile>;
  cvs?: CVAsset[];
  jobs?: Job[];
  applicationDrafts?: Record<string, ApplicationDraft>;
}

/** Fill every frame (top document, same-origin and cross-origin) and merge the reports. */
async function fillFrames(page: import('playwright').Page, ats: string, fields: Partial<RunnerFields>, cv: { fileName: string; base64: string; mime?: string } | undefined) {
  const reports: (FillReport & { url: string })[] = [];
  for (const frame of page.frames()) {
    try {
      await frame.evaluate(buildFillScript({ ats, fields, cv, showBanner: false }));
      const report = (await frame.evaluate(
        () => (window as unknown as { __jobpilotAutofillReport?: FillReport }).__jobpilotAutofillReport
      )) as FillReport | undefined;
      if (report) reports.push({ url: frame.url(), ...report });
    } catch {
      // Detached, sandboxed or about:blank frame: nothing to fill.
    }
  }
  const filled = [...new Set(reports.flatMap((report) => report.filled ?? []))];
  const missing = [...new Set(reports.flatMap((report) => report.missing ?? []))].filter((kind) => !filled.includes(kind));
  const cvResult = reports.map((report) => report.cv).find((value) => value && value !== 'no-cv' && value !== 'no-file-input') ?? reports[0]?.cv;
  return { frames: reports.length, filled, missing, cv: cvResult };
}

/** Ask select/radio questions; fill only the ones answered in the answers file. */
export async function fillExtras(page: import('playwright').Page, answers: Record<string, string>, coverLetter?: string, profileDefaults?: ReturnType<typeof selectDefaultsFromProfile>) {
  const reports: (ExtrasReport & { url: string })[] = [];
  for (const frame of page.frames()) {
    try {
      await frame.evaluate(buildExtrasScript({ answers, coverLetter, profileDefaults }));
      const report = (await frame.evaluate(
        () => (window as unknown as { __jobpilotExtrasReport?: ExtrasReport }).__jobpilotExtrasReport
      )) as ExtrasReport | undefined;
      if (report) reports.push({ url: frame.url(), ...report });
    } catch {
      // Ignore inaccessible frames.
    }
  }
  return {
    filled: reports.flatMap((report) => report.filled ?? []),
    unanswered: reports.flatMap((report) => report.unanswered ?? []),
    coverLetter: reports.map((report) => report.coverLetter).find((value) => value && value !== 'none')
  };
}

async function countWithTimeout(locator: import('playwright').Locator): Promise<number> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try { return await Promise.race([locator.count(), new Promise<number>((resolve) => { timer = setTimeout(() => resolve(0), 3000); })]); }
  catch { return 0; }
  finally { if (timer) clearTimeout(timer); }
}

/** Add explicitly supplied profile skills only to the matching tag-entry controls. */
export async function fillSkillTags(page: import('playwright').Page, answers: Record<string, string>): Promise<string[]> {
  const filled: string[] = [];
  const types = [
    { key: 'General Skills', placeholder: 'Type a skill and press Enter' },
    { key: 'Technical Skills', placeholder: 'Type a technical skill and press Enter' }
  ];
  for (const frame of page.frames()) for (const type of types) {
    if (/^(?:chrome|edge)-extension:|\.pdf(?:[?#]|$)|\/api\/resume\/view(?:[?#]|$)/i.test(frame.url())) continue;
    const values = (answers[type.key] ?? '').split('|').map((v) => v.trim()).filter(Boolean);
    if (!values.length) continue;
    const field = frame.getByPlaceholder(new RegExp(`^${type.placeholder}`, 'i')).filter({ visible: true });
    if (await countWithTimeout(field) !== 1) continue;
    const container = field.locator('..');
    const section = container.locator('..');
    const button = container.getByRole('button', { name: /^add$/i });
    if (await countWithTimeout(button) !== 1) continue;
    for (const skill of values) {
      try {
        const existing = (await section.innerText({ timeout: 3000 })).toLowerCase();
        if (existing.includes(skill.toLowerCase())) continue;
        await field.fill(skill, { timeout: 3000 });
        await button.click({ timeout: 3000 });
        if ((await section.innerText({ timeout: 3000 })).toLowerCase().includes(skill.toLowerCase())) filled.push(skill);
      } catch (error) { console.warn(`Could not add ${type.key}:`, error); break; }
    }
  }
  return filled;
}

/** Attach the cover letter as a .txt file when the ATS has a cover-letter file input. */
async function attachCoverLetterFile(page: import('playwright').Page, coverLetter: string | undefined): Promise<string[]> {
  if (!coverLetter) return [];
  const attached: string[] = [];
  for (const frame of page.frames()) {
    try {
      const target = (await frame.evaluate(() => {
        const inputs = [...document.querySelectorAll('input[type=file]')];
        const index = inputs.findIndex((el) => {
          const label = [
            el.getAttribute('aria-label') || '',
            el.getAttribute('name') || '',
            el.id,
            [...(el as HTMLInputElement).labels || []].map((labelEl) => labelEl.textContent || '').join(' '),
            el.getAttribute('accept') || ''
          ].join(' ');
          return /cover.?letter|motivation/i.test(label);
        });
        return index >= 0 ? { index } : null;
      })) as { index: number } | null;
      if (!target) continue;
      await frame.locator('input[type=file]').nth(target.index).setInputFiles({
        name: 'cover-letter.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from(coverLetter, 'utf8')
      });
      const fileName = (await frame.evaluate((index) => {
        const input = document.querySelectorAll('input[type=file]')[index] as HTMLInputElement | undefined;
        return input?.files?.[0]?.name ?? null;
      }, target.index)) as string | null;
      if (fileName) attached.push(fileName);
    } catch {
      // Not a file input Playwright can set, or the frame is gone.
    }
  }
  return attached;
}

/** What the current page looks like. Never clicks anything. */
export function stepScript(ats: string): string {
  const config = {
    submitSelectors: submitSelectors(ats),
    submitTexts: submitTexts(),
    nextTexts: nextTexts(),
    reviewTexts: reviewTexts()
  };
  return `(function(cfg){
var els=[].slice.call(document.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"]'+(cfg.submitSelectors.length?', '+cfg.submitSelectors.join(', '):'')));
var textOf=function(el){return ((el.value||el.innerText||'')+'').toLowerCase().replace(/\\s+/g,' ').trim();};
var visible=function(el){return !!(el.offsetWidth||el.offsetHeight||el.getClientRects().length);};
var usable=els.filter(function(el){return visible(el)&&!el.hasAttribute('disabled')&&el.disabled!==true;});
var isSubmit=function(el){
  return [textOf(el),(el.getAttribute('aria-label')||'').trim().toLowerCase()].some(function(t){
    return t==='submit'||cfg.submitTexts.some(function(x){return t.indexOf(x)>=0;});
  });
};
if(els.some(function(el){return visible(el)&&isSubmit(el);}))return 'review';
var headings=[].slice.call(document.querySelectorAll('h1,h2,h3')).filter(visible).map(function(h){return (h.textContent||'').toLowerCase();}).join(' ');
if(cfg.reviewTexts.some(function(x){return headings.indexOf(x)>=0;}))return 'review';
if(usable.some(function(el){var t=textOf(el);return cfg.nextTexts.some(function(x){return t===x;});}))return 'next';
return 'none';
})(${JSON.stringify(config)})`;
}

async function detectStep(page: import('playwright').Page, ats: string): Promise<'review' | 'next' | 'none'> {
  return (await page.evaluate(stepScript(ats))) as 'review' | 'next' | 'none';
}

/** Advance one step, including an explicit Review navigation control. */
export async function clickNext(page: import('playwright').Page, ats: string): Promise<'review' | 'next' | 'none'> {
  if (await atInterview(page)) return 'none';
  const result = await detectStep(page, ats);
  if (result === 'review') return result;
  const dialogs = page.getByRole('dialog').filter({ visible: true });
  const count = await dialogs.count();
  if (count > 1) return 'none';
  // LinkedIn jobs pages also have a Next button for result pagination.
  if (!count && /^https:\/\/(?:[\w-]+\.)*linkedin\.com\/jobs\//i.test(page.url())) return 'none';
  const scope = count ? dialogs : page;
  const control = scope.getByRole('button', { name: /^(?:next(?: step)?|continue|save and continue|review)\s*[→›»]?$/i });
  if (await control.count() !== 1 || !(await control.isEnabled())) return 'none';
  const isReview = await scope.getByRole('button', { name: /^review\s*[→›»]?$/i }).count() === 1;
  const target = await control.elementHandle({ timeout: 1500 });
  if (!target) return 'none';
  // A real pointer click also triggers pointerdown handlers. Pin it to this
  // element so a rerender cannot silently retarget another control.
  const allowed = await target.evaluate((el, isReview) => {
    const label = el instanceof HTMLInputElement ? el.value : el.textContent;
    if (/submit|send application|finish|interview/i.test(label || '')) return false;
    const review = /^review\s*[→›»]?$/i;
    const accessible = (el.getAttribute('aria-label') || '').trim();
    if (isReview || review.test((label || '').trim()) || review.test(accessible)) {
      if (!isReview || !review.test((label || '').trim()) || (accessible && !review.test(accessible))) return false;
      if (!(el instanceof HTMLButtonElement) || el.hasAttribute('formaction') ||
          (el.type !== 'button' && (el.form || el.hasAttribute('type')))) return false;
    }
    el.setAttribute('data-jp-advancing', '1');
    return true;
  }, isReview);
  if (!allowed) { await target.dispose(); return 'none'; }
  try {
    await target.click({ timeout: 2500 });
    return 'next';
  } finally {
    await target.evaluate(el => el.removeAttribute('data-jp-advancing')).catch(() => undefined);
    await target.dispose();
  }
}

/** Click the ATS submit button. Only called after the user typed `submit`. */
async function clickSubmit(page: import('playwright').Page, ats: string): Promise<'clicked' | 'none'> {
  const config = { submitSelectors: submitSelectors(ats), submitTexts: submitTexts() };
  return (await page.evaluate(`(function(cfg){
var els=[].slice.call(document.querySelectorAll('button, input[type="submit"], input[type="button"], a[role="button"]'+(cfg.submitSelectors.length?', '+cfg.submitSelectors.join(', '):'')));
var textOf=function(el){return ((el.value||el.innerText||'')+'').toLowerCase().replace(/\\s+/g,' ').trim();};
var visible=function(el){return !!(el.offsetWidth||el.offsetHeight||el.getClientRects().length);};
var usable=els.filter(function(el){return visible(el)&&!el.hasAttribute('disabled')&&el.disabled!==true;});
var target=usable.find(function(el){var t=textOf(el);return cfg.submitTexts.some(function(x){return t.indexOf(x)>=0;});});
if(!target)return 'none';
target.click();
return 'clicked';
})(${JSON.stringify(config)})`)) as 'clicked' | 'none';
}

/** Tag an Apply link (never a Submit button) so Playwright can click it. */
export const APPLY_TAG_SCRIPT = String.raw`(function(){
var els=[].slice.call(document.querySelectorAll('a,button,input[type=submit],[role="button"]'));
var textOf=function(el){return ((el.value||el.innerText||el.textContent||'')+'').toLowerCase().replace(/\s+/g,' ').trim();};
var visible=function(el){return !!(el.offsetWidth||el.offsetHeight||el.getClientRects().length);};
var usable=els.filter(function(el){return visible(el)&&!el.hasAttribute('disabled');});
var hasFields=[].slice.call(document.querySelectorAll('input:not([type=hidden]):not([type=search]),textarea,select')).some(visible);
document.querySelectorAll('[data-jp-apply]').forEach(function(el){el.removeAttribute('data-jp-apply');});
if(els.some(function(el){return visible(el)&&/submit|send application|finish application/.test(textOf(el));}))return 'submit-present';
var apply=usable.find(function(el){
  var t=textOf(el);
  var href=(el.getAttribute('href')||'').toLowerCase();
  if (el.getAttribute('aria-disabled') === 'true' || (el.form && el.type === 'submit') || el.getAttribute('type') === 'submit' || /\b(submit|send|finish)\b/.test(t)) return false;
  return (/\bapply\b/.test(t)&&!/status|history|saved|questions|profile/i.test(t))||
         /\/apply(\b|\/|$)/.test(el.getAttribute('href')||'');
});
if(apply&&!hasFields){apply.setAttribute('data-jp-apply','1');return 'tagged';}

return 'none';
})()`;

export const SUBMISSION_OBSERVER = `(function(){
        document.addEventListener('click', function(event) {
          if (!event.isTrusted) return;
          var el = event.target && event.target.closest && event.target.closest('button,input[type=submit],[role=button]');
          var text = ((el && (el.value || el.textContent)) || '').trim().toLowerCase();
          if (/^(submit|submit application|submit my application|send application|finish application)$/.test(text)) {
            window.__jobpilotSubmission((document.body && document.body.innerText) || '');
          }
        }, true);
      })()`;

/** Identifies the visible form step without collecting entered values. */
export const FORM_STATE_SCRIPT = String.raw`(function(){
var visible=function(el){return !!(el.offsetWidth||el.offsetHeight||el.getClientRects().length);};
var fields=[].slice.call(document.querySelectorAll('input:not([type=hidden]),textarea,select')).filter(visible);
var headings=[].slice.call(document.querySelectorAll('h1,h2,h3')).filter(visible).map(function(el){return (el.innerText||'').trim();});
var buttons=[].slice.call(document.querySelectorAll('button,input[type=submit],[role=button]')).filter(visible).map(function(el){return (el.innerText||el.value||'').trim();});
return {step:JSON.stringify([location.href,headings,fields.map(function(el){return [el.tagName,el.type||'',el.name||'',el.id||'',el.placeholder||''];}),buttons]),hasFields:fields.length>0};
})()`;

/** Is this a job/application page rather than a dashboard or settings screen? */
export const APPLICATION_PAGE_SCRIPT = String.raw`(function(){
var fields=[].slice.call(document.querySelectorAll('input,textarea,select'));
var hint=fields.some(function(el){var label=[el.getAttribute('aria-label')||'',el.name||'',el.id||'',el.placeholder||'',[].slice.call(el.labels||[]).map(function(l){return l.textContent;}).join(' ')].join(' ');return /resume|\bcv\b|cover letter|\bname\b|e-?mail|application|linkedin|portfolio/i.test(label)||el.type==='email';});
return hint||/\/(jobs?|apply|application)\b/i.test(location.pathname);
})()`;

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.sites) {
    const entries = Object.values(loadRegistry(args.profileDir));
    if (!entries.length) console.log('No sites recorded yet.');
    for (const entry of entries) {
      console.log(
        `${entry.host} | ${entry.lastResult ?? '-'} | ${entry.lastRunAt ?? '-'} | ${entry.lastCv ?? '-'}${entry.note ? ` | ${entry.note}` : ''}`
      );
    }
    return;
  }
  const backup: BackupShape = args.backup ? readJson<BackupShape>(args.backup) : {};
  const profile: Partial<Profile> = {
    ...(backup.profile ?? {}),
    ...(args.profileFile ? readJson<Partial<Profile>>(args.profileFile) : {})
  };
  const fileAnswers = normalizeAnswers(args.answersFile ? readJson<unknown>(args.answersFile) : {});
  const cvs = Array.isArray(backup.cvs) ? backup.cvs : [];
  const jobs = Array.isArray(backup.jobs) ? backup.jobs : [];
  const draft = findDraft(backup.applicationDrafts, args.draft);
  if (args.draft && !draft) {
    console.error(`No application draft found for "${args.draft}" in the backup.`);
    process.exit(1);
  }
  const draftAnswers = answersFromDraft(draft);
  const answers = mergeAnswers(draftAnswers.answers, fileAnswers);
  const coverLetter = coverLetterFromDraft(draft);

  const url =
    args.url ??
    (args.job ? jobs.find((job) => job.id === args.job)?.url : undefined) ??
    (draft ? jobs.find((job) => job.id === draft.jobId)?.url : undefined);
  if (!url) {
    console.error('Missing --url (or --job plus a backup that contains that job).');
    process.exit(1);
  }

  const outcomeJobId = draft?.jobId ?? args.job ?? null;
  if (args.outcomeBackup && (!outcomeJobId || !jobs.some((job) => job.id === outcomeJobId))) {
    throw new Error('--outcome-backup requires --job or --draft matching a job in the backup; export a fresh backup first.');
  }
  if (args.job && draft && args.job !== draft.jobId) throw new Error('--job and --draft refer to different jobs.');

  const fields = fieldsFromProfile(profile);
  const filledFields = Object.fromEntries(Object.entries(fields).filter(([, value]) => value)) as Partial<RunnerFields>;

  let cv: { fileName: string; base64: string; mime?: string } | undefined;
  if (args.cv && existsSync(args.cv)) {
    cv = { fileName: basename(args.cv), base64: toBase64(readFileSync(args.cv)), mime: 'application/pdf' };
  } else {
    const asset = pickCv(cvs, args.cv);
    cv = asset ? cvFromAsset(asset) : undefined;
    if (asset && !cv) console.warn(`CV "${asset.label}" has no local bytes (cloud-only). Pass --cv <path-to-pdf>.`);
  }

  // Initial URL-based ATS detection (will be refined after page load)
  let ats: ATSPlatform = atsFromUrl(url);
  console.log(
    JSON.stringify(
      {
        url,
        ats,
        fields: filledFields,
        cv: cv ? { fileName: cv.fileName, kb: Math.round((cv.base64.length * 3) / 4 / 1024) } : null,
        answers: Object.keys(answers).length,
        draft: draft ? { id: draft.id, state: draft.state, skipped: draftAnswers.skipped } : null,
        coverLetter: coverLetter ? `${coverLetter.length} chars` : null
      },
      null,
      2
    )
  );

  if (args.dryRun) return;


  // Buffer stdin lines from the start: piped input can arrive before the first prompt.
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const pendingLines: string[] = [];
  const lineWaiters: ((line: string | null) => void)[] = [];
  rl.on('line', (line) => {
    const waiter = lineWaiters.shift();
    if (waiter) waiter(line);
    else pendingLines.push(line);
  });
  let stdinClosed = false;
  rl.on('close', () => {
    stdinClosed = true;
    while (lineWaiters.length) lineWaiters.shift()?.(null);
  });
  const ask = (text: string): Promise<string | null> => {
    process.stdout.write(text);
    if (pendingLines.length) return Promise.resolve(pendingLines.shift() as string);
    if (stdinClosed) return Promise.resolve(null);
    return new Promise((resolve) => lineWaiters.push(resolve));
  };

  let runResult: SiteEntry['lastResult'] = 'stopped';
  const recordSite = (result: SiteEntry['lastResult']) => {
    saveRegistry(
      args.profileDir,
      upsertSiteEntry(loadRegistry(args.profileDir), {
        host: hostOf(url),
        url,
        lastRunAt: new Date().toISOString(),
        lastResult: result,
        lastCv: cv?.fileName,
        note: args.note
      })
    );
    console.log(`Site registry updated: ${registryPath(args.profileDir)}`);
  };
  const writeOutcome = (result: 'confirmed' | 'submission-uncertain', evidence: string | null, pageUrl: string) => {
    const outcome: RunnerOutcome = {
      jobId: outcomeJobId,
      url,
      at: new Date().toISOString(),
      ats,
      result,
      evidence,
      pageUrl
    };
    runResult = result;
    console.log('Submission outcome:', JSON.stringify(outcome));
    if (result !== 'confirmed') console.log('No confirmation detected: verify the ATS or your email. Nothing will be retried automatically.');
    if (args.outcomeFile) writeFileSync(args.outcomeFile, `${JSON.stringify(outcome, null, 2)}\n`);
    if (args.outcomeBackup) {
      writeFileSync(args.outcomeBackup, `${JSON.stringify(applyOutcomeToBackup(backup, outcome), null, 2)}\n`);
      console.log(`Updated backup written to ${args.outcomeBackup} (import it in JobPilot Settings).`);
    }
  };

  const context = await chromium.launchPersistentContext(args.profileDir, {
    channel: args.channel === 'chromium' ? undefined : args.channel,
    headless: args.headless,
    viewport: null
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    if (args.supervise) await observeProgress(page);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForSelector('input,textarea,select', { timeout: 30_000 }).catch(() => undefined);
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);

    const gate = await page.evaluate(() => ({
      text: (document.body?.innerText ?? '').slice(0, 3000),
      password: Boolean(document.querySelector('input[type=password]'))
    }));
    if (gate.password || looksLikeLoginWall(gate.text)) {
      console.log('Login wall detected on this page.');
      if (args.supervise && !args.headless) {
        // Supervise mode: the human signs in in the window; poll until the form appears.
        console.log('Sign in or create an account in the opened browser window. Waiting up to 15 minutes for the form…');
        const deadline = Date.now() + 15 * 60 * 1000;
        while (Date.now() < deadline && !page.isClosed()) {
          await wait(3000);
          if (page.isClosed()) break;
          const state = await page
            .evaluate(() => ({
              text: document.body?.innerText ?? '',
              password: Boolean(document.querySelector('input[type=password]'))
            }))
            .catch(() => null);
          if (state && !state.password && !looksLikeLoginWall(state.text)) break;
        }
        if (page.isClosed()) {
          recordSite('login-wall');
          rl.close();
          return;
        }
        const signedIn = await page.evaluate(() => ({ text: document.body?.innerText ?? '', password: Boolean(document.querySelector('input[type=password]')) }));
        if (signedIn.password || looksLikeLoginWall(signedIn.text)) { console.log('Sign-in not completed; stopping.'); recordSite('login-wall'); rl.close(); return; }
        // Sign-in usually lands on a dashboard: go back to the job page.
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => undefined);
        await page.waitForSelector('input,textarea,select', { timeout: 30_000 }).catch(() => undefined);
      } else if (args.headless) {
        console.log('Headless run: no window to sign in. Stopping.');
        recordSite('login-wall');
        rl.close();
        return;
      } else {
      const answer = await ask('Sign in in the opened browser window, then press Enter to reload · s to stop: ');
      if (answer === null || answer.trim().toLowerCase() === 's') {
        recordSite('login-wall');
        rl.close();
        return;
      }
      await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => undefined);
      await page.waitForSelector('input,textarea,select', { timeout: 30_000 }).catch(() => undefined);
      }
    }

    // Page-based ATS detection (after login/navigation is complete)
    let atsResult = await detectATSFromPage(page);
    let ats = atsResult.platform;
    console.log(
      JSON.stringify(
        {
          url,
          ats,
          atsConfidence: atsResult.confidence,
          atsSignals: atsResult.signals
        },
        null,
        2
      )
    );

    const finalGate = await page.evaluate(() => ({ text: document.body?.innerText ?? '', password: Boolean(document.querySelector('input[type=password]')) }));
    if (finalGate.password || looksLikeLoginWall(finalGate.text)) {
      console.log('Still on a sign-in page; stopping without autofill.');
      recordSite('login-wall'); rl.close(); return;
    }

    const fill = async () => {
      if (await atInterview(page)) return;
      const report = await fillFrames(page, ats, filledFields, cv);
      const extras = await fillExtras(page, answers, coverLetter, selectDefaultsFromProfile(profile));
      if (extras.coverLetter && extras.coverLetter !== 'none') console.log('Cover letter:', extras.coverLetter);
      console.log('Checking form widgets...');
      const widgets = await fillWidgetsWithPlaywright(page, answers);
      console.log('Checking profile skills...');
      const skills = await fillSkillTags(page, answers);
      if (skills.length) console.log('Skills added:', JSON.stringify(skills));
      console.log('Autofill report:', JSON.stringify(report));
      if (report.missing.length) console.log('Missing text fields:', report.missing.join(', '));
      if (extras.filled.length) console.log('Questions answered:', JSON.stringify(extras.filled));
      if (extras.unanswered.length) {
        console.log('Questions needing you:');
        for (const item of extras.unanswered) console.log(`  - [${item.type}] ${item.label}${item.options.length ? ` → ${item.options.join(' | ')}` : ''}${item.note ? ` (${item.note})` : ''}`);
      }
      const coverFiles = await attachCoverLetterFile(page, coverLetter);
      if (coverFiles.length) console.log('Cover letter file attached:', coverFiles.join(', '));
      if (widgets.filled.length) console.log('Widgets answered:', JSON.stringify(widgets.filled));
      if (widgets.unanswered.length) {
        console.log('Widgets needing you:');
        for (const item of widgets.unanswered) console.log(`  - [${item.kind}] ${item.label}${item.options?.length ? ` → ${item.options.join(' | ')}` : ''}${item.note ? ` (${item.note})` : ''}`);
      }
      runResult = 'filled';
      return { report, extras, widgets };
    };

    await fill();

    if (args.autoNext && !args.supervise) {
      for (let step = 0; step < 6; step += 1) {
        const before = await stepKey(page);
        const action = await clickNext(page, ats);
        if (action !== 'next') {
          console.log(`Auto-advance stopped: ${action === 'review' ? 'review/submit page reached (not submitting)' : 'no next button'} after ${step + 1} step(s).`);
          break;
        }
        if (!(await waitForTransition(page, before))) break;
        if (await detectStep(page, ats) === 'review') {
          console.log('Auto-advance stopped: review/submit page reached (not submitting).');
          break;
        }
        if (await atInterview(page)) {
          console.log('Interview detected. Auto-advance stopped.');
          break;
        }
        await fill();
      }
    }

    if (args.supervise) {
      console.log('Supervise mode: the browser window stays open. Review the form, submit it yourself, and the runner will detect the confirmation. Close the window to stop.');
      const beforeUrl = page.url();
      const filledAt = new Set<string>([beforeUrl]);
      const appliedAt = new Set<string>();
      const advancedAt = new Set<string>();
      const filledSteps = new Set<string>([(await page.evaluate(FORM_STATE_SCRIPT) as { step: string }).step]);
      let confirmed = false;
      let submissionObserved = false;
      let confirmationAlreadyPresent = false;
      await page.exposeBinding('__jobpilotSubmission', (_source, text: string) => {
        if (!submissionObserved) confirmationAlreadyPresent = detectConfirmation(text);
        submissionObserved = true;
      });
      await page.addInitScript({ content: SUBMISSION_OBSERVER });
      await page.evaluate(SUBMISSION_OBSERVER);
      let evidence: string | null = null;
      let changedAt: number | null = null;
      let sawReview = false;
      let reviewUrl: string | null = null;
      const deadline = Date.now() + 30 * 60 * 1000;
      while (Date.now() < deadline && !page.isClosed()) {
        await wait(3000);
        if (page.isClosed()) break;
        try {
          const text = await page.evaluate(() => document.body.innerText);
          if (submissionObserved && !confirmationAlreadyPresent && detectConfirmation(text)) {
            confirmed = true;
            evidence = confirmationEvidence(text) ?? null;
            break;
          }
          if (await atInterview(page)) continue;
          if ((await detectStep(page, ats).catch(() => 'none')) === 'review') {
            sawReview = true;
            reviewUrl = page.url();
          }
          const currentUrl = page.url();
          if (!sawReview && !filledAt.has(currentUrl)) {
            // The site moved us (sign-in, Apply, next page): fill the new form once.
            filledAt.add(currentUrl);
            if ((await page.evaluate(APPLICATION_PAGE_SCRIPT).catch(() => false)) === true) {
              await fill();
              filledSteps.add((await page.evaluate(FORM_STATE_SCRIPT) as { step: string }).step);
            }
          } else if (!sawReview && !appliedAt.has(currentUrl)) {
            // A job page with only an Apply link: click it once (never a submit button).
            const tagged = await page.evaluate(APPLY_TAG_SCRIPT).catch((error) => { console.error('Apply detection failed:', error); return 'none'; });
            if (tagged === 'tagged') {
              appliedAt.add(currentUrl);
              const clickedApply = await page
                .locator('[data-jp-apply="1"]')
                .first()
                .click({ timeout: 5000 })
                .then(() => true)
                .catch(() => false);
              console.log('Apply click:', clickedApply ? 'ok' : 'failed');
              await page.waitForLoadState('domcontentloaded').catch(() => undefined);
              await page.waitForSelector('input,textarea,select', { timeout: 15_000 }).catch(() => undefined);
              await wait(1000);
              const afterApply = page.url();
              if (clickedApply) {
                filledAt.add(afterApply);
                await fill();
                const state = await page.evaluate(FORM_STATE_SCRIPT) as { step: string };
                filledSteps.add(state.step);
              }
            }
          }
          if (!sawReview && !(await atInterview(page))) {
            // Same-URL applications can replace the entire form without navigation.
            let state = await page.evaluate(FORM_STATE_SCRIPT) as { step: string; hasFields: boolean };
            if (state.hasFields && !filledSteps.has(state.step)) {
              await fill();
              state = await page.evaluate(FORM_STATE_SCRIPT) as { step: string; hasFields: boolean };
              filledSteps.add(state.step);
            }
            const before = await stepKey(page);
            if (state.step && !advancedAt.has(before)) {
              const action = await clickNext(page, ats).catch(() => {
                advancedAt.add(before);
                console.log('Next could not be clicked safely. Waiting for manual review.');
                return 'none';
              });
              // A disabled Next button may become enabled later; retry it on the next poll.
              if (action === 'review') { advancedAt.add(before); sawReview = true; }
              else if (action === 'next') {
                advancedAt.add(before);
                if (!(await waitForTransition(page, before))) continue;
                if (await atInterview(page) || await detectStep(page, ats) === 'review') continue;
                await fill();
                const nextState = await page.evaluate(FORM_STATE_SCRIPT) as { step: string };
                filledSteps.add(nextState.step);
              }
            }
          }
          // Only a change away from an actual review page can mean a submission happened.
          const afterUrl = page.url();
          if (reviewUrl && afterUrl !== reviewUrl && changedAt === null) changedAt = Date.now();
          if (reviewUrl && afterUrl === reviewUrl) changedAt = null;
          if (changedAt !== null && Date.now() - changedAt > 20_000) break;
        } catch (error) {
          console.error('Supervision stopped:', error);
          break;
        }
      }
      const pageUrl = page.isClosed() ? beforeUrl : page.url();
      if (confirmed) writeOutcome('confirmed', evidence, pageUrl);
      else if (submissionObserved) writeOutcome('submission-uncertain', null, pageUrl);
      else console.log('No submission detected; nothing recorded.');
      rl.close();
      recordSite(runResult);
      return;
    }

    for (;;) {
      const step = await detectStep(page, ats);
      const canSubmit = step === 'review' && args.allowSubmit;
      const answer = await ask(
        canSubmit
          ? 'Enter = refill · submit = send application · s = stop and close the browser: '
          : 'Enter = refill current step · s = stop and close the browser: '
      );
      if (answer === null) break; // stdin closed: stop like `s`.
      const choice = answer.trim().toLowerCase();
      if (choice === 's') break;
      if (choice === 'submit') {
        if (!canSubmit) {
          console.log('Submit is only available on the review page and with --allow-submit.');
          continue;
        }
        page.once('dialog', (dialog) => dialog.accept());
        const clicked = await clickSubmit(page, ats);
        if (clicked !== 'clicked') {
          console.log('No enabled submit button found; nothing was sent.');
          continue;
        }
        await page.waitForLoadState('domcontentloaded').catch(() => undefined);
        await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined);
        await wait(1500);
        const pageUrl = page.url();
        const text = await page.evaluate(() => document.body.innerText);
        writeOutcome(detectConfirmation(text) ? 'confirmed' : 'submission-uncertain', confirmationEvidence(text) ?? null, pageUrl);
        break;
      }
      await fill();
    }
    rl.close();
    recordSite(runResult);
  } finally {
    await context.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((error) => {
  console.error(error);
  process.exit(1);
});
