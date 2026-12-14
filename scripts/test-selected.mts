import { chromium } from 'playwright';
import { build } from 'vite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { connectDesk, submitSelected } from '../runner/selected.mts';
import { randomUUID } from 'node:crypto';
import { posting } from '../src/lib/posting';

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
    const cv={id:'cv',fileName:'Sample.pdf',label:'Sample.pdf',active:true,defaultForCategories:[],category:'lxd',profile:useStore.getState().profile};
    const draft={id:'application:test',jobId:'test',cvAssetId:'cv',state:'ready-for-approval',decision:{reasons:[],ruleScore:1},ats:'generic',uploads:[],answers:[{id:'name',label:'Name',value:'Test Person',approved:true},{id:'email',label:'Email',value:'person@fixture.invalid',approved:true}],checks:[{key:'location',required:true,status:'pass'}],blockers:[],warnings:[],evidence:[]};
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
  let clicks = 0,
    confirm = true;
  const direct = [
    'https://jobs.lever.co/fixture/abc/apply',
    'https://job-boards.greenhouse.io/fixture/jobs/123',
    'https://jobs.ashbyhq.com/fixture/abc/application'
  ];
  let directSends = 0;
  const unexpected: string[] = [];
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
      <dialog aria-label="Apply to Fixture Labs">Apply to Fixture Labs<p>1/2 pages</p><p>Contact info</p><input type="email"><button type="button" id="next">Review</button></dialog>
      <script>
      const d=document.querySelector('dialog');
      document.getElementById('next').onclick=()=>{
        if(d.querySelector('input').value!=='person@fixture.invalid')return;
        d.innerHTML='Apply to Fixture Labs<p>2/2 pages</p><p>Review your application</p><p>Test Person</p><p>person@fixture.invalid</p><p>Sample.pdf</p><button>Submit application</button>';
        d.querySelector('button').onclick=()=>{fetch('/test-send',{method:'POST'}).then(()=>d.innerHTML='${confirm ? 'Application submitted' : 'Waiting for receipt'}')};
      }
      </script>`
      });
    if (dest === 'https://www.linkedin.com/test-send' && route.request().method() === 'POST') {
      clicks++;
      return route.fulfill({ body: 'ok' });
    }
    if (direct.includes(dest))
      return route.fulfill({
        contentType: 'text/html',
        body: `<h1>Learning Designer</h1><p>Fixture Labs</p>
      <form><label>Full name<input name="name" required></label><input type="email" required><input type="file" name="resume" required>
      <button type="submit">Submit application</button></form>
      <script>document.querySelector('form').onsubmit=e=>{e.preventDefault();fetch('/direct-send',{method:'POST'}).then(()=>document.body.innerHTML='<h2>Thank you for applying!</h2>')}</script>`
      });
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
  const send = desk.getByRole('button', { name: 'Select & submit' });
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
  await send.click();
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
    email: 'person@fixture.invalid',
    phone: ''
  };
  const page = await ctx.newPage();
  const run = (directory: string) =>
    submitSelected(page, req, directory, async () => true, { preparation: 9000, confirmation: 950 });
  assert.equal((await run(dir)).result, 'uncertain');
  assert.equal(clicks, 1);
  confirm = false;
  const other = mkdtempSync(join(dir, 'second-'));
  const uncertain = await run(other);
  assert.equal(uncertain.result, 'uncertain');
  assert.equal(clicks, 2);
  assert.equal((await run(other)).result, 'uncertain');
  assert.equal(clicks, 2);
  await desk.evaluate((receipt) => {
    const store = (window as any).store;
    const s = store.getState();
    store.setState({
      jobs: [{ ...s.jobs[0], status: 'saved', timeline: [], followUpAt: undefined, applicationUrl: undefined }]
    });
    s.updateApplicationDraft(receipt.draftId, {
      state: 'approved',
      sendAttempt: { id: receipt.id, url: receipt.url, status: 'pending' }
    });
    s.recordReceipt(receipt);
  }, uncertain);
  assert.deepEqual(await state(), ['saved', 'submission-uncertain', 0, false]);
  assert.equal(posting(url + '?currentJobId=999'), undefined);
  assert.equal(posting('https://www.linkedin.com.evil.invalid/jobs/view/123/'), undefined);
  assert.equal(posting(url + '?trk=other')?.key, posting(url)?.key);
  for (const target of direct) {
    const result = await submitSelected(
      page,
      { ...req, id: randomUUID(), url: target },
      dir,
      async () => true,
      { preparation: 6000, confirmation: 1800 },
      async () => Buffer.from('%PDF-1.4 fixture').toString('base64')
    );
    assert.equal(result.result, 'confirmed', target + ' ' + result.message);
  }
  assert.equal(directSends, 3);
  assert.equal(
    (await submitSelected(page, { ...req, company: 'Rise Data Labs' }, dir, async () => true)).result,
    'blocked'
  );
  const cancelled = await submitSelected(
    page, { ...req, url: direct[0] }, other, async () => false,
    { preparation: 6000, confirmation: 1800 },
    async () => Buffer.from('%PDF-1.4 fixture').toString('base64')
  );
  assert.equal(cancelled.result, 'blocked');
  assert.match(cancelled.message, /Posting changed or interview detected/);
  assert.equal(directSends, 3);
  assert.deepEqual(unexpected, []);
  console.log('No implicit send, duplicate, retry or false Applied status. All traffic intercepted.');
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
