import {build, preview} from 'vite';
import {chromium} from 'playwright';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const result=await build({configFile:false,base:'/jobpilot/',logLevel:'error',plugins:[{
  name:'automation-check', resolveId(id){if(id==='fixture')return id;},
  load(id){if(id==='fixture')return `
    import {createRoot} from 'react-dom/client';
    import {createElement as h} from 'react';
    import {MemoryRouter} from 'react-router-dom';
    import {Automation} from './src/pages/Automation';
    import {fetchScheduledFeed,getScheduledFeedHealth} from './src/lib/scheduledFeed';
    import {useStore} from './src/store/useStore';
    (async()=>{
      await fetchScheduledFeed();
      useStore.setState({lastScan:{sources:[],finishedAt:new Date().toISOString(),scheduledFeed:getScheduledFeedHealth()}});
      createRoot(document.querySelector('main')).render(h(MemoryRouter,{},h(Automation)));
    })();
  `;}
}],build:{write:false,rollupOptions:{input:'fixture',output:{codeSplitting:false}}}});
const js=(Array.isArray(result)?result[0]:result).output.find(e=>e.isEntry).code;
// Use production assets on the Pages subpath. Only the authenticated shell
// is replaced by a standalone Automation view with a local workspace.
const server = await preview({
  configFile: false, base: '/jobpilot/', preview: { host: '127.0.0.1', port: 0 }
});
const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ acceptDownloads: true, serviceWorkers: 'block' });
  const errors = [];
  const feeds = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin !== origin) errors.push('Unexpected external request to ' + url.origin);
    if (url.pathname.endsWith('/jobs.json')) feeds.push(url.pathname);
  });
  await page.route(origin + '/jobpilot/', route => route.fulfill({
    contentType: 'text/html', body: '<main></main><script type="module" src="/entry.js"></script>'
  }));
  await page.route(origin + '/entry.js', route => route.fulfill({ contentType: 'application/javascript', body: js }));
  await page.goto(origin + '/jobpilot/');
  await page.getByText(/Published snapshot/).waitFor({ timeout: 8000 });
  for (const name of ['scan.mjs', 'n8n-workflow.json', 'job-scan.yml']) {
    const [file] = await Promise.all([
      page.waitForEvent('download', { timeout: 8000 }),
      page.locator('a[download][href="/jobpilot/automation/' + name + '"]').click({ timeout: 5000 })
    ]);
    assert.equal(file.suggestedFilename(), name);
    assert.deepEqual(readFileSync(await file.path()), readFileSync('public/automation/' + name));
  }
  assert.deepEqual(feeds, ['/jobpilot/automation/jobs.json']);
  assert.deepEqual(errors, []);
  console.log('Published feed and three matching Automation downloads verified in Chromium.');
} finally {
  await browser.close();
  server.httpServer.close();
}
