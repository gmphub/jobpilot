Warning: truncated output (original token count: 10296)
Total output lines: 512

// Exercise the packaged scripts as an installed MV3 extension in Chromium.
// The test manifest adds only fake employer permissions
// to stand in for the toolbar gesture. All HTTPS traffic is fulfilled in memory.
import {chromium} from 'playwright';
import {build} from 'vite';
import {mkdtemp,cp,rm,writeFile,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const work=await mkdtemp(join(tmpdir(),'jp-contact-'));
const dir=join(work,'extension');
await cp(new URL('./contact/',import.meta.url),dir,{recursive:true});
const manifest=JSON.parse(await readFile(join(dir,'manifest.json'),'utf8'));
assert.deepEqual(manifest.host_permissions,['https://gmphub.github.io/*']);
manifest.host_permissions.push('https://agency.test/*','https://psu.wd1.myworkdayjobs.com/*');
const workday='https://psu.wd1.myworkdayjobs.com/en-US/PSU_Academic/job/Penn-State-University-Park/Assistant-Professor-of-Learning--Design--and-Technology--AI-and-Learning-Technologies-_REQ_0000084684/apply/autofillWithResume?source=HigherEdJobs';
assert.equal(manifest.background.service_worker,'connect.js');
await writeFile(join(dir,'manifest.json'),JSON.stringify(manifest));
const bundle=await build({configFile:false,logLevel:'error',plugins:[{
  name:'profile-check',resolveId(id){if(id==='fixture')return id;},
  load(id){if(id==='fixture')return `
    import React from 'react';
    import { formIdentity } from './src/lib/formIdentity';
    import { ProfileConnection } from './src/components/ProfileConnection';
    import {createRoot} from 'react-dom/client';
    import {ExtensionReport,useContactProfile} from './src/components/ExtensionReport';
    import { useStore } from './src/store/useStore';
    import { useExtensionJobs } from './src/hooks/useExtensionJobs';
    import { leanJobsForSync } from './src/lib/backup';
    window.__jobPilotWorkspaceHydrated=true;
    window.readCaptured=()=>leanJobsForSync(useStore.getState().jobs).find(j=>j.id.startsWith('page-'));
    window.readJob=()=>leanJobsForSync(useStore.getState().jobs).find(j=>j.id==='role1');
    if(!window.readJob())useStore.setState({jobs:[{id:'role1',company:'Agency',title:'Learning Designer',url:'https://agency.test/jobs/123',status:'new',timeline:[],description:'Our onboarding team designs practical exercises so new hires can master their first tasks independently.',tags:[],notes:'',location:'Worldwide',source:'Fixture',fetchedAt:new Date().toISOString()}]});
    useStore.subscribe(()=>setTimeout(()=>window.dispatchEvent(new Event('jobpilot:firebase-synced')),20));
    const profile={experiences:[{organisation:'Previous Studio',period:'2012 – 2014',bullets:['Designed onboarding exercises for a distributed team.']}],headline:'Course designer',summary:'I design courses.',name:'Alba Rossi',email:'alba@fixturelabs.org',phone:'+39 321 1234567'};
    if(location.pathname.endsWith('profile-only'))Object.assign(profile,{email:'updated@fixturelabs.org',phone:'+39 321 7654321'});
    if(location.pathname.endsWith('/dbdesk'))Object.assign(profile,{name:'Alba Maria Rossi',email:'db@fixturelabs.org'});
    useStore.setState({profile});
    useStore.subscribe(state=>setTimeout(()=>window.dispatchEvent(new CustomEvent('jobpilot:committed',{detail:JSON.stringify({owner:profile.email,receipts:state.jobs.flatMap(j=>(j.timeline||[]).map(t=>[j.id,t.id,j.status]))})})),80));
    function Desk(){
      useContactProfile(profile,'',true);
      useExtensionJobs(!location.pathname.endsWith('profile-only'));
      return React.createElement('main',{'data-contact-profile':'ready'},
        location.pathname.includes('/apply/') ? React.createElement(ExtensionReport,{profile,job:{id:'role1',company:'Agency',title:'Learning Designer'}}) : 'Dashboard');
    }
    const read=async()=>{await new Promise(r=>setTimeout(r,450));const db={...profile,name:'Alba Maria Rossi',email:'db@fixturelabs.org',street:'Via Prova 8',postalCode:'00123',timezone:'Europe/Rome',languages:[{name:'Italian',level:'Native'},{name:'French',level:'Basic'}]};
      return {...formIdentity(db,[{active:true,profile:{...db,location:'Testville (XX), Italy',portfolio:'https://alba-portfolio.invalid/work · https://other.invalid'}},{active:true,profile:{name:'Different Person',location:'Elsewhere'}}]),standing:{workAuthorisation:'no',sponsorshipRequired:true},masters:[{id:'one',fileName:'Master-ID.pdf',category:'instructional-design',extractedText:'ALBA MARIA ROSSI INSTRUCTIONAL DESIGN CONTACT db@fixturelabs.org PROFESSIONAL PROFILE I create practical learning materials. PROFESSIONAL EXPERIENCE COURSE DESIGNER 2020 – PRESENT • Built practice scenarios and assessments. TEACHER 2010 – 2019 • Taught classes. EDUCATION BA Education CORE SKILLS Course design DIGITAL TOOLS Figma LANGUAGES Italian CERTIFICATION Training AREAS OF INTEREST Teaching'}]};};
    createRoot(document.getElementById('root')).render(location.search==='?extension-profile=1'?
      React.createElement(ProfileConnection,{read}):React.createElement(Desk));`;}
}],build:{write:false,rollupOptions:{input:'fixture',output:{codeSplitting:false}}}});
const js=(Array.isArray(bundle)?bundle[0]:bundle).output.find(x=>x.isEntry).code;
const context=await chromium.launchPersistentContext(join(work,'profile'),{
  channel:'chromium',headless:true,ignoreDefaultArgs:['--disable-extensions'],
  args:['--enable-unsafe-extension-debugging']
});
try{
  // Load as an unpacked install, since command-line extensions can disappear on runtime.reload().
  const browserSession=await context.browser().newBrowserCDPSession();
  // The user's existing unpacked installation requires Developer mode.
  const manager=await context.newPage();
  await manager.goto('chrome://extensions/');
  const dev=manager.locator('extensions-toolbar #devMode');
  await dev.waitFor({timeout:8000});
  if(!(await dev.evaluate(el=>el.checked)))await dev.click();
  await manager.waitForTimeout(500);
  await manager.close();
  const installed=await browserSession.send('Extensions.loadUnpacked',{path:dir});
  console.log('Unpacked test installation',installed.id);
  const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker',{timeout:10000});
  const popupUrl='chrome-extension://'+new URL(worker.url()).host+'/popup.html';
  let published=manifest.version;
  await context.route('https://**/*',route=>{
    const url=new URL(route.request().url());
    if(url.search==='?extension-profile=1'||url.pathname==='/fixture.js')console.log('Profile fixture request',url.href);
    if(url.pathname==='/jobpilot/stalled')return route.fulfill({contentType:'text/html',body:'<p>Loading</p>'});
    if(url.pathname==='/jobpilot/jobpilot-extension.json')return route.fulfill({json:{version:published,labels:[['skills','skills']]}});
    if(url.pathname==='/jobpilot/JobPilot-Autoload.html')return route.fulfill({contentType:'text/html',body:'<main>Installer</main>'});
    if(url.hostname==='gmphub.github.io')return route.fulfill(url.pathname==='/fixture.js'?
      {contentType:'text/javascript',body:js}:
      {contentType:'text/html',body:'<main id="root"></main><section data-contact-target="https://agency.test/jobs/123"></section><script type="module" src="/fixture.js"></script>'});
    if(url.pathname==='/confirmation')return route.fulfill({contentType:'text/html',body:'<h1>Thank you for applying!</h1>'});
    if(url.href===workday)return route.fulfill({contentType:'text/html',body:
      '<form><label for="input-4">Email Address*</label><input id="input-4" type="text" autocomplete="email" data-automation-id="email"><input type=password autocomplete=new-password required><input type=password autocomplete=new-password required><input type=checkbox required><button>Create Account</button></form>'});
    if(url.hostname==='agency.test')return route.fulfill({contentType:'text/html',body:
      '<form><label>First name<input></label><label>Last name<input></label><label>Email<input type="email"></label><label>Phone<input type="tel"></label><input type="checkbox" required></form>'});
    return route.abort();
  });
  const desk=await context.newPage();
  const employer=await context.newPage();
  await employer.goto('https://agency.test/jobs/123/apply');
  for(const path of ['feed','apply/role1']){
    await desk.goto('https://gmphub.github.io/jobpilot/'+path);
    await desk.locator('[data-contact-profile]').waitFor({timeout:8000});
    await employer.reload();
    await employer.bringToFront();
    const popupPromise=context.waitForEvent('page',{timeout:8000});
    await worker.evaluate(async url=>{await chrome.tabs.create({url,active:false});},popupUrl);
    const popup=await popupPromise;
    try{
      await popup.getByRole('button',{name:'Fill in',exact:true}).waitFor({timeout:8000});
      const expected=['Alba','Rossi','alba@fixturelabs.org','+39 321 1234567'];
      assert.deepEqual(await popup.locator('label input').evaluateAll(nodes=>nodes.map(e=>e.value)),expected);
      assert.equal(await popup.locator('select').count(),0);
      const values=()=>employer.locator('label input').evaluateAll(nodes=>nodes.map(e=>e.value));
      assert.deepEqual(await values(),['','','','']);
      await popup.getByRole('button',{name:'Fill in',exact:true}).click({timeout:5000});
      await popup.getByText(/Report received/).waitFor({timeout:5000});
      assert.deepEqual(await values(),expected);
      assert.equal(await employer.locator('input[type=checkbox]').isChecked(),false);
      const saved=await desk.evaluate(()=>window.readJob());
      assert.equal(saved.status,'new');
      assert.match(saved.timeline.at(-1).label,/Email · Filled/);
      for(const value of expected)assert.ok(!JSON.stringify(saved.timeline).includes(value));
      if(path!=='feed'){
        assert.equal(saved.timeline.length,2);
        const report=await desk.locator('[data-contact-desk]').innerText();
        assert.match(report,/4 filled this time/);
        for(const…5296 tokens truncated…gToFront();
    const sheet=await openPopup();
    const editor=sheet.getByLabel('Cover letter draft');
    await editor.waitFor({timeout:6000});
    const text=await editor.inputValue();
    assert.match(text,expected);
    if(text.includes('Learning Designer'))assert.match(text,/I designed onboarding exercises/);
    assert.match(await sheet.locator('body').innerText(),origin);
    assert.equal(await employer.locator('textarea').inputValue(),'');
    await editor.fill(text+' Edited.');
    await sheet.getByRole('button',{name:'Fill in',exact:true}).click();
    await employer.waitForFunction(()=>document.querySelector('textarea').value.endsWith('Edited.'));
    assert.equal(await employer.locator('textarea').inputValue(),text+' Edited.');
    await sheet.close();
  };
  await letterCheck('<main><h1>Product Designer</h1><article>Conduct user interviews and usability tests. Prototype user journeys and test the design with customers.</article><form><label>Paste your cover letter here<textarea></textarea></label></form></main>',/user research/,/Draft from this page/);
  const liveDesk=await context.newPage();
  await liveDesk.goto('https://gmphub.github.io/jobpilot/feed');
  await liveDesk.locator('[data-contact-profile]').waitFor();
  await employer.goto('https://agency.test/jobs/123/apply');
  await letterCheck('<form><textarea name="coverLetter"></textarea></form>',/onboarding/,/Draft from JobPilot description/);
  await liveDesk.goto('https://gmphub.github.io/jobpilot/dbdesk');
  await liveDesk.locator('[data-contact-profile]').waitFor();
  await employer.goto('https://agency.test/vacancies/learning-12');
  await employer.setContent('<main><h1>Instructional Designer</h1><article>Design realistic scenarios and assessments for courses. We require a PhD and training experience.</article><form onsubmit="document.body.dataset.sent=1;return false"><label>Resume / CV<input type=file accept=".pdf"></label><label>Other attachment<input type=file></label><label>Cover letter<textarea></textarea></label><label>Email<input type=email></label><button>Submit</button></form></main>');
  await employer.bringToFront();
  const pack=await openPopup();
  await pack.getByRole('button',{name:'Fill everything'}).waitFor({timeout:18000});
  const body=await pack.locator('body').innerText();
  assert.match(body,/Tailored CV · Master-ID.pdf/);
  const pdf=(await pack.getByText('Download PDF').getAttribute('href')).split(',')[1];
  assert.ok(pdf.startsWith('JVBER'));
  assert.equal(await employer.locator('input[type=file]').first().evaluate(e=>e.files.length),0);
  assert.match(await pack.getByLabel('Cover letter draft').inputValue(),/I built practice scenarios and assessments/);
  await pack.getByRole('button',{name:'Fill everything'}).click();
  await pack.getByText(/Report received/).waitFor({timeout:7000});
  assert.equal(await employer.locator('input[type=file]').first().evaluate(async e=>btoa(String.fromCharCode(...new Uint8Array(await e.files[0].arrayBuffer())))),pdf);
  assert.equal(await employer.locator('input[type=file]').last().evaluate(e=>e.files.length),0);
  assert.equal(await employer.locator('body').getAttribute('data-sent'),null);
  const copy=await liveDesk.evaluate(()=>window.readCaptured());
  assert.equal(copy.status,'new');
  assert.match(copy.timeline.at(-1).label,/Tailored CV · Filled/);
  assert.match(copy.timeline.at(-1).detail,/Built practice scenarios/);
  assert.doesNotMatch(copy.timeline.at(-1).detail,/PhD/);
  await pack.getByRole('button',{name:'Applied',exact:true}).click();
  await pack.getByText(/Moved to Pipeline/).waitFor({timeout:5000});
  assert.equal(await liveDesk.evaluate(()=>window.readCaptured().status),'applied');
  await pack.close();
  console.log('Tailored PDF preview bytes matched attachment, second file untouched, letter and CV saved to Apply before explicit Applied, no submission');
  await employer.bringToFront();
  const reviewApplied=await openPopup();
  await reviewApplied.getByText(/Already in Pipeline · Applied · .*\d{4}/).waitFor({timeout:15000});
  assert.equal(await reviewApplied.getByRole('button',{name:'Applied',exact:true}).count(),0);
  await reviewApplied.close();
  await employer.goto('https://agency.test/eu-check');
  await employer.setContent('<main><h1>Learning Designer</h1><article>Remote worldwide. Design onboarding exercises for people starting a new role.</article><form><label>Where are you from?<select required><option value="">Select</option><option>USA</option><option>Canada</option></select></label><label>Email<input type="email"></label></form></main>');
  await employer.bringToFront();
  const limited=await openPopup();
  await limited.getByRole('button',{name:'Fill in',exact:true}).click();
  await limited.getByText(/Filling paused/).waitFor({timeout:6000});
  assert.match(await limited.locator('body').innerText(),/Italy is missing/);
  assert.equal(await employer.locator('input').inputValue(),'');
  assert.equal(await employer.locator('select').inputValue(),'');
  await limited.close();
  await employer.setContent('<main><h1>Learning Designer</h1><article>Remote in Europe. Design onboarding exercises for people starting a new role.</article><form><label>Phone country code<select><option>USA</option><option>Canada</option></select></label><label>Why are you interested in this role?<textarea></textarea></label><label>How would you measure effectiveness?<textarea></textarea></label><label>What salary do you expect?<textarea></textarea></label><label>Previous employer<input></label></form></main>');
  await worker.evaluate(()=>chrome.storage.local.set({applicationPreferences:{owner:'db@fixturelabs.org',previousEmployer:'Preferred employer'}}));
  const openRole=await openPopup();
  const approve=openRole.getByLabel('Use this suggested answer after review');
  await approve.first().waitFor();
  assert.equal(await approve.count(),2);
  assert.equal(await approve.first().isChecked(),false);
  for(const item of await approve.all())await item.check();
  await openRole.getByRole('button',{name:'Fill in',exact:true}).click();
  await employer.waitForFunction(()=>document.querySelector('input').value==='Preferred employer',null,{timeout:5000});
  assert.match(await openRole.locator('body').innerText(),/Europe or EMEA is mentioned/);
  const responses=await employer.locator('textarea').evaluateAll(nodes=>nodes.map(e=>e.value));
  assert.match(responses[0],/new team members/);
  assert.match(responses[1],/compare/);
  assert.equal(responses[2],'');
  await openRole.close();
  console.log('Confirmed application time after reopening, country restriction before fill, phone-code exclusion, preferred employer and bounded general answers');
  await liveDesk.close();
  console.log('Cover letter verified on unlinked vacancy and matched description, with editable preview and no submission');
  await import('../scripts/make-autoload.mjs');
  const installer=await context.newPage();
  const html=await readFile('dist/JobPilot-Autoload.html','utf8');
  await installer.goto('https://agency.test/update');
  await installer.setContent(html);
  const result=await installer.evaluate(async()=>{
    const root=await navigator.storage.getDirectory();
    window.showDirectoryPicker=async()=>root;
    for(const k of Object.keys(files)){
      const handle=await root.getFileHandle(k,{create:true});
      const stream=await handle.createWritable();
      await stream.write(k==='manifest.json'?JSON.stringify({...JSON.parse(atob(files[k])),version:'1.9.0'}):'old');
      await stream.close();
    }
    await root.removeEntry('icon16.png');
    await button.onclick();
    const actual=await (await root.getFileHandle('popup.js')).getFile();
    return [statusLine.textContent,await actual.text()];
  });
  assert.match(result[0],/Files verified/);
  assert.equal(result[1],await readFile(join(dir,'popup.js'),'utf8'));
  console.log('Autoload updater replaced an older package and verified the files in Chromium private storage');
  // Simulate a published release and verify the installed manifest changes after activation.
  published='1.99.0';
  await employer.bringToFront();
  const versionPopup=await openPopup();
  const updateTab=context.waitForEvent('page',{timeout:8000});
  await versionPopup.locator('#update').click();
  const hosted=await updateTab;
  await hosted.waitForURL('https://gmphub.github.io/jobpilot/JobPilot-Autoload.html?v='+published,{timeout:8000});
  await hosted.waitForFunction(()=>document.documentElement.dataset.jobpilotContactVersion,null,{timeout:5000});
  await hosted.evaluate(()=>window.dispatchEvent(new Event('jobpilot:files-verified')));
  await hosted.waitForFunction(()=>document.documentElement.dataset.jobpilotActivation==='unverified',null,{timeout:5000});
  assert.equal(await versionPopup.locator('#version').innerText(),'v'+manifest.version);
  await writeFile(join(dir,'manifest.json'),JSON.stringify({...manifest,version:published}));
  await hosted.evaluate(()=>window.dispatchEvent(new Event('jobpilot:files-verified')));
  await hosted.waitForFunction(v=>document.documentElement.dataset.jobpilotActivation===v,published,{timeout:5000});
  await hosted.waitForTimeout(1800);
  // Check a freshly injected content script, which reads runtime.getManifest()
  // from the active extension. A direct navigation to its private popup is blocked.
  for(let n=0;n<6;n++){
    await hosted.reload();
    await hosted.waitForTimeout(900);
    const active=await hosted.locator('html').getAttribute('data-jobpilot-contact-version');
    console.log('Runtime after reload',active,await browserSession.send('Extensions.getExtensions').catch(()=>null));
    if(active===published)break;
  }
  assert.equal(await hosted.locator('html').getAttribute('data-jobpilot-contact-version'),published);
  console.log('Update opened the hosted installer, rejected an unchanged folder and activated the installed test release');
}finally{await context.close();await rm(work,{recursive:true,force:true});}

