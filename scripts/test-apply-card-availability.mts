/**
 * The Apply card's truthful availability contract in a real browser.
 *
 * A visually confirmed bug: a LinkedIn job with no employer URL and a pending attempt
 * rendered the promise "Opens the form in Edge, fills it and stops before Submit..." with no
 * Apply button and no reason anywhere. The card may only promise a run when the runner can
 * start; every other availability state must show its explicit reason instead.
 *
 * Two states of the real ApplicationAssistant are rendered in Chromium:
 * - blocked: no active CV plus a pending attempt whose stored message is the promise;
 * - ready: an active CV and a prepared draft.
 * This run verifies by DOM assertions (the agent cannot view images).
 *
 * Run: ./node_modules/.bin/tsx scripts/test-apply-card-availability.mts
 */
import { chromium } from 'playwright';
import { build } from 'vite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const jobId = 'scheduled:linkedin:4504337640';
const home = `https://gmphub.github.io/jobpilot/apply/${encodeURIComponent(jobId)}`;
const PROMISE = 'Opens the form in Edge, fills it and stops before Submit';
const result = await build({
  configFile: false,
  logLevel: 'error',
  plugins: [
    {
      name: 'test-apply-card-availability',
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
    const scenario=new URL(location.href).searchParams.get('case')??'blocked';
    const jobId='${jobId}';
    const job={id:jobId,source:'LinkedIn',externalId:'4504337640',title:'Learning Designer',company:'Fixture Labs',
      url:'https://www.linkedin.com/jobs/view/4504337640',status:'new',active:true,timeline:[],
      description:'Design learner journeys and LMS courses.',location:'Remote',tags:[],
      applicationDraftId:'application:'+jobId,remoteScope:'worldwide',score:{total:90},
      notes:'',research:'',contacts:[],fetchedAt:'2026-12-21T00:00:00.000Z'};
    const answers=[{id:'name',label:'Name',value:'Test Person',approved:true},{id:'email',label:'Email',value:'person@fixture.invalid',approved:true}];
    const draft={id:'application:'+jobId,jobId,cvAssetId:'cv',state:'approved',decision:{reasons:[],ruleScore:1},
      ats:'generic',uploads:[],answers,checks:[],blockers:[],warnings:[],evidence:[],selectedReason:'Fixture selection.',
      createdAt:'2026-12-21T00:00:00.000Z',updatedAt:'2026-12-21T00:00:00.000Z'};
    if(scenario==='blocked'){
      // The confirmed workspace state: no active CV, and an attempt still pending whose stored
      // message is the Apply promise. Nothing may promise a run, and the reason must be shown.
      useStore.setState({jobs:[job],cvs:[],applicationDrafts:{[draft.id]:{...draft,
        sendAttempt:{id:'attempt-1',url:job.url,status:'pending',message:'${PROMISE} - you review and click Submit yourself.'}}}});
    }else{
      const cv={id:'cv',fileName:'Sample.pdf',label:'Sample.pdf',active:true,defaultForCategories:[],category:'lxd',profile:useStore.getState().profile};
      useStore.setState({jobs:[job],cvs:[cv],applicationDrafts:{[draft.id]:{...draft,
        state:'ready-for-approval',checks:[{key:'location',required:true,status:'pass'}]}}});
    }
    window.store=useStore;
    createRoot(document.body).render(h(MemoryRouter,{initialEntries:['/apply/'+encodeURIComponent(jobId)]},h(Routes,null,
      h(Route,{path:'/apply/:id',element:h(ApplicationAssistant)}))));
  `;
      }
    }
  ],
  build: { write: false, rollupOptions: { input: 'fixture', output: { codeSplitting: false } } }
});
const bundle = (Array.isArray(result) ? result[0] : result).output.find((x) => x.type === 'chunk' && x.isEntry);
assert.ok(bundle);
const dir = mkdtempSync(join(tmpdir(), 'apply-card-availability-'));
const browser = await chromium.launch();
try {
  const ctx = await browser.newContext({ serviceWorkers: 'block' });
  ctx.setDefaultTimeout(10000);
  const unexpected: string[] = [];
  await ctx.route('**/*', (route) => {
    const dest = route.request().url();
    if (dest.startsWith(home))
      return route.fulfill({
        contentType: 'text/html',
        body: '<body><script type="module" src="/fixture.js"></script></body>'
      });
    if (dest === 'https://gmphub.github.io/fixture.js')
      return route.fulfill({ contentType: 'application/javascript', body: bundle.code });
    unexpected.push(dest);
    return route.abort();
  });
  const desk = await ctx.newPage();
  desk.on('pageerror', (err) => console.error('pageerror:', err.message));
  const section = desk.locator('section[aria-label="Selected application"]');

  // 1. Blocked: the reason is visible, the promise and the send button are not.
  await desk.goto(`${home}?case=blocked`);
  await section.waitFor();
  assert.equal(await section.getAttribute('data-runner-availability'), 'missing-cv');
  const blockedText = await section.innerText();
  assert.match(blockedText, /An active PDF CV is required before the runner can start\./, 'the explicit availability reason is shown');
  assert.ok(!blockedText.includes(PROMISE), 'the promise is not shown when the send button cannot be offered');
  assert.equal(await section.locator('[data-jobpilot-send]').count(), 0, 'no send button is offered');
  assert.equal(await section.locator('[data-runner-availability="missing-cv"]').count(), 1, 'the reason is the availability notice');
  await desk.screenshot({ path: join(dir, 'blocked.png'), fullPage: true });

  // 2. Ready: the button and the promise are both offered.
  await desk.evaluate(() => localStorage.clear());
  await desk.goto(`${home}?case=ready`);
  await section.waitFor();
  assert.equal(await section.getAttribute('data-runner-availability'), 'ready');
  const readyText = await section.innerText();
  assert.ok(readyText.includes(PROMISE), 'a ready state shows the promise');
  const send = section.locator('[data-jobpilot-send]');
  assert.equal(await send.count(), 1, 'a ready state offers the Apply button');
  assert.ok(await send.isEnabled(), 'the Apply button is enabled when nothing blocks it');
  assert.deepEqual(unexpected, []);
  console.log('Apply card availability: blocked state shows the reason with no promise or button; ready state shows the promise and the Apply button.');
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
