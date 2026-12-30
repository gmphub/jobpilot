import { chromium } from 'playwright';
import { build } from 'vite';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { connectDesk } from '../runner/selected.mts';
import { jobIdFromUrl } from '../runner/jobpilot-apply-url.mts';

// End-to-end fixture: one job card in the Feed -> Apply page -> the runner URL scheme ->
// the real desk bridge (connectDesk) opens the employer form in a new tab -> the real
// submitSelected fills a two-step Lever form, attaches the tailored PDF CV the owner approved
// before the runner handoff, stops at the final button with a `ready` receipt, and only the
// owner's own Submit click sends it.
// Every network destination is intercepted; no real employer is ever contacted.

const previousAutoSubmit = process.env.JOBPILOT_AUTO_SUBMIT;
delete process.env.JOBPILOT_AUTO_SUBMIT; // supervised mode: the runner never clicks Submit.

const origin = 'https://gmphub.github.io';
const jobId = 'fixture:learning-designer';
const draftId = 'application:' + jobId;
const feedUrl = origin + '/jobpilot/feed';
const employerUrl = 'https://jobs.lever.co/fixturelabs/abc123/apply';
const submitEndpoint = 'https://jobs.lever.co/e2e-submit';
const expectedEmail = 'person@fixturelabs.org';
const expectedName = 'Test Person';
const expectedLocation = 'Sennori, Italy';
const expectedLinkedIn = 'https://linkedin.com/in/fixture';
const expectedPortfolio = 'https://design-studio.org/portfolio';
// Tailored PDF name computed by src/lib/tailoredCv.ts for this CV profile, category and company.
// The owner approves this exact PDF before the runner handoff, and the reload below must keep
// that approval: an approval is bound to the file's SHA-256, not to a promise.
const expectedCvName = 'Test_Person_LearningExperience_Fixture_Labs.pdf';

const result = await build({
  configFile: false,
  logLevel: 'error',
  plugins: [
    {
      name: 'test-apply-e2e',
      resolveId(id) {
        if (id === 'fixture') return id;
      },
      load(id) {
        if (id !== 'fixture') return;
        return `
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {BrowserRouter,Routes,Route} from 'react-router-dom';
    import {useStore} from './src/store/useStore';
    import {Feed} from './src/pages/Feed';
    import {ApplicationAssistant} from './src/pages/ApplicationAssistant';
    const h=React.createElement;
    window.__jobPilotRunnerLaunches=[];
    const jobId=${JSON.stringify(jobId)};
    const draftId=${JSON.stringify(draftId)};
    const employerUrl=${JSON.stringify(employerUrl)};
    const baseProfile=useStore.getState().profile;
    // Portfolio is intentionally not overridden: the store re-normalises it to its current links on
    // every hydration, so a fixture-only value would change the tailored content key at the reload
    // and invalidate the approval by design. The draft answer below still carries the test value.
    const profile={
      ...baseProfile,
      name:${JSON.stringify(expectedName)},
      email:${JSON.stringify(expectedEmail)},
      phone:'+39 123 456 7890',
      location:${JSON.stringify(expectedLocation)},
      linkedin:${JSON.stringify(expectedLinkedIn)}
    };
    const cv={
      id:'cv-fixture',
      label:'Test Person — LXD CV',
      category:'lxd',
      fileName:'Test_Person_CV.pdf',
      mimeType:'application/pdf',
      size:32,
      source:'upload',
      isMaster:true,
      localDataUrl:'data:application/pdf;base64,'+btoa('%PDF-1.4 fixture resume bytes '+ 'x'.repeat(240)),
      profile,
      active:true,
      defaultForCategories:['lxd','general'],
      createdAt:'2026-12-18T09:00:00.000Z',
      updatedAt:'2026-12-18T09:00:00.000Z'
    };
    const answer=(id,label,value,sensitive=false)=>({id,label,value,source:'profile',confidence:'high',sensitive,requiresApproval:true,approved:false});
    const draft={
      id:draftId,
      jobId,
      cvAssetId:'cv-fixture',
      state:'ready-for-approval',
      decision:{selectedCvId:'cv-fixture',selectedCoverLetterId:'cl-general',ruleScore:1,fallback:false,reasons:[],warnings:[]},
      ats:'lever',
      uploads:[],
      answers:[
        answer('name','Full name',${JSON.stringify(expectedName)}),
        answer('email','Email',${JSON.stringify(expectedEmail)},true),
        answer('phone','Phone','+39 123 456 7890',true),
        answer('location','Current location',${JSON.stringify(expectedLocation)},true),
        answer('linkedin','LinkedIn',${JSON.stringify(expectedLinkedIn)}),
        answer('portfolio','Portfolio / Website',${JSON.stringify(expectedPortfolio)})
      ],
      checks:[{key:'location',label:'Location eligibility',status:'pass',detail:'Worldwide remote scope is compatible with the current search.',required:false}],
      blockers:[],
      warnings:[],
      evidence:[],
      selectedReason:'Learning Experience Design CV selected for this Learning Designer role.',
      createdAt:'2026-12-18T09:00:00.000Z',
      updatedAt:'2026-12-18T09:00:00.000Z'
    };
    const job={
      id:jobId,
      source:'Jobicy',
      externalId:jobId,
      title:'Learning Designer',
      company:'Fixture Labs',
      location:'Remote (Europe)',
      remoteScope:'worldwide',
      remoteEvidence:'Open to candidates worldwide.',
      url:'https://jobicy.com/jobs/fixture-learning-designer',
      description:'<p>Fixture Labs is hiring a Learning Designer for adult learning programmes. Apply for this Learning Designer role directly: <a href="'+employerUrl+'">Learning Designer at Fixture Labs</a>.</p>',
      tags:[],
      active:true,
      postedAt:'2026-12-18T10:00:00.000Z',
      fetchedAt:'2026-12-18T10:00:00.000Z',
      status:'new',
      applicationDraftId:draftId,
      score:{total:92,verdict:'Strong match',components:[],matchedKeywords:[],missingKeywords:[]},
      timeline:[],
      contacts:[],
      notes:'',
      research:''
    };
    const settings={...useStore.getState().settings,minScore:40,attachTailoredCv:true};
    // Seed only on the first load. The runner handoff reloads this page, and a real reload keeps
    // the persisted workspace - including the owner's tailored-CV approval (applicationDrafts is
    // in the persist partialize). Re-seeding the drafts map on every load was what cleared the
    // approval mid-test; test-selected.mts uses the same guard for its reload assertion.
    if(!useStore.getState().jobs.length)useStore.setState({
      profile,
      jobs:[job],
      cvs:[cv],
      applicationDrafts:{[draftId]:draft},
      settings,
      irrelevantFeedback:[],
      deletedJobIds:[],
      deletedCvIds:[]
    });
    window.store=useStore;
    window.__jobPilotWorkspaceHydrated=true;
    createRoot(document.getElementById('root')).render(
      h(BrowserRouter,{basename:'/jobpilot'},h(Routes,null,
        h(Route,{path:'/feed',element:h(Feed)}),
        h(Route,{path:'/apply/:id',element:h(ApplicationAssistant)}),
        h(Route,{path:'*',element:h(Feed)})
      ))
    );
  `;
      }
    }
  ],
  build: { write: false, rollupOptions: { input: 'fixture', output: { codeSplitting: false } } }
});
const outputs = (Array.isArray(result) ? result[0] : result).output;
const bundle = outputs.find((x) => x.type === 'chunk' && x.isEntry);
assert.ok(bundle, 'fixture bundle built');
// The tailored-CV review audits a real PDF through pdfjs, whose worker is an emitted asset.
// Without serving it the review stays in its error state and no approval can ever be made.
const pdfWorker = outputs.find((x) => x.type === 'asset' && String(x.fileName).includes('pdf.worker'));
assert.ok(pdfWorker, 'pdfjs worker asset emitted by the fixture build');

const fixtureHtml = `<!doctype html>
<html><head><title>Learning Designer | Fixture Labs</title></head>
<body>
<h1>Learning Designer</h1><p>Fixture Labs</p>
<main id="application">
  <h2>Contact information</h2>
  <label>Email<input type="email" name="email" required></label>
  <button type="button" id="continue">Continue</button>
</main>
<script>
window.__fixtureEvents = [];
window.__fixtureStep = 1;
const expectedEmail = ${JSON.stringify(expectedEmail)};
document.getElementById('continue').addEventListener('click', () => {
  const email = document.querySelector('[name=email]').value;
  window.__fixtureEvents.push({ step: 1, action: 'continue', email });
  if (email !== expectedEmail) return;
  window.__fixtureStep = 2;
  document.getElementById('application').innerHTML =
    '<h2>Personal details</h2>' +
    '<form method="post" id="application-form">' +
      '<label>Full name<input name="name" required></label>' +
      '<label>Email<input type="email" name="email" required value="' + email + '"></label>' +
      '<label>Current location<input name="location" required></label>' +
      '<label>LinkedIn URL<input name="linkedin" required></label>' +
      '<label>Portfolio URL<input name="portfolio" required></label>' +
      '<label>Resume<input type="file" name="resume" required accept="application/pdf,.pdf"></label>' +
      '<button type="submit">Submit application</button>' +
    '</form>';
  const form = document.getElementById('application-form');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const fields = form.elements;
    const resume = fields.resume.files[0];
    let pdfHeader = '';
    let pdfBytes = 0;
    if (resume) {
      const bytes = new Uint8Array(await resume.arrayBuffer());
      pdfBytes = bytes.length;
      pdfHeader = String.fromCharCode(...bytes.slice(0, 5));
    }
    const payload = {
      name: fields.name.value,
      email: fields.email.value,
      location: fields.location.value,
      linkedin: fields.linkedin.value,
      portfolio: fields.portfolio.value,
      resumeName: resume ? resume.name : '',
      resumeSize: resume ? resume.size : 0,
      pdfBytes,
      pdfHeader
    };
    window.__fixtureEvents.push({ step: 2, action: 'submit', payload });
    await fetch('/e2e-submit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    document.getElementById('application').innerHTML = '<h2>Application submitted</h2>';
  });
});
</script>
</body></html>`;

const dir = mkdtempSync(join(tmpdir(), 'apply-e2e-'));
const receiptsDir = join(dir, 'receipts');
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  ctx.setDefaultTimeout(10000);
  // tsx/esbuild keepNames adds a `__name(...)` helper inside evaluated callbacks; expose it in the page.
  await ctx.addInitScript(() => {
    (window as unknown as { __name?: unknown }).__name = (fn: unknown) => fn;
  });
  const submissions: Array<Record<string, unknown>> = [];
  const unexpected: string[] = [];
  await ctx.route('**/*', (route) => {
    const request = route.request();
    const dest = request.url();
    if (dest === origin + '/jobpilot' || dest.startsWith(origin + '/jobpilot/'))
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html><head><style>' + readFileSync("src/styles/global.css","utf8") + '</style></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>'
      });
    if (dest === origin + '/fixture.js')
      return route.fulfill({ contentType: 'application/javascript', body: bundle.code });
    if (pdfWorker && dest.endsWith('/' + pdfWorker.fileName))
      return route.fulfill({ contentType: 'application/javascript', body: Buffer.from(pdfWorker.source as Uint8Array | string) });
    if (dest === employerUrl) return route.fulfill({ contentType: 'text/html', body: fixtureHtml });
    if (dest === submitEndpoint && request.method() === 'POST') {
      submissions.push(request.postDataJSON() as Record<string, unknown>);
      return route.fulfill({ contentType: 'application/json', body: '{"ok":true}' });
    }
    // The real web page polls the local Runner status channel. This fixture has no
    // Runner process, so answer pending/not-found locally rather than treating the
    // expected loopback probe as an unexpected third-party network request.
    if (dest.startsWith('http://127.0.0.1:32177/jobpilot-runner/status?') && request.method() === 'GET')
      return route.fulfill({ status: 404, contentType: 'application/json', body: '{"state":"pending"}' });
    unexpected.push(`${request.method()} ${dest}`);
    return route.abort();
  });

  const desk = await ctx.newPage();
  desk.on('pageerror', (error) => console.error('desk pageerror:', error.message));

  // 1. Feed: selecting a role keeps the user on the feed and renders the right-hand review pane.
  await desk.goto(feedUrl, { waitUntil: 'domcontentloaded' });
  const row = desk.locator(`[data-job-id="${jobId}"]`);
  await row.waitFor();
  await desk.keyboard.press('Tab');
  assert.ok(await desk.locator(':focus').isVisible(), 'Tab reaches a visible control in the rendered feed');
  await row.click();
  assert.match(await row.innerText(), /Learning Designer/);
  assert.match(await row.innerText(), /Fixture Labs/);
  const aside = desk.locator('.feed-aside');
  await aside.getByText('FULL JOB DESCRIPTION').waitFor();
  assert.match(await aside.innerText(), /adult learning programmes/);
  assert.equal(await aside.getByRole('button', { name: /Not relevant/i }).count(), 1,
    'Not Relevant is available in the right-hand pane without opening another page');
  const paneBox = await aside.boundingBox();
  const rowBox = await row.boundingBox();
  assert.ok(paneBox && rowBox && paneBox.x >= rowBox.x + rowBox.width, 'desktop review is beside the row');
  const applyLink = aside.getByRole('link', { name: /Apply/ });
  assert.equal(await applyLink.getAttribute('href'), employerUrl,
    'Feed Apply opens the original public job posting, not an internal JobPilot capture route');
  const artifactDir = join(process.cwd(), 'artifacts');
  mkdirSync(artifactDir, { recursive: true });
  await desk.screenshot({ path: join(artifactDir, 'jobpilot-feed-right-pane.png'), fullPage: true });
  await aside.getByRole('button', { name: /Not relevant/i }).click();
  await aside.getByRole('menuitem', { name: /Not my role/ }).waitFor();
  await desk.screenshot({ path: join(artifactDir, 'jobpilot-reasons.png'), fullPage: true });
  await desk.keyboard.press('Escape');
  const [postingPage] = await Promise.all([
    ctx.waitForEvent('page', { timeout: 10000 }),
    applyLink.click()
  ]);
  await postingPage.waitForLoadState('domcontentloaded');
  assert.equal(postingPage.url(), employerUrl);
  await postingPage.getByRole('heading', { name: 'Learning Designer' }).waitFor();
  await postingPage.close();

  // The existing supervised runner path is exercised independently of the feed's direct employer link.

  await row.getByRole('button', { name: 'Prepare application', exact: true }).click();
  await desk.waitForURL((url) => url.pathname === '/jobpilot/apply/' + encodeURIComponent(jobId));
  const section = desk.locator('section[aria-label="Selected application"]');
  await section.waitFor();
  const fieldResult = await desk.evaluate((id) => {
    const report = (role: string) => !window.dispatchEvent(new CustomEvent('jobpilot:field-report', {
      cancelable: true, detail: JSON.stringify({role, host:'employer.test', required:1, fields:[
        {key:'phone',state:'filled'}, {key:'email',state:'existing'}, {key:'name',state:'review'}
      ]})
    }));
    return [report('wrong-job'), report(id)];
  },jobId);
  assert.deepEqual(fieldResult,[false,true]);
  const fieldPanel = desk.getByRole('region',{name:'Extension report'});
  await fieldPanel.getByText('Phone · Filled').waitFor();
  assert.match(await fieldPanel.innerText(), /Email · Already entered/);
  assert.match(await fieldPanel.innerText(), /Full name · Check manually/);
  assert.equal(await desk.getByRole('link',{name:'View Pipeline'}).count(),0);

  assert.equal(await section.getAttribute('data-runner-availability'), 'ready');
  // The verified employer link was discovered safely from the listing description; the source URL stays untouched.
  assert.equal(await section.getByRole('link', { name: 'Open employer form' }).getAttribute('href'), employerUrl);

  const body = await desk.locator('body').innerText();
  assert.match(body, /The runner opens in your Edge window\./);
  assert.ok(!/Not connected\. Start the runner/.test(body), 'the old connection paragraph is gone');

  // The owner reviews the exact tailored PDF and approves it before the runner is armed.
  await desk.locator('[data-tailored-approve]').waitFor();
  await desk.locator('[data-tailored-approve]').click();
  await desk.locator('[data-tailored-approved="true"]').waitFor();
  await desk.screenshot({ path: join(artifactDir, 'jobpilot-application-review.png'), fullPage: true, animations: 'disabled' });
  await desk.evaluate(id => window.dispatchEvent(new CustomEvent('jobpilot:field-report', {
    cancelable:true, detail:JSON.stringify({role:id,host:'step2.test',required:0,fields:[{key:'email',state:'filled',value:'PRIVATE_VALUE'},{key:'username',state:'filled'}]})
  })),jobId);
  await fieldPanel.getByText('Previous checks (1)').click();
  assert.match(await fieldPanel.innerText(), /Phone · Filled/);
  assert.match(await fieldPanel.innerText(), /Email · Filled/);
  assert.match(await fieldPanel.innerText(), /Username · Filled/);
  assert.doesNotMatch(await fieldPanel.innerText(), /PRIVATE_VALUE/);
  await fieldPanel.getByRole('button',{name:'Clear checks'}).click();
  await fieldPanel.getByText(/Keep this tab open/).waitFor();
  assert.equal(await fieldPanel.locator('li').count(),0);
  const approvedSha = await desk.evaluate(
    (id) => (window as any).store.getState().applicationDrafts[id]?.tailoredApproval?.sha256,
    draftId
  );
  assert.match(approvedSha ?? '', /^[a-f0-9]{64}$/, 'the approval records the SHA-256 of the reviewed PDF');

  // 2. Without the runner connected, a trusted click on Apply hands over the jobpilot-runner:// URL.
  const applyButton = desk.locator('button[data-jobpilot-send]');
  await applyButton.waitFor();
  assert.equal(await applyButton.isEnabled(), true);
  assert.equal((await applyButton.innerText()).trim(), 'Apply');
  await applyButton.click();
  await desk.waitForFunction(() => (window as any).__jobPilotRunnerLaunches?.length === 1);
  const launches = await desk.evaluate(() => window.__jobPilotRunnerLaunches ?? []);
  assert.equal(launches.length, 1, 'one trusted click launches exactly once');
  const launch = new URL(launches[0]);
  assert.equal(launch.protocol, 'jobpilot-runner:');
  assert.equal(launch.searchParams.get('job'), jobId, 'the launch URL identifies the exact job');
  assert.ok(launch.searchParams.get('nonce'), 'the launch URL carries a one-time handoff nonce');
  assert.equal(jobIdFromUrl(launches[0]), jobId, 'the scheme URL decodes to the exact job id');
  assert.equal(new URL(desk.url()).pathname, '/jobpilot/apply/' + encodeURIComponent(jobId), 'the launch hook kept the desk page in place');

  // 3. Runner handoff: connect the real desk bridge (what the scheme handler attaches to), reload the
  //    desk as the runner does, and let the trusted Apply click drive the real send() path.
  await connectDesk(desk, receiptsDir);
  await desk.reload({ waitUntil: 'domcontentloaded' });
  await desk.locator('section[aria-label="Selected application"]').waitFor();
  // Approval is persisted with the draft: a reload may not silently discard it (or the runner
  // would be armed with a file the owner never approved).
  assert.equal(
    await desk.evaluate((id) => (window as any).store.getState().applicationDrafts[id]?.tailoredApproval?.sha256, draftId),
    approvedSha,
    'the owner approval survives the runner reload'
  );
  assert.equal(await desk.evaluate(() => typeof window.jobPilotSend), 'function', 'desk bridge bound window.jobPilotSend');
  assert.equal(await desk.locator('section[aria-label="Selected application"]').getAttribute('data-runner-availability'), 'ready');
  const connectedApply = desk.locator('button[data-jobpilot-send]');
  const [formPage] = await Promise.all([ctx.waitForEvent('page', { timeout: 20_000 }), connectedApply.click()]);
  formPage.on('pageerror', (error) => console.error('form pageerror:', error.message));

  // The attempt id is the pending marker React keeps for the whole run; its receipt file starts as blocked
  // and becomes `ready` the moment the runner stops at the final Submit button.
  await desk.locator('[data-pending-send]').waitFor({ state: 'attached' });
  const attemptId = await desk.locator('[data-pending-send]').getAttribute('data-pending-send');
  assert.match(attemptId ?? '', /^[a-f0-9-]{36}$/);
  const receiptPath = join(receiptsDir, attemptId + '.json');
  const waitForReceipt = async (result: string, timeoutMs: number) => {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (existsSync(receiptPath)) {
        try {
          const receipt = JSON.parse(readFileSync(receiptPath, 'utf8'));
          if (receipt.result === result) return receipt;
        } catch {
          /* partially written receipt: retry */
        }
      }
      await new Promise((done) => setTimeout(done, 100));
    }
    return undefined;
  };
  const ready = await waitForReceipt('ready', 25000);
  assert.ok(ready, 'the runner wrote a ready receipt after reaching the final review step');
  assert.equal(ready.url, employerUrl);
  assert.match(ready.message, /Ready\. Switch to the Edge window, review the filled form, then click Submit yourself\./);

  // 4. Final review: two steps walked, fields filled, CV attached, nothing submitted yet, button highlighted.
  assert.equal(submissions.length, 0, 'the runner must not submit the form');
  assert.equal(formPage.isClosed(), false, 'the form stays open for the owner to review');
  assert.ok(!readdirSync(receiptsDir).some((name) => name.endsWith('.attempt')), 'no attempt lock before the owner clicks');
  const form = await formPage.evaluate(async () => {
    const formEl = document.querySelector<HTMLFormElement>('#application-form');
    if (!formEl) return undefined;
    const input = (name: string) => (formEl.elements.namedItem(name) as HTMLInputElement).value;
    const resumeInput = formEl.elements.namedItem('resume') as HTMLInputElement;
    const resume = resumeInput.files?.[0];
    const bytes = resume ? new Uint8Array(await resume.arrayBuffer()) : new Uint8Array();
    return {
      step: (window as any).__fixtureStep,
      events: (window as any).__fixtureEvents,
      name: input('name'),
      email: input('email'),
      location: input('location'),
      linkedin: input('linkedin'),
      portfolio: input('portfolio'),
      resumeName: resume?.name ?? '',
      resumeSize: resume?.size ?? 0,
      resumeHeader: String.fromCharCode(...bytes.slice(0, 5))
    };
  });
  assert.ok(form, 'the second form step is rendered');
  assert.equal(form.step, 2, 'the Continue step advanced to the personal-details step');
  assert.deepEqual(form.events.filter((event: any) => event.action === 'continue'), [
    { step: 1, action: 'continue', email: expectedEmail }
  ]);
  assert.equal(form.name, expectedName);
  assert.equal(form.email, expectedEmail);
  assert.equal(form.location, expectedLocation);
  assert.equal(form.linkedin, expectedLinkedIn);
  assert.equal(form.portfolio, expectedPortfolio);
  assert.equal(form.resumeName, expectedCvName, 'the tailored CV PDF is attached under its own name');
  assert.equal(form.resumeHeader, '%PDF-', 'the attached CV is a PDF');
  assert.ok(form.resumeSize > 100, 'the attached tailored CV has real PDF bytes');
  const deskStateBeforeClick = await desk.evaluate(() => {
    const state = (window as any).store.getState();
    const job = state.jobs[0];
    const draft = state.applicationDrafts[job.applicationDraftId];
    return { status: job.status, draftState: draft.state, attemptStatus: draft.sendAttempt?.status };
  });
  assert.equal(deskStateBeforeClick.status, 'new', 'job is not marked applied before the owner submits');
  assert.notEqual(deskStateBeforeClick.draftState, 'confirmed');
  assert.equal(deskStateBeforeClick.attemptStatus, 'pending');
  const submitButton = formPage.getByRole('button', { name: 'Submit application' });
  assert.equal(await submitButton.isEnabled(), true);
  const outline = await submitButton.evaluate((el) => {
    const style = (el as HTMLElement).style;
    return { inline: style.outline, computedColor: getComputedStyle(el).outlineColor };
  });
  assert.match(outline.inline, /solid/, 'the final Submit button is outlined for the owner');
  assert.equal(outline.computedColor, 'rgb(22, 163, 74)', 'the outline is the green review highlight');

  await formPage.screenshot({ path: join(artifactDir, 'jobpilot-final-review.png'), fullPage: true });
  // 5. The owner clicks Submit themselves: one POST with the filled fields and PDF bytes, then confirmation.
  await submitButton.click();
  await desk.getByRole('link', { name: 'View Pipeline' }).waitFor({ timeout: 15000 });
  await formPage.waitForEvent('close', { timeout: 5000 }).catch(() => undefined);
  assert.equal(submissions.length, 1, 'exactly the owner click submitted the application once');
  const submitted = submissions[0];
  assert.equal(submitted.name, expectedName);
  assert.equal(submitted.email, expectedEmail);
  assert.equal(submitted.location, expectedLocation);
  assert.equal(submitted.linkedin, expectedLinkedIn);
  assert.equal(submitted.portfolio, expectedPortfolio);
  assert.equal(submitted.resumeName, expectedCvName);
  assert.equal(submitted.pdfHeader, '%PDF-');
  assert.equal(submitted.pdfBytes, submitted.resumeSize, 'the full attached PDF reached the employer form handler');
  assert.equal(submitted.pdfBytes, form.resumeSize);
  assert.ok(Number(submitted.pdfBytes) > 100);

  const confirmed = await waitForReceipt('confirmed', 8000);
  assert.ok(confirmed, 'the confirmed receipt was recorded');
  assert.equal(confirmed.message, 'Confirmed · Application submitted');
  assert.ok(readdirSync(receiptsDir).some((name) => name.endsWith('.attempt')), 'the attempt lock is recorded once a submission happened');

  const settled = await desk.evaluate(() => {
    const state = (window as any).store.getState();
    const job = state.jobs[0];
    const draft = state.applicationDrafts[job.applicationDraftId];
    return {
      status: job.status,
      draftState: draft.state,
      attemptStatus: draft.sendAttempt?.status,
      attemptMessage: draft.sendAttempt?.message,
      applicationUrl: job.applicationUrl,
      followUp: Boolean(job.followUpAt),
      launchCount: ((window as any).__jobPilotRunnerLaunches ?? []).length,
      text: document.querySelector('section[aria-label="Selected application"]')?.textContent ?? ''
    };
  });
  assert.equal(settled.status, 'applied');
  assert.equal(settled.draftState, 'confirmed');
  assert.equal(settled.attemptStatus, 'confirmed');
  assert.equal(settled.attemptMessage, 'Confirmed · Application submitted');
  assert.equal(settled.applicationUrl, employerUrl);
  assert.equal(settled.followUp, true);
  assert.equal(settled.launchCount, 0, 'connected Apply used the desk binding, not another scheme launch');
  assert.match(settled.text, /View Pipeline/);

  assert.deepEqual(unexpected, [], 'no un-intercepted network traffic');
  console.log(
    'Apply-to-final-review e2e passed: job card -> Apply page -> jobpilot-runner:// launch -> desk bridge -> ' +
      'two-step Lever form filled -> approved tailored CV PDF attached -> ready receipt, no lock, green Submit outline -> ' +
      'owner click -> one POST with all fields and PDF -> confirmed receipt + Applied job.'
  );
} finally {
  await browser.close();
  if (previousAutoSubmit === undefined) delete process.env.JOBPILOT_AUTO_SUBMIT;
  else process.env.JOBPILOT_AUTO_SUBMIT = previousAutoSubmit;
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
