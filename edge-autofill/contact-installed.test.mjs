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
manifest.host_permissions.push('https://www.edtech.com/*','https://agency.test/*','https://psu.wd1.myworkdayjobs.com/*');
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
    useStore.setState({profile:{...useStore.getState().profile,...profile}});
    window.edtechJobs=()=>useStore.getState().jobs.filter(j=>j.source==="EdTech.com");
    useStore.subscribe(state=>setTimeout(()=>window.dispatchEvent(new CustomEvent('jobpilot:committed',{detail:JSON.stringify({owner:profile.email,receipts:state.jobs.flatMap(j=>(j.timeline||[]).map(t=>[j.id,t.id,j.status]))})})),80));
    function Desk(){
      useContactProfile(profile,'',true);
      useExtensionJobs(!location.pathname.endsWith('profile-only'));
      return React.createElement('main',{'data-contact-profile':'ready'},
        location.pathname.includes('/apply/') ? React.createElement(ExtensionReport,{profile,job:{id:'role1',company:'Agency',title:'Learning Designer'}}) : 'Dashboard');
    }
    const read=async()=>{await new Promise(r=>setTimeout(r,450));const db={...profile,previousEmployer:'Previous Studio',name:'Alba Maria Rossi',email:'db@fixturelabs.org',street:'Via Prova 8',postalCode:'00123',timezone:'Europe/Rome',languages:[{name:'Italian',level:'Native'},{name:'French',level:'Basic'}]};
      return {...formIdentity(db,[{active:true,profile:{...db,location:'Testville (XX), Italy',portfolio:'https://alba-portfolio.invalid/work · https://other.invalid'}},{active:true,profile:{name:'Different Person',location:'Elsewhere'}}]),standing:{workAuthorisation:'no',sponsorshipRequired:true},masters:[{id:'one',fileName:'Master-ID.pdf',category:'instructional-design',extractedText:'ALBA MARIA ROSSI INSTRUCTIONAL DESIGN CONTACT db@fixturelabs.org PROFESSIONAL PROFILE I create practical learning materials. PROFESSIONAL EXPERIENCE COURSE DESIGNER 2020 – PRESENT • Built practice scenarios and assessments. TEACHER 2010 – 2019 • Taught classes. EDUCATION BA Education CORE SKILLS Course design DIGITAL TOOLS Figma LANGUAGES Italian CERTIFICATION Training AREAS OF INTEREST Teaching'}]};};
    createRoot(document.getElementById('root')).render(location.search==='?extension-profile=1'?
      React.createElement(ProfileConnection,{read}):React.createElement(Desk));`;}
}],build:{write:false,rollupOptions:{input:'fixture',output:{codeSplitting:false}}}});
const js=(Array.isArray(bundle)?bundle[0]:bundle).output.find(x=>x.isEntry).code;
const context=await chromium.launchPersistentContext(join(work,'profile'),{
  channel:'chromium',headless:true,ignoreDefaultArgs:['--disable-extensions'],
  args:['--enable-unsafe-extension-debugging','--host-resolver-rules=MAP * ~NOTFOUND']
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
    if(url.hostname==='www.edtech.com')return route.fulfill({contentType:'text/html',body:'<title>Learning Designer</title><h1>Learning Designer</h1>'});
    if(url.hostname==='agency.test')return route.fulfill({contentType:'text/html',body:
      '<form><label>First name<input></label><label>Last name<input></label><label>Email<input type="email"></label><label>Phone<input type="tel"></label><input type="checkbox" required></form>'});
    return route.abort();
  });
  // Wait for Playwright interception before the worker navigates a new tab.
  // about:blank can race the first request. Use a packaged, inert resource as
  // the test-only starting document so the browser emits an observable page.
  await worker.evaluate(()=>{
    const create=chrome.tabs.create.bind(chrome.tabs);
    const start=chrome.runtime.getURL('manifest.json');
    chrome.tabs.create=async options=>{
      if(options.url!=='about:blank')return create(options);
      const tab=await create({...options,url:start});
      for(let i=0;i<200;i++){
        if((await chrome.tabs.get(tab.id)).status==='complete')return tab;
        await new Promise(resolve=>setTimeout(resolve,20));
      }
      throw new Error('Profile fixture tab failed to initialize');
    };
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
        for(const value of expected)assert.ok(!report.includes(value));
      }
      console.log('Installed contact extension passed',path);
    }catch(error){console.error(await popup.locator('body').innerText());throw error;}
    await popup.close();
  }
  // Intercepted replica only. No account or real employer request.
  await desk.locator('[data-contact-target]').evaluate((node,value)=>node.dataset.contactTarget=value,workday.split('/apply/')[0]+'/apply');
  await employer.goto(workday);
  await employer.bringToFront();
  const next=context.waitForEvent('page',{timeout:8000});
  await worker.evaluate(async url=>{await chrome.tabs.create({url,active:false});},popupUrl);
  const contact=await next;
  await contact.getByRole('button',{name:'Fill in',exact:true}).click({timeout:8000});
  await contact.getByText(/Report received/).waitFor({timeout:5000});
  assert.equal(await employer.locator('#input-4').inputValue(),'alba@fixturelabs.org');
  assert.deepEqual(await employer.locator('input[type=password]').evaluateAll(nodes=>nodes.map(e=>e.value)),['','']);
  assert.equal(await employer.locator('input[type=checkbox]').isChecked(),false);
  assert.match(await desk.locator('[data-contact-desk]').innerText(),/psu.wd1.myworkdayjobs.com.*1 filled this time/);
  await desk.getByText('Contact Fill '+manifest.version+' connected').waitFor({timeout:5000});
  await desk.getByText(/Email matched your profile/).waitFor({timeout:5000});
  await contact.close();
  await employer.evaluate(()=>{
    const input=document.querySelector('#input-4');
    input.value='';
    input.addEventListener('input',()=>setTimeout(()=>{input.value='';},450));
  });
  const retry=context.waitForEvent('page',{timeout:8000});
  await worker.evaluate(async url=>{await chrome.tabs.create({url,active:false});},popupUrl);
  const check=await retry;
  await check.getByRole('button',{name:'Fill in',exact:true}).click({timeout:8000});
  await check.getByText(/Report received/).waitFor({timeout:5000});
  await desk.getByText('Email · Check manually').waitFor({timeout:5000});
  assert.equal(await desk.getByText(/Email matched your profile/).count(),0);
  assert.equal(await employer.locator('input[type=checkbox]').isChecked(),false);
  await check.close();
  await employer.goto('https://psu.wd1.myworkdayjobs.com/confirmation');
  await employer.bringToFront();
  await worker.evaluate(async()=>{
    const [active]=await chrome.tabs.query({currentWindow:true,active:true});
    for(let i=0;i<30;i++){
      if(await chrome.action.getBadgeText({tabId:active.id})==='✓')return;
      await new Promise(resolve=>setTimeout(resolve,200));
    }
    throw Error('Confirmation badge not shown');
  });
  assert.equal(await desk.evaluate(()=>window.readJob().status),'new');
  const resumed=context.waitForEvent('page',{timeout:8000});
  await worker.evaluate(async url=>{await chrome.tabs.create({url,active:false});},popupUrl);
  const completed=await resumed;
  await completed.getByRole('button',{name:'Applied',exact:true}).click({timeout:5000});
  await completed.getByText(/Confirm the vacancy/).waitFor({timeout:4000});
  assert.equal(await desk.evaluate(()=>window.readJob().status),'new');
  await completed.locator('#confirmJob').check();
  await completed.getByRole('button',{name:'Applied',exact:true}).click();
  await completed.getByText(/Moved to Pipeline/).waitFor({timeout:5000});
  assert.match(await completed.locator('body').innerText(),/Employer confirmation detected.*Already in Pipeline · Applied · .*\d{4}/);
  await desk.reload();
  await desk.locator('[data-contact-profile]').waitFor({timeout:8000});
  const persisted=await desk.evaluate(()=>window.readJob());
  assert.equal(persisted.status,'applied');
  assert.equal(persisted.timeline.filter(e=>e.id.startsWith('fill-')).length,4);
  assert.equal(persisted.timeline.filter(e=>e.id.endsWith('-applied')).length,1);
  assert.equal(employer.url(),'https://psu.wd1.myworkdayjobs.com/confirmation');
  console.log('Installed extension saved four timeline reports, verified sync projection and Applied pipeline status across reload');
  console.log('Workday replica email and Apply receipt passed');
  await completed.close();
  await desk.waitForFunction(()=>document.documentElement.dataset.jobpilotContactVersion);
  await desk.waitForTimeout(600);
  await desk.close();
  await employer.goto('https://agency.test/jobs/123/apply');
  await employer.setContent('<form><label>Email<input type="email"></label><label>Tell us about yourself<textarea></textarea></label><label>Preferred schedule<select><option value="">Select</option><option>Remote</option></select></label><fieldset><legend>Can you travel?</legend><label><input name="travel" type="radio" value="y">Yes</label><label><input name="travel" type="radio" value="n">No</label></fieldset><input type="checkbox" required><button>Submit</button></form>');
  await employer.bringToFront();
  const openPopup=async()=>{
    const opened=context.waitForEvent('page',{timeout:8000});
    await worker.evaluate(async url=>{await chrome.tabs.create({url,active:false});},popupUrl);
    return opened;
  };
  const offline=await openPopup();
  await offline.getByRole('button',{name:'Fill in',exact:true}).waitFor({timeout:5000});
  assert.equal(await offline.getByText('Open JobPilot feed').count(),0);
  assert.equal(context.pages().filter(p=>p.url().startsWith('https://gmphub.github.io')).length,0);
  assert.equal(await offline.locator('textarea').inputValue(),'I design courses.');
  await offline.locator('select').nth(0).selectOption('Remote');
  await offline.locator('select').nth(1).selectOption('No');
  await offline.getByRole('button',{name:'Fill in',exact:true}).click();
  await offline.getByText(/Report queued/).waitFor({timeout:5000});
  assert.equal(await employer.locator('input[type=email]').inputValue(),'alba@fixturelabs.org');
  assert.equal(await employer.locator('textarea').inputValue(),'I design courses.');
  assert.equal(await employer.locator('select').inputValue(),'Remote');
  assert.equal(await employer.locator('input[value=n]').isChecked(),true);
  assert.equal(await employer.locator('input[type=checkbox]').isChecked(),false);
  await offline.close();
  const again=await context.newPage();
  await again.goto('https://gmphub.github.io/jobpilot/');
  await again.waitForFunction(()=>window.readJob?.().timeline.filter(e=>e.id.startsWith('fill-')).length===5,null,{timeout:8000});
  assert.ok(!JSON.stringify(await again.evaluate(()=>window.readJob().timeline)).includes('I design courses.'));
  console.log('Closed JobPilot test passed: no feed, cached email, text, dropdown, radio and report replay');
  await again.close();
  await employer.goto('https://agency.test/jobs/123/apply');
  await employer.setContent('<form><label>What is your preferred schedule?<textarea></textarea></label><button>Submit</button></form>');
  await employer.bringToFront();
  const upload=await openPopup();
  await upload.locator('#file').setInputFiles({name:'answers.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({answers:{'What is your preferred schedule?':'Weekdays'}}))});
  await upload.waitForFunction(()=>document.querySelector('textarea')?.value==='Weekdays',null,{timeout:8000});
  await upload.getByRole('button',{name:'Fill in',exact:true}).click();
  await upload.getByText(/Report queued/).waitFor({timeout:5000});
  assert.equal(await employer.locator('textarea').inputValue(),'Weekdays');
  await upload.locator('#update').click();
  await upload.getByText(/Field mappings refreshed/).waitFor({timeout:5000});
  await upload.close();
  await employer.setContent('<a href="/application">Apply Now</a>');
  const listing=await openPopup();
  await listing.getByText(/This listing has no application form/).waitFor({timeout:5000});
  assert.equal(await listing.getByText('Open JobPilot feed').count(),0);
  assert.equal(context.pages().filter(p=>p.url().startsWith('https://gmphub.github.io')).length,0);
  console.log('Uploaded answers, update and Apply Now listing passed without opening a feed');
  // Unlinked forms must use the same identity regardless of their URL.
  await listing.close();
  const verifyIdentity=async (email,phone)=>{
    await employer.goto('https://agency.test/unknown-path');
    await employer.setContent('<form><label>What is your full name? <input></label><div><span>Personal email address</span><input id="f42"></div><label>Confirm email address<input></label><div id="component"></div><fieldset><legend>Emergency contact</legend><label>Full name<input></label><label>Telephone<input type="tel"></label></fieldset><button>Submit</button></form>');
    await employer.evaluate(()=>document.querySelector('#component').attachShadow({mode:'open'}).innerHTML='<label>How can we reach you by phone?<input type="tel"></label>');
    await employer.bringToFront();
    const sheet=await openPopup();
    await sheet.getByRole('button',{name:'Fill in',exact:true}).click({timeout:5000});
    await sheet.getByText(/No report sent/).waitFor({timeout:5000});
    assert.deepEqual(await employer.locator('form > label input, #f42').evaluateAll(nodes=>nodes.map(e=>e.value)),['Alba Rossi',email,email]);
    assert.equal(await employer.locator('#component input').inputValue(),phone);
    assert.deepEqual(await employer.locator('fieldset input').evaluateAll(nodes=>nodes.map(e=>e.value)),['','']);
    assert.equal(employer.url(),'https://agency.test/unknown-path');
    await sheet.close();
  };
  await verifyIdentity('alba@fixturelabs.org','+39 321 1234567');
  const profileOnly=await context.newPage();
  await profileOnly.goto('https://gmphub.github.io/jobpilot/profile-only');
  await profileOnly.locator('[data-contact-profile]').waitFor({timeout:5000});
  await verifyIdentity('updated@fixturelabs.org','+39 321 7654321');
  await profileOnly.close();
  await verifyIdentity('updated@fixturelabs.org','+39 321 7654321');
  console.log('Universal identity passed on unlinked forms, live profile change, offline reuse, shadow inputs and emergency contact protection');
  // No workspace tab, no extension cache, no imported JSON, no job record.
  await worker.evaluate(async()=>{await chrome.storage.local.clear();await chrome.storage.session.clear();});
  assert.equal(context.pages().filter(p=>p.url().startsWith('https://gmphub.github.io')).length,0);
  await employer.goto(workday);
  await employer.bringToFront();
  context.on('console',msg=>{if(msg.text().startsWith('JobPilot CV read'))console.log(msg.text());});
  context.on('weberror',issue=>console.log('Page error',issue.error().message));
  context.on('console',msg=>{if(msg.type()==='error')console.log('Browser error',msg.text().slice(0,200));});
  context.on('page',page=>{
    page.on('pageerror',error=>console.error('Connection page error',error.message));
    page.on('domcontentloaded',()=>{
      console.log('Cold start URL',page.url());
      if(page.url().includes('extension-profile'))setTimeout(async()=>{
        if(!page.isClosed())console.log('Reader DOM',await page.evaluate(()=>{
          let responded=false;
          window.addEventListener('jobpilot:contact-response',()=>{responded=true;},{once:true});
          window.dispatchEvent(new CustomEvent('jobpilot:contact-request',{detail:''}));
          return {html:document.body.innerHTML.slice(0,340),loaded:typeof window.readJob,state:document.readyState,profile:document.querySelector('[data-profile-sync]')?.dataset.profileSync,search:location.search,responded,content:document.body.innerText.slice(0,100)};
        }).catch(()=>null));
      },2300);
    });
  });
  const cold=await openPopup();
  try{
    await cold.getByText(/Loaded from JobPilot database/).waitFor({timeout:17000});
    assert.equal(await cold.locator('label input').first().inputValue(),'db@fixturelabs.org');
    await cold.getByRole('button',{name:'Fill in',exact:true}).click();
    await cold.getByText(/No report sent/).waitFor({timeout:5000});
    assert.equal(await employer.locator('#input-4').inputValue(),'db@fixturelabs.org');
    assert.equal(await employer.locator('input[type=checkbox]').isChecked(),false);
    assert.deepEqual(await employer.locator('input[type=password]').evaluateAll(nodes=>nodes.map(e=>e.value)),['','']);
    assert.equal(context.pages().filter(p=>p.url().startsWith('https://gmphub.github.io')).length,0);
    console.log('Cold start passed with empty storage, delayed profile reader, real background worker, automatic cleanup and email readback');
  }catch(error){console.log('Cold start failed',await cold.locator('section p').first().getAttribute('data-connection'),await cold.locator('body').innerText());throw error;}
  await cold.close();
  // A nonresponsive workspace tab must never block the cached profile.
  const stuck=await context.newPage();
  await stuck.goto('https://gmphub.github.io/jobpilot/stalled');
  await employer.reload();
  await employer.bringToFront();
  const fast=await openPopup();
  await fast.getByRole('button',{name:'Fill in',exact:true}).waitFor({timeout:2500});
  assert.equal(await fast.locator('label input').first().inputValue(),'db@fixturelabs.org');
  console.log('Cached profile remained available with a stalled JobPilot tab');
  await fast.close();
  await employer.goto('https://agency.test/another-form');
  await employer.setContent(`<form onsubmit="document.body.dataset.submitted='1';return false">
    <label>First Name *<input></label><label>Last Name *<input></label>
    <fieldset><legend>Address *</legend><input placeholder="Address"><input placeholder="City"><input placeholder="State/Province"><input placeholder="Postal"></fieldset>
    <label>Country<select><option value="-1">-- No answer --</option><option>Italy</option></select></label>
    <label>Website, blog or portfolio: *<input type="url"></label>
    <label>Portfolio URL 2<input type="url"></label><label>What languages do you speak fluently? *<input></label>
    <label>Select the timezone you are in *<select><option value="-1">-- No answer --</option><option>London</option><option>Rome (CET)</option></select></label>
    <label>Expected salary<input></label><label>Specific device<input></label>
    <fieldset><legend>Employer</legend><input placeholder="Address"></fieldset><button>Submit</button></form>`);
  await employer.bringToFront();
  const grouped=await openPopup();
  await grouped.getByRole('button',{name:'Fill in',exact:true}).click();
  await grouped.getByText(/No report sent/).waitFor({timeout:5000});
  assert.deepEqual(await employer.locator('input,select').evaluateAll(nodes=>nodes.map(e=>e.value)),
    ['Alba Maria','Rossi','Via Prova 8','Testville','XX','00123','Italy','https://alba-portfolio.invalid/work','https://other.invalid/','Italian','Rome (CET)','','','']);
  assert.equal(await employer.locator('body').getAttribute('data-submitted'),null);
  console.log('Compound given name, matching CV, grouped address, portfolio, fluent languages and timezone verified without submission');
  await grouped.close();
  // Existing 1.11 profiles have identityVersion 2 but can lack both portfolio links.
  await worker.evaluate(async()=>{
    const {profile}=await chrome.storage.local.get('profile');
    await chrome.storage.local.set({profile:{...profile,portfolio:'',portfolio2:'',answerVersion:0},
      applicationPreferences:{owner:profile.email,declineDemographics:true,remoteOnly:true,source:{question:'Where did you first hear about ExampleCo?',answer:'Other'}}});
  });
  await employer.goto('https://agency.test/forms/12');
  await employer.setContent(`<main><h1>Instructional Designer</h1>
    <article>Develop engaging online courses and practice scenarios, assessments and onboarding activities.</article>
    <form onsubmit="document.body.dataset.sent='yes';return false">
    <label>Name Pronunciation / Preferred Name<input placeholder="Type here..."></label>
    <label>Personal Website/Portfolio<input type="url" placeholder="https://example.com..."></label>
    <label>Website<input type="url"></label>
    <div class="field"><label>Please enter your current working location</label>
    <small>Please select your nearest metropolitan area</small>
    <input role="combobox" aria-controls="cities" aria-expanded="true" placeholder="Start typing...">
    <div id="cities" role="listbox"><div role="option" onclick="this.parentElement.previousElementSibling.value=this.innerText;this.parentElement.previousElementSibling.setAttribute('aria-expanded','false')">Testville, Italy</div></div></div>
    <label>Who is your current or previous employer?<input placeholder="Type here..."></label>
    <fieldset><legend>Are you authorized to work in the United States for any employer?</legend>
    <label><input type="radio" name="work">Yes</label><label><input type="radio" name="work">No</label></fieldset>
    <div class="field"><label>Will you now, or in the future, require visa sponsorship for employment visa status (e.g. H-1B visa status)?</label>
    <button type="button" aria-pressed="false" onclick="this.setAttribute('aria-pressed','true')">Yes</button><button type="button" aria-pressed="false">No</button></div>
    <fieldset><legend>I identify my ethnicity as</legend>
      <label><input type="checkbox">I prefer to self-describe</label><label><input type="checkbox">I don't wish to answer</label></fieldset>
    <div class="field"><label>Are you open to relocating to NYC, San Francisco, or Seattle?</label>
      <button type="button" aria-pressed="false">Yes, I am willing to relocate</button><button type="button" aria-pressed="false" onclick="this.setAttribute('aria-pressed','true')">No, I am not willing to relocate</button></div>
    <label>Where did you first hear about ExampleCo?<select><option value="">Select</option><option>Jobs</option><option>Other</option></select></label>
    <fieldset class="survey"><legend>I identify my gender as</legend><label><input type="radio" name="survey0">Other</label><label><input type="radio" name="survey0">I don’t wish to answer</label></fieldset>
    <fieldset class="survey"><legend>I identify as transgender</legend><label><input type="radio" name="survey1">Other</label><label><input type="radio" name="survey1">I don’t wish to answer</label></fieldset>
    <fieldset class="survey"><legend>I identify my sexual orientation as</legend><label><input type="radio" name="survey2">Other</label><label><input type="radio" name="survey2">I don’t wish to answer</label></fieldset>
    <fieldset class="survey"><legend>Veteran status</legend><label><input type="radio" name="survey3">Other</label><label><input type="radio" name="survey3">I don’t wish to answer</label></fieldset>
    <fieldset class="survey"><legend>Disability status</legend><label><input type="radio" name="survey4">Other</label><label><input type="radio" name="survey4">I don’t wish to answer</label></fieldset>
    <label>I understand and agree to additional references<input type="checkbox" required></label>
    <label>Cover letter<input type="file" accept=".pdf"></label><label>Other attachment<input type="file"></label><button>Submit</button></form></main>`);
  await employer.bringToFront();
  const personal=await openPopup();
  await personal.getByRole('button',{name:'Fill everything'}).waitFor({timeout:18000});
  assert.match(await personal.getByLabel('Cover letter draft').inputValue(),/Instructional Designer/);
  assert.equal(await personal.getByLabel(/Are you open to relocating/).inputValue(),'No, I am not willing to relocate');
  assert.equal(await personal.getByLabel(/I identify my ethnicity/).inputValue(),"I don't wish to answer");
  assert.equal(await personal.getByLabel(/Where did you first hear/).inputValue(),'Other');
  await personal.getByRole('button',{name:'Fill everything'}).click();
  await personal.getByText('Download cover letter PDF').waitFor({timeout:32000});
  await employer.waitForFunction(()=>document.querySelector('input[type=file]').files.length===1,null,{timeout:4000});
  assert.deepEqual(await employer.locator('input').evaluateAll(nodes=>nodes.slice(0,5).map(e=>e.value)),['Alba Maria','https://alba-portfolio.invalid/work','https://other.invalid/','Testville, Italy','Previous Studio']);
  assert.deepEqual(await employer.locator('input[name=work],input[type=checkbox]').evaluateAll(nodes=>nodes.map(e=>e.checked)),[false,true,false,true,false]);
  assert.deepEqual(await employer.locator('.survey input').evaluateAll(nodes=>nodes.map(e=>e.checked)),Array(5).fill([false,true]).flat());
  assert.deepEqual(await employer.locator('[aria-pressed=true]').allInnerTexts(),['Yes','No, I am not willing to relocate']);
  assert.equal(await employer.locator('select').inputValue(),'Other');
  assert.equal(await employer.locator('input[type=file]').last().evaluate(e=>e.files.length),0);
  assert.match(await employer.locator('input[type=file]').first().evaluate(e=>e.files[0].name),/Cover_Letter.pdf$/);
  assert.equal(await employer.locator('body').getAttribute('data-sent'),null);
  await personal.close();
  console.log('Portfolio refresh, preferred name, location autocomplete, previous employer, US answers and separate letter PDF passed without consent or submission');

  const letterCheck=async(html,expected,origin)=>{
    await employer.setContent(html);
    await employer.bringToFront();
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
  // The React marker can precede both the content script and the profile listener.
  // Wait for this specific desk to respond through the real extension bridge.
  const deskReady=await worker.evaluate(async()=>{
    for(let i=0;i<50;i++){
      const {profile}=await chrome.storage.local.get("profile");
      if(profile?.email==='db@fixturelabs.org')return true;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    return false;
  });
  assert.ok(deskReady,'Database desk profile bridge did not become ready');
  await employer.goto('https://agency.test/vacancies/learning-12');
  await employer.setContent('<main><h1>Instructional Designer</h1><article>Design realistic scenarios and assessments for courses. We require a PhD and training experience.</article><form onsubmit="document.body.dataset.sent=1;return false"><label>Resume / CV<input type=file accept=".pdf"></label><label>Other attachment<input type=file></label><label>Cover letter<textarea></textarea></label><label>Email<input type=email></label><button>Submit</button></form></main>');
  await employer.bringToFront();
  const pack=await openPopup();
  await pack.getByRole('button',{name:'Fill everything'}).waitFor({timeout:18000});
  await pack.locator('[data-cv-result]').waitFor({timeout:18000});
  const cvOutcome=await pack.locator('[data-cv-result]').getAttribute('data-cv-result');
  assert.equal(cvOutcome,'ready','CV connection outcome: '+cvOutcome);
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
  await employer.route('https://agency.test/embedded-form',route=>route.fulfill({contentType:'text/html',body:'<form><label>Email<input type="email"></label><label>First name<input autocomplete="given-name"></label><label>Are you authorized to work for us?<input></label></form>'}));
  await employer.setContent('<iframe style="height:300px" src="https://agency.test/embedded-form"></iframe>');
  const embeddedForm=employer.frameLocator('iframe');
  await embeddedForm.locator('input').first().waitFor();
  await employer.bringToFront();
  const embeddedPopup=await openPopup();
  await embeddedPopup.getByRole('button',{name:'Fill in',exact:true}).click();
  await employer.waitForFunction(()=>document.querySelector('iframe').contentDocument.querySelector('input').value==='db@fixturelabs.org',null,{timeout:6000});
  assert.equal(await embeddedForm.locator('input').last().inputValue(),'');
  await embeddedPopup.close();
  console.log('Same-origin frame filled and ambiguous work permission left blank');
  await employer.goto('https://www.edtech.com/jobs/learning-designer-123?utm_source=fixture');
  await employer.bringToFront();
  const ed=await openPopup();
  await ed.getByLabel('Employer name').fill('Learning Studio');
  await ed.getByRole('button',{name:'Save to JobPilot'}).click();
  await ed.getByText(/Pipeline · Saved/).first().waitFor({timeout:6000});
  await ed.getByRole('button',{name:'Save to JobPilot'}).click();
  await ed.getByText(/Existing stage preserved/).waitFor({timeout:6000});
  assert.deepEqual(await liveDesk.evaluate(()=>window.edtechJobs().map(j=>[j.status,j.url])),[['saved','https://www.edtech.com/jobs/learning-designer-123']]);
  await ed.close();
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

