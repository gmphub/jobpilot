import { rm } from 'node:fs/promises';
import { chromium } from 'playwright';
import { build } from 'vite';
import { chmodSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync as readText } from 'node:fs';
import { connectDesk, submitSelected, start } from '../runner/selected.mts';
import { attachToBrowser } from '../runner/launcher.mts';
import { createHash, randomUUID } from 'node:crypto';
import { approveBatch, batchJobSnapshotSha256, type BatchManifest, type StoredApplicationBatch } from '../src/lib/batchApproval';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { posting } from '../src/lib/posting';

// The runner always hands the final click over to the owner: each scenario below waits for the
// runner's ready receipt, then makes that click from the test (the fixture is the "owner").
type Receipt = { id: string; result: string; message: string };
const readyReceipt = (directory: string, id: string): Receipt | undefined => {
  try {
    return JSON.parse(readText(join(directory, id + '.json'), 'utf8'));
  } catch {
    return undefined;
  }
};
const waitUntilReady = async (directory: string, id: string, timeout = 15000) => {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (readyReceipt(directory, id)?.result === 'ready') return;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error('runner never reported ready');
};
/** Resolve a run to its outcome, clicking the highlighted final button when the runner hands over. */
const ownerFinish = async (
  running: Promise<Receipt>,
  directory: string,
  id: string,
  page: import('playwright').Page,
  buttonName = 'Submit application'
): Promise<Receipt> => {
  let settled: Receipt | undefined;
  void running.then((receipt) => { settled = receipt; }, () => {});
  const end = Date.now() + 15000;
  while (Date.now() < end && !settled) {
    if (readyReceipt(directory, id)?.result === 'ready') {
      await page
        .getByRole('button', { name: buttonName })
        .filter({ visible: true })
        .first()
        .click({ timeout: 5000 })
        .catch(() => {});
      break;
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  return running;
};

const home = 'https://gmphub.github.io/jobpilot/apply/test';
const url = 'https://www.linkedin.com/jobs/view/123456/';
const result = await build({
  configFile: false,
  logLevel: 'error',
  plugins: [
    {
      name: 'test-selection',
      resolveId(id) {
        if (id === 'fixture') return id;
      },
      load(id) {
        if (id === 'fixture')
          return `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {MemoryRouter,Routes,Route} from 'react-router-dom';
    import {useStore} from './src/store/useStore';
    import {ApplicationAssistant} from './src/pages/ApplicationAssistant';
    import {Pipeline} from './src/pages/Pipeline';
    const h=React.createElement;
    const job={id:'test',title:'Learning Designer',company:'Fixture Labs',url:'${url}',status:'saved',timeline:[],description:'',location:'Remote',tags:[],applicationDraftId:'application:test',remoteScope:'worldwide',score:{total:90}};
    const cv={id:'cv',fileName:'Sample.pdf',label:'Sample.pdf',mimeType:'application/pdf',localDataUrl:'data:application/pdf;base64,JVBERi0xLjQ=',active:true,defaultForCategories:[],category:'lxd',profile:useStore.getState().profile};
    const draft={id:'application:test',jobId:'test',cvAssetId:'cv',state:'ready-for-approval',decision:{reasons:[],ruleScore:1},ats:'generic',uploads:[],answers:[{id:'name',label:'Name',value:'Test Person',approved:true},{id:'email',label:'Email',value:'person@fixturelabs.org',approved:true}],checks:[{key:'location',required:true,status:'pass'}],blockers:[],warnings:[],evidence:[]};
    if(!useStore.getState().jobs.length)useStore.setState({jobs:[job],cvs:[cv],applicationDrafts:{[draft.id]:draft}});
    window.store=useStore;
    createRoot(document.body).render(h(MemoryRouter,{initialEntries:['/apply/test']},h(Routes,null,
      h(Route,{path:'/apply/:id',element:h(ApplicationAssistant)}),h(Route,{path:'/pipeline',element:h(Pipeline)}))));
  `;
      }
    }
  ],
  build: { write: false, rollupOptions: { input: 'fixture', output: { codeSplitting: false } } }
});
const bundle = (Array.isArray(result) ? result[0] : result).output.find((x) => x.type === 'chunk' && x.isEntry);
assert.ok(bundle);
const dir = mkdtempSync(join(tmpdir(), 'selected-test-'));
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  ctx.setDefaultTimeout(7500);
  const reviewedLetter = 'Dear Fixture Labs,\nI create accessible training. Thank you.';
  let checkLetter = true;
  let clicks = 0,
    confirm = true;
  const direct = [
    'https://jobs.lever.co/fixture/abc/apply',
    'https://job-boards.greenhouse.io/fixture/jobs/123',
    'https://jobs.ashbyhq.com/fixture/abc/application'
  ];
  // A posting whose Submit sends the application and then the tab is closed by the owner, with no
  // confirmation text ever rendered: the only possible outcomes are uncertain or blocked.
  const raceUrl = 'https://jobs.lever.co/fixture/race/apply';
  let directSends = 0;
  let multiStepVerified = 0;
  let raceSends = 0;
  let resumeSends = 0;
  const unexpected: string[] = [];
  // LinkedIn "upload resume" steps: the resumes already saved on LinkedIn, named. Each scenario is
  // its own posting, so an attempt lock is never shared between them.
  const linkedinResume = (radios: string[]) => `<title>Learning Designer | Fixture Labs</title><h1>Learning Designer</h1><p>Fixture Labs</p>
      <button onclick="this.hidden=true; document.querySelector('dialog').showModal()">Easy Apply</button>
      <dialog aria-label="Apply to Fixture Labs">Apply to Fixture Labs<p>1/2 pages</p><p>Upload resume</p>${radios
        .map((name) => `<label><input type="radio" name="resume" value="${name}"> ${name}</label>`)
        .join('')}<button type="button" id="review" disabled>Review</button></dialog>
      <script>
      const d=document.querySelector('dialog');
      d.querySelectorAll('input[type="radio"]').forEach(r=>r.addEventListener('change',()=>{document.getElementById('review').disabled=false}));
      document.getElementById('review').onclick=()=>{
        const picked=[...d.querySelectorAll('input[type="radio"]')].find(r=>r.checked).value;
        d.innerHTML='Apply to Fixture Labs<p>Review your application</p><p>Test Person</p><p>person@fixturelabs.org</p><p>'+picked+'</p><button>Submit application</button>';
        d.querySelector('button').onclick=()=>{fetch('/linkedin-resume-send',{method:'POST'}).then(()=>d.innerHTML='Application submitted')};
      };
      </script>`;
  const resumeSteps: { url: string; saved: string[] }[] = [
    { url: 'https://www.linkedin.com/jobs/view/2101/', saved: ['Sample.pdf'] },
    { url: 'https://www.linkedin.com/jobs/view/2102/', saved: ['sample .pdf', 'Other CV.pdf'] },
    { url: 'https://www.linkedin.com/jobs/view/2103/', saved: ['Gian Mario Pintus CV.pdf'] },
    { url: 'https://www.linkedin.com/jobs/view/2104/', saved: ['Gian Mario Pintus CV.pdf', 'Other CV.pdf'] }
  ];
  await ctx.route('**/*', (route) => {
    const dest = route.request().url();
    if (dest === home)
      return route.fulfill({
        contentType: 'text/html',
        body: '<body><script type="module" src="/fixture.js"></script></body>'
      });
    if (dest === 'https://gmphub.github.io/fixture.js')
      return route.fulfill({ contentType: 'application/javascript', body: bundle.code });
    if (dest === url)
      return route.fulfill({
        contentType: 'text/html',
        body: `<title>Learning Designer | Fixture Labs</title><h1>Learning Designer</h1><p>Fixture Labs</p>
      <button onclick="this.hidden=true; document.querySelector('dialog').showModal()">Easy Apply</button>
      <dialog aria-label="Apply to Fixture Labs">Apply to Fixture Labs<p>1/2 pages</p><p>Contact info</p><input type="email">
        ${checkLetter ? '<label>Cover letter<textarea required></textarea></label>' : ''}
        <button type="button" id="next">Review</button></dialog>
      <script>
      const d=document.querySelector('dialog');
      document.getElementById('next').onclick=()=>{
        if(d.querySelector('input').value!=='person@fixturelabs.org')return;
        window.reviewedLetter=d.querySelector('textarea')?.value;
        d.innerHTML='Apply to Fixture Labs<p>2/2 pages</p><p>Review your application</p><p>Test Person</p><p>person@fixturelabs.org</p><p>Sample.pdf</p><button>Submit application</button>';
        d.querySelector('button').onclick=()=>{fetch('/test-send',{method:'POST'}).then(()=>d.innerHTML='${confirm ? 'Application submitted' : 'Waiting for receipt'}')};
      }
      </script>`
      });
    if (dest === 'https://www.linkedin.com/test-send' && route.request().method() === 'POST') {
      clicks++;
      return route.fulfill({ body: 'ok' });
    }
    if (dest === direct[1])
      return route.fulfill({
        contentType: 'text/html',
        body: `<title>Learning Designer | Fixture Labs</title>
        <h1>Learning Designer</h1><p>Fixture Labs</p>
        <main id="application">
          <h2>Contact information</h2>
          <label>Email<input type="email" name="email" required></label>
          <button type="button" id="continue">Continue</button>
        </main>
        <script>
        document.getElementById('continue').onclick=()=>{
          const email=document.querySelector('[name=email]').value;
          if(email!=='person@fixturelabs.org')return;
          document.getElementById('application').innerHTML=
            '<h2>Personal details</h2>'+
            '<form method="post"><label>Full name<input name="name" required></label>'+
            '<label>Email<input type="email" name="email" required value="'+email+'"></label>'+
            '<label>Current location<input name="location" required></label>'+
            '<label>LinkedIn URL<input name="linkedin" required></label>'+
            '<label>Portfolio URL<input name="portfolio" required></label>'+
            '<label>Resume<input type="file" name="resume" required></label>'+
            '<button type="submit">Submit application</button></form>';
          document.querySelector('form').onsubmit=e=>{
            e.preventDefault();
            const f=e.target;
            if(f.elements.name.value==='Test Person' &&
               f.elements.email.value==='person@fixturelabs.org' &&
               f.elements.resume.files.length===1)
              fetch('/multistep-verified',{method:'POST'});
            fetch('/direct-send',{method:'POST'}).then(()=>
              document.body.innerHTML='<h2>Thank you for applying!</h2>');
          };
        };
        </script>`
      });

    if (direct.includes(dest))
      return route.fulfill({
        contentType: 'text/html',
        body: `<h1>Learning Designer</h1><p>Fixture Labs</p>
      <form method="post"><label>Full name<input name="name" required></label><input type="email" required><label>Current location<input name="location" required></label><label>LinkedIn URL<input name="linkedin" required></label><label>Portfolio URL<input name="portfolio" required></label><input type="file" name="resume" required>
      <button type="button" id="confirm-email">Confirm email</button>
      <button type="submit">Submit application</button></form>
      <script>document.querySelector('form').onsubmit=e=>{e.preventDefault();fetch('/direct-send',{method:'POST'}).then(()=>document.body.innerHTML='<h2>Thank you for applying!</h2>')}</script>`
      });
    const resume = resumeSteps.find((step) => step.url === dest);
    if (resume) return route.fulfill({ contentType: 'text/html', body: linkedinResume(resume.saved) });
    if (new URL(dest).pathname === '/linkedin-resume-send' && route.request().method() === 'POST') {
      resumeSends++;
      return route.fulfill({ body: 'ok' });
    }
    if (dest === raceUrl)
      return route.fulfill({
        contentType: 'text/html',
        body: `<h1>Learning Designer</h1><p>Fixture Labs</p>
      <form method="post"><label>Full name<input name="name" required></label><input type="email" required><input type="file" name="resume" required>
      <button type="submit">Submit application</button></form>
      <script>document.querySelector('form').onsubmit=e=>{e.preventDefault();fetch('/race-send',{method:'POST'})}</script>`
      });
    if (new URL(dest).pathname === '/race-send' && route.request().method() === 'POST') {
      raceSends++;
      return route.fulfill({ body: 'ok' });
    }
    if (new URL(dest).pathname === '/multistep-verified' && route.request().method() === 'POST') {
      multiStepVerified++;
      return route.fulfill({ body: 'ok' });
    }
    if (new URL(dest).pathname === '/direct-send' && route.request().method() === 'POST') {
      directSends++;
      return route.fulfill({ body: 'ok' });
    }
    unexpected.push(new URL(dest).host);
    return route.abort();
  });
  const desk = await ctx.newPage();
  desk.on('pageerror', (err) => console.error(err.message));
  await connectDesk(desk, dir);
  await desk.goto(home);
  const send = desk.getByRole('button', { name: 'Apply' });
  await send.waitFor();
  assert.ok(await send.isEnabled(), 'Runner should be connected');
  await desk.evaluate(() =>
    (window as any).store
      .getState()
      .updateApplicationDraft('application:test', { blockers: ['Missing authorization'] })
  );
  await desk.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-jobpilot-send]')?.disabled);
  await desk.evaluate(() =>
    (window as any).store.getState().updateApplicationDraft('application:test', { blockers: [] })
  );
  await desk.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-jobpilot-send]')?.disabled);
  await send.evaluate((b) => b.click());
  assert.equal(ctx.pages().length, 1);
  assert.equal(clicks, 0);
  await desk.locator('details > summary').filter({ hasText: /^Cover letter$/i }).click();
  await desk.locator('details[open] textarea').fill(reviewedLetter);
  await send.click();
  // The desk bridge prepares the form and stops at the final review; the owner's click is the send.
  let deskAttempt: string | undefined;
  const markerEnd = Date.now() + 10000;
  while (!deskAttempt && Date.now() < markerEnd) {
    deskAttempt = (await desk
      .locator('[data-pending-send]')
      .first()
      .getAttribute('data-pending-send')
      .catch(() => undefined)) ?? undefined;
    if (!deskAttempt) await new Promise((done) => setTimeout(done, 100));
  }
  assert.ok(deskAttempt, 'the app recorded the pending send attempt');
  let employerPage: import('playwright').Page | undefined;
  const deskReadyEnd = Date.now() + 15000;
  while (Date.now() < deskReadyEnd && readyReceipt(dir, deskAttempt!)?.result !== 'ready') {
    employerPage ??= ctx.pages().find((open) => open.url() === url);
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.equal(readyReceipt(dir, deskAttempt!)?.result, 'ready', 'the runner stops at the final review');
  assert.ok(employerPage, 'the runner opened the employer form as a tab');
  assert.equal(await employerPage.evaluate(() => Reflect.get(window, 'reviewedLetter')), reviewedLetter,
    'the owner-edited letter reached the required field through the trusted selection');
  assert.equal(clicks, 0, 'preparing a letter never authorizes a final click');
  checkLetter = false;
  await employerPage!
    .getByRole('button', { name: 'Submit application' })
    .filter({ visible: true })
    .first()
    .click();
  const pipeline = desk.getByRole('link', { name: 'View Pipeline' });
  await pipeline.waitFor({ timeout: 15000 }).catch(async (e) => {
    console.log((await desk.locator('body').innerText()).slice(-450));
    throw e;
  });
  assert.equal(clicks, 1);
  const state = () =>
    desk.evaluate(() => {
      const s = (window as any).store.getState();
      return [
        s.jobs[0].status,
        s.applicationDrafts['application:test'].state,
        s.jobs[0].timeline.length,
        !!s.jobs[0].followUpAt
      ];
    });
  assert.deepEqual(await state(), ['applied', 'confirmed', 1, true]);
  await pipeline.click();
  await desk.getByText('Learning Designer', { exact: true }).first().waitFor();
  await desk.reload();
  await pipeline.waitFor();
  assert.deepEqual(await state(), ['applied', 'confirmed', 1, true]);
  console.log('Confirmed receipt updated Pipeline and survived reload');
  const req = {
    id: randomUUID(),
    jobId: 'test',
    draftId: 'application:test',
    url,
    title: 'Learning Designer',
    company: 'Fixture Labs',
    file: 'Sample.pdf',
    name: 'Test Person',
    email: 'person@fixturelabs.org',
    phone: '',
    location: 'Sennori, Italy', linkedin: 'https://linkedin.com/in/fixture', portfolio: 'https://design-studio.org/portfolio'
  };
  const page = await ctx.newPage();
  const run = async (directory: string, humanWait = 4000) => {
    const selection = { ...req, id: randomUUID() };
    const running = submitSelected(page, selection, directory, async () => true, {
      preparation: 9000,
      confirmation: 950,
      humanWait
    });
    return ownerFinish(running, directory, selection.id, page);
  };
  // The owner clicks the final button: the employer confirmation ends the run as confirmed.
  // A fresh directory: the desk run above already reserved an attempt for this same posting.
  assert.equal((await run(mkdtempSync(join(dir, 'linkedin-')))).result, 'confirmed');
  assert.equal(clicks, 2);
  // A send whose tab closes right after the click has no reliable receipt: uncertain, never a free retry.
  confirm = false;
  const other = mkdtempSync(join(dir, 'second-'));
  const uncertainPage = await ctx.newPage();
  const uncertainReq = { ...req, id: randomUUID() };
  const uncertainRun = submitSelected(uncertainPage, uncertainReq, other, async () => true, {
    preparation: 9000,
    confirmation: 950,
    humanWait: 4000
  });
  await waitUntilReady(other, uncertainReq.id);
  await Promise.all([
    uncertainPage.waitForResponse((response) => response.url().includes('/test-send')),
    uncertainPage.getByRole('button', { name: 'Submit application' }).filter({ visible: true }).first().click()
  ]);
  await uncertainPage.close();
  const uncertain = await uncertainRun;
  assert.equal(uncertain.result, 'uncertain');
  assert.equal(clicks, 3);
  assert.equal((await run(other)).result, 'uncertain');
  assert.equal(clicks, 3);
  const checks = await desk.evaluate((receipt) => {
    const store = (window as any).store;
    const s = store.getState();
    store.setState({
      jobs: [{ ...s.jobs[0], url: 'https://jobicy.com/jobs/test', applyUrl: receipt.url + '?changed', status: 'saved', timeline: [], followUpAt: undefined, applicationUrl: undefined }]
    });
    s.updateApplicationDraft(receipt.draftId, {
      state: 'approved',
      sendAttempt: { id: receipt.id, url: receipt.url, status: 'pending' }
    });
    s.recordReceipt({ ...receipt, result: 'blocked' });
    const stale = store.getState().applicationDrafts[receipt.draftId].sendAttempt.status;
    store.setState({ jobs: [{ ...store.getState().jobs[0], applyUrl: receipt.url }] });
    const progress = { ...receipt, result: 'ready', message: 'Review form' };
    s.recordReceipt(progress);
    const ready = store.getState().applicationDrafts[receipt.draftId].sendAttempt;
    s.recordReceipt(progress);
    const stable = ready === store.getState().applicationDrafts[receipt.draftId].sendAttempt;
    s.recordReceipt({ ...receipt, result: 'blocked' });
    const recovered = store.getState().applicationDrafts[receipt.draftId].sendAttempt.status;
    s.updateApplicationDraft(receipt.draftId, { sendAttempt: { ...ready } });
    s.recordReceipt(receipt);
    return [stale, ready.message, stable, recovered, store.getState().jobs[0].url];
  }, uncertain);
  assert.deepEqual(checks, ['pending', 'Review form', true, 'blocked', 'https://jobicy.com/jobs/test']);
  assert.deepEqual(await state(), ['saved', 'submission-uncertain', 0, false]);
  assert.equal(posting(url + '?currentJobId=999'), undefined);
  assert.equal(posting('https://www.linkedin.com.evil.invalid/jobs/view/123/'), undefined);
  assert.equal(posting(url + '?trk=other')?.key, posting(url)?.key);
  for (const target of direct) {
    const selection = { ...req, id: randomUUID(), url: target };
    const running = submitSelected(
      page,
      selection,
      dir,
      async () => true,
      { preparation: 6000, confirmation: 1800, humanWait: 6000 },
      async () => Buffer.from('%PDF-1.4 fixture').toString('base64')
    );
    const result = await ownerFinish(running, dir, selection.id, page);
    assert.equal(result.result, 'confirmed', target + ' ' + result.message);
  }
  assert.equal(directSends, 3);
  assert.equal(multiStepVerified, 1,
    'Greenhouse must populate contact and personal details and attach the PDF.');
  assert.equal(
    (await submitSelected(page, { ...req, company: 'Rise Data Labs' }, dir, async () => true)).result,
    'blocked'
  );
  const cancelled = await submitSelected(
    page, { ...req, url: direct[0] }, other, async () => false,
    { preparation: 6000, confirmation: 1800, humanWait: 3000 },
    async () => Buffer.from('%PDF-1.4 fixture').toString('base64')
  );
  assert.equal(cancelled.result, 'blocked');
  assert.match(cancelled.message, /approved posting selection changed|Posting changed or interview detected/);
  assert.equal(directSends, 3);

  // ---- Supervised mode: fill, stop, and let the OWNER click the final button -----------------------
  const sup = (extra = {}) => ({ preparation: 8000, confirmation: 1800, humanWait: 12000, ...extra });
  const pdf = async () => Buffer.from('%PDF-1.4 fixture').toString('base64');
  const before = directSends;

  // Immutable-batch mode: only a complete owner/digest-bound approval may authorize the final click.
  const batchDir = mkdtempSync(join(dir, 'approved-batch-'));
  const batchPage = await ctx.newPage();
  const pdfBytes = Buffer.from('%PDF-1.4 fixture');
  const cvSha256 = createHash('sha256').update(pdfBytes).digest('hex');
  const createdAt = new Date().toISOString();
  const snapshot = {
    jobId: 'test', title: 'Learning Designer', employer: 'Fixture Labs',
    sourceUrl: 'https://jobicy.com/jobs/test', employerUrl: direct[0],
    description: '', salary: '', location: 'Remote', postedAt: '', fetchedAt: '', status: 'saved'
  };
  const manifest: BatchManifest = {
    version: 1, ownerId: 'fixture-owner', createdAt,
    items: [{
      jobId: 'test', employer: 'Fixture Labs', title: 'Learning Designer',
      sourceUrl: snapshot.sourceUrl, employerUrl: direct[0], employerUrlVerified: true,
      cvAssetId: 'cv-fixture', cvSha256, coverLetterSha256: createHash('sha256').update('Fixture letter').digest('hex'),
      jobSnapshotSha256: await batchJobSnapshotSha256(snapshot),
      answers: [], answersComplete: true,
      eligibility: [
        { key: 'location', value: 'Owner confirmed remote scope', source: 'owner-profile', confirmed: true },
        { key: 'workAuthorization', value: 'Owner confirmed work authorisation', source: 'owner-profile', confirmed: true },
        { key: 'sponsorship', value: 'No sponsorship required', source: 'owner-profile', confirmed: true },
        { key: 'salary', value: 'Owner approved unstated salary', source: 'owner-profile', confirmed: true },
        { key: 'availability', value: 'Immediate', source: 'owner-profile', confirmed: true },
        { key: 'consent', value: 'Owner approved this exact batch', source: 'owner-entered', confirmed: true }
      ], eligible: true, blockers: []
    }]
  };
  const approval = await approveBatch(manifest, 'fixture-owner', createdAt);
  const approvedBatch: StoredApplicationBatch = {
    id: 'batch-fixture', manifest, manifestSha256: approval.manifestSha256, approval,
    state: 'approved',
    execution: { test: { jobId: 'test', status: 'queued', updatedAt: createdAt } },
    createdAt, updatedAt: createdAt
  };
  const batchSelection = { ...req, coverLetter: 'Fixture letter', id: randomUUID(), url: direct[0], fileSha256: cvSha256 };
  const heldPage = await ctx.newPage();
  const refused = await submitSelected(
    heldPage, { ...batchSelection, id: randomUUID() }, batchDir, async () => true, sup({ humanWait: 1000 }),
    async () => pdfBytes.toString('base64'),
    { batchId: approvedBatch.id, ownerId: 'fixture-owner', manifestSha256: approval.manifestSha256, batch: approvedBatch },
    async () => false, async () => true
  );
  assert.equal(refused.result,'blocked');
  assert.equal(directSends, before, 'a denied reservation cannot submit');
  assert.equal(readdirSync(batchDir).some(name => name.endsWith('.attempt')), false, 'no unsent local attempt persists');
  await heldPage.close();
  let reservations = 0;
  let localLockPresent = false;
  const batchReceipt = await submitSelected(
    batchPage, batchSelection, batchDir, async () => true, sup({ humanWait: 4000 }),
    async () => pdfBytes.toString('base64'),
    { batchId: approvedBatch.id, ownerId: 'fixture-owner', manifestSha256: approval.manifestSha256, batch: approvedBatch },
    async () => {
      reservations++;
      localLockPresent = readdirSync(batchDir).some(name => name.endsWith('.attempt'));
      return true;
    }, async () => true
  );
  assert.equal(reservations,1);
  assert.ok(localLockPresent, 'the local lock must precede the shared reservation');
  assert.equal(batchReceipt.result, 'confirmed', batchReceipt.message);
  assert.equal(directSends, before + 1, 'the verified immutable batch path performs exactly one authorized final click');
  const attemptLock = readdirSync(batchDir).find((name) => name.endsWith('.attempt'));
  assert.ok(attemptLock, 'the batch submission leaves a durable attempt lock');
  const lockState = JSON.parse(readText(join(batchDir, attemptLock), 'utf8'));
  assert.equal(lockState.state, 'finished');
  assert.equal(lockState.outcome, 'confirmed');
  await batchPage.close();

  const deniedPage = await ctx.newPage();
  const denied = await submitSelected(
    deniedPage, { ...batchSelection, id: randomUUID() }, batchDir, async () => true,
    sup({ humanWait: 1000 }), async () => pdfBytes.toString('base64'),
    { batchId: approvedBatch.id, ownerId: 'fixture-owner', manifestSha256: '0'.repeat(64), batch: approvedBatch },
    async () => true
  );
  assert.equal(denied.result, 'blocked', 'a mismatched approval digest is refused before navigation');
  assert.equal(directSends, before + 1, 'a mismatched digest cannot produce a second submission');
  await deniedPage.close();

  const wrongCvPage = await ctx.newPage();
  const wrongCv = await submitSelected(
    wrongCvPage, { ...batchSelection, id: randomUUID(), fileSha256: 'c'.repeat(64) }, batchDir,
    async () => true, sup({ humanWait: 1000 }), async () => pdfBytes.toString('base64'),
    { batchId: approvedBatch.id, ownerId: 'fixture-owner', manifestSha256: approval.manifestSha256, batch: approvedBatch },
    async () => true
  );
  assert.equal(wrongCv.result, 'blocked', 'a CV hash outside the approved manifest is refused');
  assert.equal(directSends, before + 1, 'an unapproved CV cannot produce a submission');
  await wrongCvPage.close();
  const supervisedBefore = directSends;

  // 1) It stops at the button without clicking, then records the owner's own click as confirmed.
  const supDir = mkdtempSync(join(dir, 'supervised-'));
  const humanPage = await ctx.newPage();
  const humanReq = { ...req, id: randomUUID(), url: direct[0] };
  const running = submitSelected(humanPage, humanReq, supDir, async () => true, sup(), pdf);
  await waitUntilReady(supDir, humanReq.id);
  assert.equal(directSends, supervisedBefore, 'supervised mode must not click Submit');
  assert.ok(!readdirSync(supDir).some((name) => name.endsWith('.attempt')), 'no attempt lock before the owner clicks');
  assert.match(await humanPage.getByRole('button', { name: 'Submit application' }).evaluate((el) => (el as HTMLElement).style.outline), /solid/, 'final button is highlighted');
  await humanPage.getByRole('button', { name: 'Submit application' }).click(); // the owner
  const confirmedByHuman = await running;
  assert.equal(confirmedByHuman.result, 'confirmed', confirmedByHuman.message);
  assert.equal(directSends, supervisedBefore + 1, 'exactly the owner click was sent');
  assert.ok(readdirSync(supDir).some((name) => name.endsWith('.attempt')), 'lock is recorded once a submission happened');
  await humanPage.close();

  // 2) Closing the form before submitting sends nothing and leaves no lock, so it can be prepared again.
  const cancelDir = mkdtempSync(join(dir, 'supervised-'));
  const cancelPage = await ctx.newPage();
  const cancelReq = { ...req, id: randomUUID(), url: direct[1] };
  const cancelRun = submitSelected(cancelPage, cancelReq, cancelDir, async () => true, sup(), pdf);
  await waitUntilReady(cancelDir, cancelReq.id);
  await cancelPage.close();
  const closed = await cancelRun;
  assert.equal(closed.result, 'blocked');
  assert.match(closed.message, /closed before you submitted/);
  assert.equal(directSends, supervisedBefore + 1, 'closing the form sent nothing');
  assert.ok(!readdirSync(cancelDir).some((name) => name.endsWith('.attempt')), 'no lock after a cancelled preparation');

  // 3) Never submitted within the wait: blocked, nothing sent, no lock.
  const idleDir = mkdtempSync(join(dir, 'supervised-'));
  const idlePage = await ctx.newPage();
  const idle = await submitSelected(idlePage, { ...req, id: randomUUID(), url: direct[2] }, idleDir, async () => true, sup({ humanWait: 1500 }), pdf);
  assert.equal(idle.result, 'blocked');
  assert.match(idle.message, /not submitted/);
  assert.equal(directSends, supervisedBefore + 1);
  assert.ok(!readdirSync(idleDir).some((name) => name.endsWith('.attempt')));
  await idlePage.close();

  // 4) The owner clicks Submit and the tab closes inside the 500 ms poll: the send may have happened, so the
  //    attempt is reserved and the outcome is uncertain — never "nothing was sent" with a free retry.
  const raceDir = mkdtempSync(join(dir, 'supervised-'));
  const racePage = await ctx.newPage();
  const raceReq = { ...req, id: randomUUID(), url: raceUrl };
  const raceRun = submitSelected(racePage, raceReq, raceDir, async () => true, sup(), pdf);
  await waitUntilReady(raceDir, raceReq.id);
  await racePage.waitForFunction(() => typeof (window as any).jobpilotSubmitClick === 'function');
  assert.ok(!readdirSync(raceDir).some((name) => name.endsWith('.attempt')), 'no attempt lock supervisedBefore the owner clicks');
  await Promise.all([
    racePage.waitForResponse((response) => response.url().includes('/race-send')),
    racePage.getByRole('button', { name: 'Submit application' }).click() // the owner
  ]);
  await racePage.close(); // the tab closes right after the click, inside the poll window
  const raced = await raceRun;
  assert.equal(raced.result, 'uncertain', raced.message);
  assert.match(raced.message, /No reliable receipt/);
  assert.equal(raceSends, 1, 'the owner click was sent exactly once');
  assert.ok(readdirSync(raceDir).some((name) => name.endsWith('.attempt')), 'the attempt is reserved after a possible send');
  // The same posting can no longer be prepared until the employer record is verified
  const raceRetry = await submitSelected(racePage, { ...raceReq, id: randomUUID() }, raceDir, async () => true, sup(), pdf);
  assert.equal(raceRetry.result, 'uncertain');
  assert.match(raceRetry.message, /previous attempt/i);
  assert.equal(raceSends, 1, 'no duplicate send while an attempt is recorded');
  await racePage.close();

  // 5) An unrelated click ("Confirm email") is never evidence of submission: closing afterwards
  //    sends nothing and leaves no lock, and the posting can still be prepared again.
  const unrelatedDir = mkdtempSync(join(dir, 'supervised-'));
  const unrelatedPage = await ctx.newPage();
  const unrelatedReq = { ...req, id: randomUUID(), url: direct[2] };
  const unrelatedRun = submitSelected(unrelatedPage, unrelatedReq, unrelatedDir, async () => true, sup({ humanWait: 6000 }), pdf);
  await waitUntilReady(unrelatedDir, unrelatedReq.id);
  await unrelatedPage.getByRole('button', { name: 'Confirm email' }).click();
  await unrelatedPage.close();
  const unrelatedClosed = await unrelatedRun;
  assert.equal(unrelatedClosed.result, 'blocked', unrelatedClosed.message);
  assert.match(unrelatedClosed.message, /closed before you submitted/);
  assert.ok(
    !readdirSync(unrelatedDir).some((name) => name.endsWith('.attempt')),
    'an unrelated click never locks the posting'
  );
  const againPage = await ctx.newPage();
  const againReq = { ...req, id: randomUUID(), url: direct[2] };
  const againRun = submitSelected(againPage, againReq, unrelatedDir, async () => true, sup(), pdf);
  await waitUntilReady(unrelatedDir, againReq.id);
  await againPage.getByRole('button', { name: 'Submit application' }).click();
  const again = await againRun;
  assert.equal(again.result, 'confirmed', again.message);
  await againPage.close();

  // 6) A click on the real Submit with no recognised confirmation must reserve the attempt at
  //    timeout: uncertain, never "nothing was sent" with a free retry.
  const timeoutDir = mkdtempSync(join(dir, 'supervised-'));
  const timeoutPage = await ctx.newPage();
  const timeoutReq = { ...req, id: randomUUID(), url: raceUrl };
  const timeoutRun = submitSelected(timeoutPage, timeoutReq, timeoutDir, async () => true, sup({ humanWait: 4000 }), pdf);
  await waitUntilReady(timeoutDir, timeoutReq.id);
  const raceSendsBefore = raceSends;
  await Promise.all([
    timeoutPage.waitForResponse((response) => response.url().includes('/race-send')),
    timeoutPage.getByRole('button', { name: 'Submit application' }).click() // the owner
  ]);
  const timedOut = await timeoutRun;
  assert.equal(timedOut.result, 'uncertain', timedOut.message);
  assert.equal(raceSends, raceSendsBefore + 1, 'the owner click was sent once');
  assert.ok(
    readdirSync(timeoutDir).some((name) => name.endsWith('.attempt')),
    'a click without confirmation reserves the attempt'
  );
  const timeoutRetry = await submitSelected(timeoutPage, { ...timeoutReq, id: randomUUID() }, timeoutDir, async () => true, sup(), pdf);
  assert.equal(timeoutRetry.result, 'uncertain');
  assert.match(timeoutRetry.message, /previous attempt/i);
  assert.equal(raceSends, raceSendsBefore + 1, 'no duplicate send after an uncertain click');
  await timeoutPage.close();

  // 7) When the attempt cannot be recorded (a read-only receipts directory), a confirmation is
  //    reported as uncertain, never confirmed.
  const blockedDir = mkdtempSync(join(dir, 'supervised-'));
  const blockedPage = await ctx.newPage();
  const blockedReq = { ...req, id: randomUUID(), url: direct[0] };
  const blockedRun = submitSelected(blockedPage, blockedReq, blockedDir, async () => true, sup(), pdf);
  await waitUntilReady(blockedDir, blockedReq.id);
  chmodSync(blockedDir, 0o500);
  try {
    await blockedPage.getByRole('button', { name: 'Submit application' }).click();
    const unrecorded = await blockedRun;
    assert.equal(unrecorded.result, 'uncertain', unrecorded.message);
    assert.match(unrecorded.message, /could not be recorded/);
  } finally {
    chmodSync(blockedDir, 0o700);
    await blockedPage.close();
  }
  console.log('Supervised mode: stops at the final button, records only the owner click, cancels cleanly.');

  // ---- LinkedIn "upload resume": the saved resume is picked, never uploaded ----------------------
  const resumeRun = async (step: { url: string; saved: string[] }) => {
    const page = await ctx.newPage();
    page.on('pageerror', (err) => console.error(err.message));
    const lines: string[] = [];
    const logged = console.log;
    console.log = (...args: unknown[]) => void lines.push(args.map(String).join(' '));
    try {
      const selection = { ...req, id: randomUUID(), url: step.url };
      const directory = mkdtempSync(join(dir, 'resume-'));
      const running = submitSelected(
        page,
        selection,
        directory,
        async () => true,
        { preparation: 30000, confirmation: 950, humanWait: 5000 },
        pdf
      );
      return { receipt: await ownerFinish(running, directory, selection.id, page), lines };
    } finally {
      console.log = logged;
      await page.close().catch(() => {});
    }
  };
  const sentBefore = resumeSends;

  // 1) A resume saved under the CV's exact name is picked exactly as before, with no substitution.
  const exact = await resumeRun(resumeSteps[0]);
  assert.equal(exact.receipt.result, 'confirmed', exact.receipt.message);
  assert.equal(resumeSends, sentBefore + 1, 'the exact saved resume lets the application finish');
  assert.deepEqual(
    exact.lines.filter((line) => /saved resume/i.test(line)),
    [],
    'an exact match is never reported as a substitution'
  );

  // 2) A name that differs only in case, spaces and underscores is picked instead of stalling.
  const normalised = await resumeRun(resumeSteps[1]);
  assert.equal(normalised.receipt.result, 'confirmed', normalised.receipt.message);
  assert.equal(resumeSends, sentBefore + 2, 'the normalised name lets the application finish');
  assert.ok(
    normalised.lines.some(
      (line) => /Picked "sample \.pdf"/.test(line) && /case, spaces and underscores/.test(line)
    ),
    'the chosen resume and the reason are logged: ' + normalised.lines.join(' | ')
  );

  // 3) A single saved resume under an unrelated name is picked, and logged as such.
  const onlyOne = await resumeRun(resumeSteps[2]);
  assert.equal(onlyOne.receipt.result, 'confirmed', onlyOne.receipt.message);
  assert.equal(resumeSends, sentBefore + 3, 'the only saved resume lets the application finish');
  assert.ok(
    onlyOne.lines.some((line) => /Picked "Gian Mario Pintus CV\.pdf"/.test(line) && /only resume/.test(line)),
    'the chosen resume and the reason are logged: ' + onlyOne.lines.join(' | ')
  );

  // 4) Several differently named resumes and no match: the run stops with what to change, instead of
  //    waiting out the preparation deadline and blaming the form.
  const started = Date.now();
  const blockedStep = await resumeRun(resumeSteps[3]);
  assert.equal(blockedStep.receipt.result, 'blocked', blockedStep.receipt.message);
  assert.match(blockedStep.receipt.message, /No saved resume on LinkedIn is named "Sample\.pdf"/);
  assert.match(blockedStep.receipt.message, /rename the CV in JobPilot/i);
  assert.match(blockedStep.receipt.message, /save this resume on LinkedIn/i);
  assert.match(blockedStep.receipt.message, /nothing sent/i);
  assert.ok(Date.now() - started < 15000, 'a step that can never advance is reported, not waited out');
  assert.equal(resumeSends, sentBefore + 3, 'nothing is sent when no resume can be chosen');
  console.log(
    'LinkedIn resume step: exact name, normalised name, single saved resume, and a clear stop. ' +
      normalised.lines.concat(onlyOne.lines).join(' | ')
  );
  assert.deepEqual(unexpected, []);
  console.log('No implicit send, duplicate, retry or false Applied status. All traffic intercepted.');

  // ---- Attached mode (CDP): the runner drives the window the owner signed into -------------------
  // A browser started with a debugging port stands in for the window start-browser.command opens.
  // The owner's real Edge and the real profile are never touched: this browser has its own profile
  // directory and this process is the only one talking to it.
  const freePort = () =>
    new Promise<number>((done) => {
      const server = createServer();
      server.listen(0, '127.0.0.1', () => {
        const { port } = server.address() as { port: number };
        server.close(() => done(port));
      });
    });
  const attachPort = await freePort();
  const attachEndpoint = `http://127.0.0.1:${attachPort}`;
  const attachProfile = mkdtempSync(join(tmpdir(), 'attach-browser-'));
  const ownerWindow = spawn(
    chromium.executablePath(),
    [
      '--headless=new',
      // Disposable test browser only. Never let a first-run/keychain dialog
      // block the intercepted desk, or let this process reach the internet.
      '--use-mock-keychain',
      '--password-store=basic',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      `--remote-debugging-port=${attachPort}`,
      `--user-data-dir=${attachProfile}`,
      '--no-first-run',
      'about:blank'
    ],
    { stdio: 'ignore' }
  );
  const receiptsDir = mkdtempSync(join(tmpdir(), 'attach-receipts-'));
  const previousEndpoint = process.env.JOBPILOT_CDP_ENDPOINT;
  const previousProfile = process.env.JOBPILOT_PROFILE;
  try {
    let attached: Awaited<ReturnType<typeof attachToBrowser>> | undefined;
    for (let attempt = 0; attempt < 60 && !attached; attempt += 1) {
      attached = await attachToBrowser(attachEndpoint);
      if (!attached) await new Promise((done) => setTimeout(done, 250));
    }
    assert.ok(attached, 'a browser with a debugging port is attached instead of launched');
    assert.equal(attached.reused, false, 'no JobPilot tab was open, so the runner opens one');

    // The desk page is served by the same fixture bundle the runner uses in its own window.
    const deskContext = attached.context;
    let attachRequests = 0;
    let attachSends = 0;
    await deskContext.route('**/*', (route) => {
      attachRequests += 1;
      const dest = route.request().url();
      if (dest === 'https://gmphub.github.io/jobpilot/')
        return route.fulfill({ contentType: 'text/html', body: '<body><script type="module" src="/fixture.js"></script></body>' });
      if (dest === 'https://gmphub.github.io/fixture.js')
        return route.fulfill({ contentType: 'application/javascript', body: bundle.code });
      if (dest === direct[0])
        return route.fulfill({
          contentType: 'text/html',
          body: `<h1>Learning Designer</h1><p>Fixture Labs</p>
        <form method="post"><label>Full name<input name="name" required></label><input type="email" required><input type="file" name="resume" required>
        <button type="submit">Submit application</button></form>
        <script>document.querySelector('form').onsubmit=e=>{e.preventDefault();fetch('/attach-send',{method:'POST'}).then(()=>document.body.innerHTML='<h2>Thank you for applying!</h2>')}</script>`
        });
      if (new URL(dest).pathname === '/attach-send' && route.request().method() === 'POST') {
        attachSends += 1;
        return route.fulfill({ body: 'ok' });
      }
      return route.abort();
    });

    // The launcher's window opens straight onto JobPilot; the one blank tab it starts from is closed,
    // so what is left is exactly the window the owner works in.
    for (const stray of deskContext.pages()) if (stray !== attached.desk) await stray.close();

    // The owner already has the JobPilot tab open in that window, so the runner must reuse it.
    await attached.desk.goto('https://gmphub.github.io/jobpilot/', { waitUntil: 'domcontentloaded' });

    // The runner starts in attached mode: the desk tab is the one it found in that browser.
    process.env.JOBPILOT_CDP_ENDPOINT = attachEndpoint;
    process.env.JOBPILOT_PROFILE = receiptsDir;
    const lines: string[] = [];
    const log = console.log;
    console.log = (...args: unknown[]) => void lines.push(args.map(String).join(' '));
    let started: Error | undefined;
    try {
      await start();
    } catch (error) {
      started = error as Error;
    } finally {
      console.log = log;
    }
    assert.equal(started, undefined, started?.message);
    assert.ok(
      lines.some((line) => /Attached to your browser window on port/.test(line)),
      'the runner reports that it attached: ' + lines.join(' | ')
    );
    assert.ok(
      lines.some((line) => /Employer forms open as new tabs in this window\./.test(line)),
      'the JobPilot tab already open is reused, not replaced: ' + lines.join(' | ')
    );
    assert.ok(lines.some((line) => /^JobPilot runner ready\./.test(line)), 'the attached runner reaches the ready line');
    assert.ok(attachRequests > 0, 'the attached window really served the desk page');
    const ownerTabs = attached.browser.contexts().flatMap((open) => open.pages());
    assert.equal(ownerTabs.length, 1, 'attached mode opens no window of its own');
    assert.equal(ownerTabs[0].url(), 'https://gmphub.github.io/jobpilot/', 'the JobPilot tab it found is the desk page');

    // An employer form is opened as a new tab in the SAME browser, exactly as the desk bridge does.
    const form = await deskContext.newPage();
    assert.ok(
      attached.browser.contexts().flatMap((open) => open.pages()).includes(form),
      'the form is a tab of the attached browser, not of a window of its own'
    );
    const attachDir = mkdtempSync(join(receiptsDir, 'attach-'));
    const attachReq = { ...req, id: randomUUID(), url: direct[0] };
    const attachRun = submitSelected(
      form,
      attachReq,
      attachDir,
      async () => true,
      { preparation: 9000, confirmation: 950, humanWait: 1500 },
      pdf
    );
    await waitUntilReady(attachDir, attachReq.id);
    const prepared = await attachRun;
    assert.equal(prepared.result, 'blocked', prepared.message);
    assert.match(prepared.message, /not submitted/, 'attached mode fills the form and stops before Submit');
    assert.equal(attachSends, 0, 'no click on the final button');
    assert.ok(
      !readdirSync(attachDir).some((name) => name.endsWith('.attempt')),
      'no attempt is locked before the owner clicks'
    );
    await form.close();

    // The owner's window survives: a fresh CDP session still finds it, so the runner never closed it.
    assert.ok(attached.browser.isConnected(), 'the attached browser is still connected');
    const reopened = await attachToBrowser(attachEndpoint);
    assert.ok(reopened, 'the window the owner signed into is still open and attachable');
    assert.equal(reopened.context.pages().length, 1, 'only the desk tab is left in it');
    await attached.browser.close();
  } finally {
    if (previousEndpoint === undefined) delete process.env.JOBPILOT_CDP_ENDPOINT;
    else process.env.JOBPILOT_CDP_ENDPOINT = previousEndpoint;
    if (previousProfile === undefined) delete process.env.JOBPILOT_PROFILE;
    else process.env.JOBPILOT_PROFILE = previousProfile;
    // Chromium can still be flushing its Network directory after kill() returns.
    if (ownerWindow.exitCode === null && ownerWindow.signalCode === null) {
      await new Promise<void>(done => {
        const force = setTimeout(() => ownerWindow.kill('SIGKILL'), 5000);
        ownerWindow.once('exit', () => { clearTimeout(force); done(); });
        ownerWindow.kill('SIGTERM');
      });
    }
    await rm(attachProfile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    rmSync(receiptsDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
  console.log('Attached mode: one window, forms as new tabs, stops at Submit, and the window stays open.');
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
