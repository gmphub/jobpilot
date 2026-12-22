import { chromium } from 'playwright';
import { build } from 'vite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

// One click on Apply in a browser WITHOUT the runner connected must hand the jobpilot-runner://
// URL to the operating system instead of doing nothing. The `__jobPilotRunnerLaunches` hook
// intercepts the navigation, so this test never leaves the page and never needs the runner.
// The click that triggers the launch must be a TRUSTED click, exactly like the owner's.

const home = 'https://gmphub.github.io/jobpilot/apply/test';
const url = 'https://www.linkedin.com/jobs/view/123456/';
const result = await build({
  configFile: false,
  logLevel: 'error',
  plugins: [
    {
      name: 'test-runner-launch',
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
    const h=React.createElement;
    window.__jobPilotRunnerLaunches=[];
    const job={id:'test',title:'Learning Designer',company:'Fixture Labs',url:'${url}',status:'saved',timeline:[],description:'',location:'Remote',tags:[],applicationDraftId:'application:test',remoteScope:'worldwide',score:{total:90}};
    const cv={id:'cv',fileName:'Sample.pdf',label:'Sample.pdf',mimeType:'application/pdf',localDataUrl:'data:application/pdf;base64,JVBERi0xLjQ=',active:true,defaultForCategories:[],category:'lxd',profile:useStore.getState().profile};
    const draft={id:'application:test',jobId:'test',cvAssetId:'cv',state:'ready-for-approval',decision:{reasons:[],ruleScore:1},ats:'generic',uploads:[],answers:[{id:'name',label:'Name',value:'Test Person',approved:true},{id:'email',label:'Email',value:'person@fixturelabs.org',approved:true}],checks:[{key:'location',required:true,status:'pass'}],blockers:[],warnings:[],evidence:[]};
    if(!useStore.getState().jobs.length)useStore.setState({jobs:[job],cvs:[cv],applicationDrafts:{[draft.id]:draft}});
    window.store=useStore;
    createRoot(document.body).render(h(MemoryRouter,{initialEntries:['/apply/test']},h(Routes,null,
      h(Route,{path:'/apply/:id',element:h(ApplicationAssistant)}))));
  `;
      }
    }
  ],
  build: { write: false, rollupOptions: { input: 'fixture', output: { codeSplitting: false } } }
});
const bundle = (Array.isArray(result) ? result[0] : result).output.find((x) => x.type === 'chunk' && x.isEntry);
assert.ok(bundle);
const dir = mkdtempSync(join(tmpdir(), 'runner-launch-test-'));
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  ctx.setDefaultTimeout(7500);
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
    unexpected.push(new URL(dest).host);
    return route.abort();
  });
  const desk = await ctx.newPage();
  desk.on('pageerror', (err) => console.error(err.message));
  await desk.goto(home);
  const send = desk.getByRole('button', { name: 'Apply' });
  await send.waitFor();
  assert.ok(await send.isEnabled(), 'Apply must be clickable without the runner connected');
  const body = await desk.locator('body').innerText();
  assert.ok(!/Not connected\. Start the runner/.test(body), 'the long connection instructions are gone');
  assert.ok(/Runner not connected in this window\./.test(body), 'the truthful disconnected state is shown');
  assert.ok(/Automation does not start until the runner is attached\./.test(body), 'the no-automation promise is explicit');
  const card = desk.locator('section[aria-label="Selected application"]');
  assert.equal(await card.getAttribute('data-runner-availability'), 'ready', 'the card reports the runner availability state');
  const launchLine = desk.locator('[data-runner-availability="launch"]');
  assert.equal(
    (await launchLine.innerText()).trim(),
    'The runner opens in your Edge window.',
    'the launch availability detail is shown'
  );
  assert.match(body, /runner\/install-runner-app\.command/, 'the one-time runner install hint is shown');

  // A programmatic click is NOT trusted: it must never trigger the launch (the same guard the
  // connected send path has). Only the trusted click does.
  await send.evaluate((b) => (b as HTMLButtonElement).click());
  await desk.waitForTimeout(300);
  assert.deepEqual(await desk.evaluate(() => window.__jobPilotRunnerLaunches), [], 'an untrusted click does nothing');

  await send.click();
  await desk.waitForFunction(() => (window.__jobPilotRunnerLaunches ?? []).length > 0);
  const launches = await desk.evaluate(() => window.__jobPilotRunnerLaunches ?? []);
  assert.equal(launches.length, 1, 'the trusted click hands the job over exactly once');
  const launchUrl = new URL(launches[0]);
  assert.equal(launchUrl.protocol, 'jobpilot-runner:');
  assert.equal(launchUrl.searchParams.get('job'), 'test');
  const nonce = launchUrl.searchParams.get('nonce');
  assert.ok(nonce, 'the launch URL carries the one-time nonce');
  assert.equal(desk.url(), home, 'the test hook kept the page in place');

  // A handoff is acknowledged only by a runner callback carrying the matching
  // nonce. A blur is an unverified focus loss, and stale messages are ignored.
  const handoff = desk.locator('[data-runner-handoff]');
  await handoff.waitFor();
  assert.equal(await handoff.getAttribute('data-runner-handoff'), 'requested', 'the handoff starts as requested');
  await desk.evaluate(() => window.dispatchEvent(new Event('blur')));
  await desk.locator('[data-runner-handoff="focus-lost-unverified"]').waitFor();
  assert.ok(!(await handoff.innerText()).includes('confirmed this handoff'), 'a blur never claims runner confirmation');
  await desk.evaluate(() => window.dispatchEvent(new CustomEvent('jobpilot:runner-ack', { detail: { jobId: 'test', nonce: 'stale-nonce' } })));
  await desk.waitForTimeout(100);
  assert.equal(await handoff.getAttribute('data-runner-handoff'), 'focus-lost-unverified', 'a wrong nonce is ignored');
  await desk.evaluate((value) => window.dispatchEvent(new CustomEvent('jobpilot:runner-ack', { detail: { jobId: 'test', nonce: value } })), nonce);
  await desk.locator('[data-runner-handoff="acknowledged"]').waitFor();
  assert.match(await handoff.innerText(), /click Submit yourself/, 'the acknowledged state keeps the owner-only Submit wording');

  // With no token-bound acknowledgement the bounded wait expires explicitly.
  await desk.evaluate(() => { window.__jobPilotRunnerAckTimeoutMs = 40; });
  await send.click();
  await desk.locator('[data-runner-handoff="unacknowledged"]').waitFor();
  assert.match(await handoff.innerText(), /Nothing was submitted/, 'the unacknowledged state never implies a submission');
  assert.ok(unexpected.every((host) => /^(127\.0\.0\.1|localhost|gmphub\.github\.io)(:\d+)?$/.test(host)), 'only app-origin or loopback handoff traffic is intercepted; no employer or third-party requests occur: ' + unexpected.join(', '));
  console.log('Apply click (trusted) launches the runner via jobpilot-runner://apply?job=test; untrusted clicks do nothing; the handoff reports requested, acknowledged and unacknowledged states.');
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
