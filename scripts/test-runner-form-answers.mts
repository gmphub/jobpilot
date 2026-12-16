/**
 * PR E: the supervised runner answers employer form questions.
 *
 * 1. Unit: buildFormAnswers maps every recorded fact (standing answers +
 *    owner's recorded CodePath session demographics), omits sexual
 *    orientation, excludes unapproved draft answers like answersFromDraft,
 *    and only answers availability when the draft records it.
 * 2. Integration: submitSelected on a fake employer form (work-auth radio
 *    group + "How did you hear" select) answers both BEFORE hand-over and
 *    never clicks the final Submit.
 */
import { chromium } from 'playwright';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildFormAnswers } from '../src/lib/formAnswers';
import { bestMatcher, buildMatchers } from '../runner/match.mts';
import { answersFromDraft } from '../runner/draft.mts';
import { submitSelected } from '../runner/selected.mts';
import type { ApplicationAnswer, ApplicationDraft, Selection, Settings } from '../src/types';

const settings = (standing?: Settings['standingAnswers']): Settings => ({
  enabledSources: {},
  scanOnOpen: false,
  minScore: 40,
  searchTerms: [],
  proxyUrl: '',
  digestEmail: '',
  theme: 'light',
  onboardingComplete: true,
  includeUnknownRemote: true,
  notifyOnNewJobs: false,
  standingAnswers: standing
});

const answer = (label: string, value: string, opts: Partial<ApplicationAnswer> = {}): ApplicationAnswer => ({
  id: 'a-' + label.toLowerCase().replace(/\W+/g, '-'),
  label,
  value,
  source: 'user-entered',
  confidence: 'high',
  sensitive: false,
  requiresApproval: false,
  approved: undefined,
  ...opts
});

const draftWith = (answers: ApplicationAnswer[]): ApplicationDraft => ({
  id: 'application:qa',
  jobId: 'qa',
  ats: 'generic',
  state: 'ready-for-approval',
  answers,
  checks: [],
  decision: { selectedCoverLetterId: 'cl', ruleScore: 1, fallback: true, reasons: [], warnings: [] },
  uploads: [],
  evidence: [],
  blockers: [],
  warnings: [],
  selectedReason: '',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString()
});

// ---- 1. Unit: every recorded mapping --------------------------------------------------------

const standing = settings({ locationEligibility: 'pass', workAuthorisation: 'no', sponsorshipRequired: true });
const baseDraft = draftWith([
  answer('Name', 'Test Person'),
  answer('Email', 'person@fixture.invalid'),
  answer('When can you start?', 'Immediately')
]);
const answers = buildFormAnswers(baseDraft, standing);

assert.equal(answers['authorized to work'], 'No');
assert.equal(answers['authorised to work'], 'No');
assert.equal(answers['sponsorship'], 'Yes');
assert.equal(answers['how did you hear'], 'Other');
assert.equal(answers['where did you hear'], 'Other');
assert.equal(answers['referral source'], 'Other');
assert.equal(answers['gender identity'], 'Man');
assert.equal(answers['gender'], 'Man');
assert.equal(answers['race'], 'White or European');
assert.equal(answers['ethnicity'], 'White or European');
assert.equal(answers['hispanic or latino'], 'No');
assert.equal(answers['hispanic'], 'No');
assert.equal(answers['transgender'], 'No');
assert.equal(answers['veteran'], 'No, I am not a veteran or active member');
assert.equal(answers['armed forces'], 'No, I am not a veteran or active member');
assert.equal(answers['disability'], 'No');
assert.equal(answers['disabled'], 'No');
// Availability recorded in the draft → generic availability keys allowed.
assert.equal(answers['notice period'], 'Immediately');
assert.equal(answers['availability'], 'Immediately');
// Sexual orientation: voluntary, no truthful value recorded — never answered.
assert.ok(!Object.keys(answers).some((key) => /orientation/i.test(key)));

// Standing answers off → their keys disappear, everything else stays.
const strict = buildFormAnswers(baseDraft, settings({ locationEligibility: 'pass', workAuthorisation: 'yes', sponsorshipRequired: false }));
assert.ok(!('authorized to work' in strict));
assert.ok(!('authorised to work' in strict));
assert.ok(!('sponsorship' in strict));
assert.equal(strict['gender'], 'Man');
// Availability: no supporting draft answer → omitted, never invented.
const noAvailability = buildFormAnswers(draftWith([answer('Name', 'Test Person')]), standing);
assert.ok(!Object.keys(noAvailability).some((key) => /notice|availab|start/i.test(key)));
// A recorded non-immediate availability is never upgraded to "Immediately".
const later = buildFormAnswers(draftWith([answer('Notice period', 'Two weeks')]), standing);
assert.equal(later['Notice period'], 'Two weeks');
assert.ok(!('notice period' in later && later['notice period'] === 'Immediately' && later['Notice period'] !== 'Two weeks'));
assert.ok(!('notice period' in later));

// Draft answers: approved by label, unapproved excluded — same rules as answersFromDraft.
const mixedDraft = draftWith([
  answer('Portfolio', 'https://portfolio.example'),
  answer('Notice period', 'One month', { requiresApproval: true, approved: undefined }),
  answer('Empty', '   '),
  answer('Approved extra', 'Yes', { requiresApproval: true, approved: true })
]);
const mixed = buildFormAnswers(mixedDraft, standing);
const fromRunner = answersFromDraft(mixedDraft).answers;
for (const [key, value] of Object.entries(fromRunner)) assert.equal(mixed[key], value, 'draft answer ' + key);
for (const key of Object.keys(fromRunner)) assert.equal(mixed[key], fromRunner[key]);
assert.ok(!('Notice period' in mixed), 'unapproved draft answer excluded');
assert.ok(!('Empty' in mixed), 'empty draft answer excluded');
assert.equal(mixed['Approved extra'], 'Yes');
assert.equal(fromRunner['Notice period'], undefined, 'matches answersFromDraft semantics');

// The keys must match the labels employers actually use.
const matchers = buildMatchers(answers);
const matched = (label: string) => bestMatcher(label, matchers)?.answer ?? null;
assert.equal(matched('Are you legally authorized to work in the United States?'), 'No');
assert.equal(matched('Are you legally authorised to work in the UK?'), 'No');
assert.equal(matched('Will you now or in the future require sponsorship for employment visa status (e.g., H-1B)?'), 'Yes');
assert.equal(matched('How did you hear about us?'), 'Other');
assert.equal(matched('Gender identity'), 'Man');
assert.equal(matched('What is your race or ethnicity?'), 'White or European');
assert.equal(matched('Are you Hispanic or Latino?'), 'No');
assert.equal(matched('Do you identify as transgender?'), 'No');
assert.equal(matched('Are you a veteran or active member of the armed forces?'), 'No, I am not a veteran or active member');
assert.equal(matched('Do you have a disability?'), 'No');
assert.equal(matched('Sexual orientation'), null, 'no matcher for sexual orientation');
console.log('Unit: every recorded mapping present, orientation omitted, unapproved draft answers excluded.');

// ---- 2. Integration: the runner answers the fake employer form before hand-over --------------

const url = 'https://job-boards.greenhouse.io/fixture/jobs/4242';
const formHtml = `<title>Learning Designer | Fixture Labs</title><h1>Learning Designer</h1><p>Fixture Labs</p>
<form>
  <label>Full name<input name="name" required></label>
  <label>Email<input type="email" required></label>
  <fieldset><legend>Are you legally authorized to work in the United States?</legend>
    <label><input type="radio" name="workauth" value="Yes"> Yes</label>
    <label><input type="radio" name="workauth" value="No"> No</label>
  </fieldset>
  <label>How did you hear about us?
    <select name="source"><option value="">Select one…</option><option>LinkedIn</option><option>Indeed</option><option>Other</option></select>
  </label>
  <label>Gender identity
    <select name="gender"><option value="">Select one…</option><option>Man</option><option>Woman</option><option>Non-binary</option></select>
  </label>
  <label>Sexual orientation
    <select name="orientation"><option value="">Prefer not to say</option><option>Asexual</option><option>Straight</option></select>
  </label>
  <input type="file" name="resume" required>
  <button type="submit">Submit application</button>
</form>
<script>
document.querySelector('form').onsubmit = (e) => {
  e.preventDefault();
  const auth = document.querySelector('input[name=workauth]:checked');
  if (!auth || auth.value !== 'No') return;
  if (document.querySelector('select[name=source]').value !== 'Other') return;
  fetch('/qa-send', { method: 'POST' }).then(() => { document.body.innerHTML = '<h2>Thank you for applying!</h2>'; });
};
</script>`;

const dir = mkdtempSync(join(tmpdir(), 'runner-answers-'));
const browser = await chromium.launch();
let sends = 0;
try {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  ctx.setDefaultTimeout(7500);
  await ctx.route('**/*', (route) => {
    const dest = route.request().url();
    if (dest === url) return route.fulfill({ contentType: 'text/html', body: formHtml });
    if (new URL(dest).pathname === '/qa-send' && route.request().method() === 'POST') {
      sends += 1;
      return route.fulfill({ body: 'ok' });
    }
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('pageerror', (error) => console.error(error.message));
  const request: Selection = {
    id: randomUUID(),
    jobId: 'qa',
    draftId: 'application:qa',
    url,
    title: 'Learning Designer',
    company: 'Fixture Labs',
    file: 'Sample.pdf',
    name: 'Test Person',
    email: 'person@fixture.invalid',
    phone: '+39 320 555 0199',
    answers
  };
  const pdf = async () => Buffer.from('%PDF-1.4 fixture').toString('base64');
  const lines: string[] = [];
  const log = console.log;
  console.log = (...args: unknown[]) => void lines.push(args.map(String).join(' '));
  const running = submitSelected(page, request, dir, async () => true, {
    preparation: 20000,
    confirmation: 1000,
    autoSubmit: false,
    humanWait: 10000
  }, pdf);
  // The ready receipt is written at hand-over; poll for it so the assertions
  // below read the form BEFORE the hand-over wait expires.
  const readyAt = Date.now() + 15000;
  let ready: { result: string; message: string } | undefined;
  while (Date.now() < readyAt && !ready) {
    try {
      const saved = JSON.parse(readFileSync(join(dir, request.id + '.json'), 'utf8')) as { result: string; message: string };
      if (saved.result === 'ready') ready = saved;
    } catch {
      /* not written yet */
    }
    if (!ready) await new Promise((done) => setTimeout(done, 100));
  }
  console.log = log;
  assert.ok(ready, 'the runner reached the supervised hand-over. Runner log: ' + lines.join(' | '));
  assert.match(ready.message, /Sexual orientation/, 'the unanswered voluntary question is named in the hand-over note: ' + ready.message);

  const state = await page.evaluate(() => ({
    workAuth: document.querySelector<HTMLInputElement>('input[name=workauth]:checked')?.value ?? null,
    source: document.querySelector<HTMLSelectElement>('select[name=source]')?.value ?? '',
    gender: document.querySelector<HTMLSelectElement>('select[name=gender]')?.selectedOptions[0]?.textContent?.trim() ?? '',
    orientation: document.querySelector<HTMLSelectElement>('select[name=orientation]')?.value ?? ''
  }));
  assert.equal(state.workAuth, 'No', 'the work-authorisation radio is checked before hand-over');
  assert.equal(state.source, 'Other', 'the referral select is answered before hand-over');
  assert.equal(state.gender, 'Man');
  assert.equal(state.orientation, '', 'sexual orientation is intentionally left blank');
  assert.equal(sends, 0, 'the final Submit is never clicked by the runner');
  assert.ok(lines.some((line) => /Questions answered/.test(line)), 'the console log carries the filled summary: ' + lines.join(' | '));
  assert.ok(lines.some((line) => /Questions left for you/.test(line) && /Sexual orientation/.test(line)), 'the console log lists the unanswered questions: ' + lines.join(' | '));

  // The owner never clicks: closing the form sends nothing and leaves the attempt unlocked.
  await page.close();
  const closed = await running;
  assert.equal(closed.result, 'blocked', closed.message);
  assert.match(closed.message, /closed before you submitted/);
  assert.equal(sends, 0, 'nothing was sent');
  console.log('Integration: radio checked, select answered, orientation blank, Submit never clicked.');
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log('test-runner-form-answers: all gates passed.');
