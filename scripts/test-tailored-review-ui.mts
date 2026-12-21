/**
 * Pre-Apply tailored-CV review in a real browser.
 *
 * Renders the real ApplicationAssistant in Chromium for a direct employer posting with a
 * tailorable CV and checks the user-visible contract: the tailored PDF and its ATS audit appear
 * BEFORE Apply, the SHA-256 is shown, Apply is disabled until the owner explicitly approves, the
 * runner receives exactly that hash and byte payload, and editing the job invalidates the approval
 * and forces a new review. Screenshots are written for the owner; this run verifies by DOM
 * assertions and geometry because the agent cannot view images.
 *
 * Run: ./node_modules/.bin/tsx scripts/test-tailored-review-ui.mts
 */
import { chromium } from 'playwright';
import { build } from 'vite';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const home = 'https://gmphub.github.io/jobpilot/apply/test';
const employer = 'https://jobs.lever.co/fixture/abc/apply';
const result = await build({
  configFile: false,
  logLevel: 'error',
  plugins: [
    {
      name: 'test-tailored-review-ui',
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
    import {setRemoteWorkspaceState} from './src/lib/workspaceHydration';
    import {ApplicationAssistant} from './src/pages/ApplicationAssistant';
    const h=React.createElement;
    // The cloud snapshot is still on its way: a job already in the browser copy
    // must render immediately instead of waiting behind the hydration barrier.
    setRemoteWorkspaceState('waiting');
    window.__selections=[];
    window.jobPilotSend=async (s)=>{
      window.__selections.push(s);
      const file=window.jobPilotFile?await window.jobPilotFile(s.id):undefined;
      window.__served=file;
      return {id:s.id,jobId:s.jobId,draftId:s.draftId,url:s.url,at:new Date().toISOString(),result:'confirmed',message:'Confirmed by fixture'};
    };
    const job={id:'test',title:'Learning Designer',company:'Fixture Labs',url:'${employer}',status:'saved',timeline:[],description:'Design learner journeys, adult learning, LMS courses and storyboards. Figma. SCORM.',location:'Remote',tags:[],applicationDraftId:'application:test',remoteScope:'worldwide',score:{total:90}};
    const cv={id:'cv',fileName:'Sample.pdf',label:'Sample.pdf',active:true,defaultForCategories:[],category:'lxd',profile:useStore.getState().profile};
    const draft={id:'application:test',jobId:'test',cvAssetId:'cv',state:'ready-for-approval',decision:{reasons:[],ruleScore:1},ats:'generic',uploads:[],answers:[{id:'name',label:'Name',value:'Test Person',approved:true},{id:'email',label:'Email',value:'person@fixture.invalid',approved:true}],checks:[{key:'location',required:true,status:'pass'}],blockers:[],warnings:[],evidence:[]};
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
const outputs = (Array.isArray(result) ? result : [result]).flatMap((item) => item.output);
const bundle = outputs.find((x) => x.type === 'chunk' && x.isEntry);
assert.ok(bundle);
const files = new Map<string, string | Uint8Array>();
for (const item of outputs) if (item.fileName) files.set(item.fileName, item.type === 'chunk' ? item.code : item.source);
const dir = mkdtempSync(join(tmpdir(), 'tailored-review-ui-'));
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  ctx.setDefaultTimeout(10000);
  await ctx.route('**/*', (route) => {
    const dest = route.request().url();
    if (dest === home)
      return route.fulfill({ contentType: 'text/html', body: '<body><script type="module" src="/fixture.js"></script></body>' });
    const path = decodeURIComponent(new URL(dest).pathname).replace(/^\/jobpilot\//, '').replace(/^\//, '');
    if (dest === 'https://gmphub.github.io/fixture.js')
      return route.fulfill({ contentType: 'application/javascript', body: bundle.code });
    if (files.has(path)) {
      const body = files.get(path)!;
      const type = path.endsWith('.mjs') || path.endsWith('.js') ? 'application/javascript' : path.endsWith('.css') ? 'text/css' : 'application/octet-stream';
      return route.fulfill({ contentType: type, body: typeof body === 'string' ? body : Buffer.from(body) });
    }
    return route.abort();
  });
  const desk = await ctx.newPage();
  desk.on('pageerror', (err) => console.error('pageerror:', err.message));
  desk.on('console', (message) => { if (message.type() === 'error' || message.type() === 'warning') console.error('console:', message.text()); });
  await desk.goto(home);

  // The job is already in the browser copy: the hydration barrier must not hold
  // the page back while the cloud snapshot is still pending.
  assert.equal(await desk.locator('[data-apply-gate]').count(), 0, 'a present job renders without a hydration gate');

  const panel = desk.locator('[data-tailored-review]');
  await panel.waitFor();
  const hash = desk.locator('[data-tailored-sha256]');
  await hash.waitFor();
  const displayed = (await hash.innerText()).trim();
  assert.match(displayed, /^[a-f0-9]{64}$/, 'the exact PDF SHA-256 is shown before Apply');
  assert.match(await desk.locator('[data-tailored-filename]').innerText(), /LearningExperience_Fixture_Labs\.pdf$/);
  const auditItems = desk.locator('[data-tailored-audit] li');
  await auditItems.first().waitFor();
  assert.ok((await auditItems.count()) >= 4, 'the ATS audit of this exact PDF is listed');
  assert.match(await desk.locator('[data-tailored-audit]').innerText(), /ATS audit of this exact PDF/);
  assert.match(await desk.locator('[data-tailored-evidence]').innerText(), /Matched evidence/);
  assert.match(await desk.locator('[data-tailored-evidence]').innerText(), /Genuine gaps/);
  assert.match(await desk.locator('[data-tailored-changes]').innerText(), /Summary:/);
  const iframe = desk.locator('[data-tailored-preview]');
  const geometry = await iframe.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { width: rect.width, height: rect.height };
  });
  assert.ok(geometry.width > 300 && geometry.height > 300, 'the document preview is rendered with real size: ' + JSON.stringify(geometry));
  assert.match(await desk.locator('[data-tailored-open]').getAttribute('href') ?? '', /^blob:/, 'the open link points at the reviewed bytes');
  assert.ok(await desk.locator('[data-jobpilot-send]').isDisabled(), 'Apply is disabled until the owner approves the exact PDF');
  await desk.screenshot({ path: join(dir, 'before-approval.png'), fullPage: true });

  // Explicit approval is the only thing that arms Apply.
  await desk.locator('[data-tailored-approve]').click();
  await desk.locator('[data-tailored-approved="true"]').waitFor();
  await desk.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-jobpilot-send]')?.disabled);
  await desk.screenshot({ path: join(dir, 'approved.png'), fullPage: true });

  // Editing an input that shapes the PDF invalidates the approval: a new review and a new hash.
  await desk.evaluate(() =>
    (window as any).store.getState().updateJob('test', { description: 'A different posting: video production and animation.' })
  );
  await desk.waitForFunction(
    (previous) => {
      const text = document.querySelector('[data-tailored-sha256]')?.textContent?.trim();
      return !!text && text !== previous;
    },
    displayed
  );
  await desk.waitForFunction(() => document.querySelector<HTMLButtonElement>('[data-jobpilot-send]')?.disabled);
  assert.equal(await desk.locator('[data-tailored-approved="true"]').count(), 0, 'the old approval no longer counts');
  assert.equal(
    await desk.evaluate(() => (window as any).store.getState().applicationDrafts['application:test'].tailoredApproval),
    undefined,
    'the stale approval is cleared from the draft, not just hidden'
  );
  assert.ok(await desk.locator('[data-tailored-approve]').isVisible(), 'the owner must approve the new file');
  const newDisplayed = (await desk.locator('[data-tailored-sha256]').innerText()).trim();
  assert.notEqual(newDisplayed, displayed);
  await desk.screenshot({ path: join(dir, 'changed-job.png'), fullPage: true });

  // Approve the regenerated document and apply: the runner receives exactly that hash and payload.
  await desk.locator('[data-tailored-approve]').click();
  await desk.locator('[data-tailored-approved="true"]').waitFor();
  await desk.waitForFunction(() => !document.querySelector<HTMLButtonElement>('[data-jobpilot-send]')?.disabled);
  await desk.locator('[data-jobpilot-send]').click();
  await desk.waitForFunction(() => (window as any).__selections.length === 1);
  const sent = await desk.evaluate(async () => {
    const s = (window as any).__selections[0];
    const served = (window as any).__served as string | undefined;
    const bytes = served ? Uint8Array.from(atob(served), (c) => c.charCodeAt(0)) : undefined;
    const digest = bytes ? new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)) : undefined;
    return {
      file: s.file,
      fileSha256: s.fileSha256,
      servedSha256: digest ? Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('') : undefined,
      prefix: bytes ? String.fromCharCode(...bytes.subarray(0, 5)) : undefined
    };
  });
  assert.equal(sent.fileSha256, newDisplayed, 'the runner receives the approved hash');
  assert.equal(sent.servedSha256, newDisplayed, 'the served payload is exactly the approved bytes');
  assert.equal(sent.prefix, '%PDF-');
  assert.match(sent.file, /LearningExperience_Fixture_Labs\.pdf$/);

  console.log('Pre-Apply review UI: document, audit, evidence, hash shown; explicit approval gates Apply; runner gets the approved hash and bytes; editing the job invalidates approval.');
  console.log('Screenshots (not viewable by this agent): ' + dir);
} finally {
  await browser.close();
}
