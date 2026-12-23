import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {mapAutomaticFields} from './field-mapping.mjs';
const mapped=mapAutomaticFields(
  {name:'Alex Example',email:'alex@example.test',phone:'+39 333 123 4567',location:'Example City, Italy'},
  {professional:{experience:'Designed learning programmes.'},address:{street:'Via Example 1'}},
  'careers.firstam.com',
  '12345'
);
assert.equal(mapped.firstName,'Alex');
assert.equal(mapped.lastName,'Example');
assert.equal(mapped.dial,'+39');
assert.equal(mapped.nationalPhone,'333 123 4567');
assert.equal(mapped.city,'Example City');
assert.equal(mapped.country,'Italy');
assert.equal(mapped.street,'Via Example 1');
assert.equal(mapped.experience,'Designed learning programmes.');
assert.equal(mapped.source,'JobPilot');
assert.equal(mapAutomaticFields({name:'Sam Example'},{},'jobs.ashbyhq.com','/role').lastName,'Example');

const browser=await chromium.launch();
try {
  const p=await browser.newPage();
  await p.route('**/*',r=>r.fulfill({contentType:'text/html',body:`<form>
    <label>First name<input></label>
    <label>Have you ever worked for Acme?<select><option value="">Select</option><option>No</option></select></label>
    <label>Do you know anyone who works here?<input></label>
    <label>Are you authorized to work here?<input></label>
    <label>Receive email updates on jobs<input type=checkbox></label>
    <label>Receive SMS and email updates<input type=checkbox></label>
    <button>Submit</button></form>`}));
  await p.goto('https://jobs.lever.co/test/id/apply');
  await p.evaluate(()=>{
    window.chrome ??= {};
    window.chrome.runtime={id:'local',onMessage:{addListener(){}},sendMessage:async()=>({ok:true,fields:{
      street:'Test Lane',postalCode:'12345',firstName:'Sam',priorEmployee:'No',personalConnection:'No',emailConsent:true,experience:'Designed learning programmes.'
    }})};
    document.addEventListener('submit',e=>{e.preventDefault();window.sent=true});
  });
  await p.addScriptTag({path:fileURLToPath(new URL('./automatic.js',import.meta.url))});
  await p.waitForTimeout(1000);
  assert.deepEqual(await p.locator('input,select').evaluateAll(a=>a.map(e=>e.type==='checkbox'?e.checked:e.value)),['Sam','No','No','',true,false]);
  await p.locator('input').first().fill('Edited');
  await p.evaluate(()=>document.querySelector('form').insertAdjacentHTML('beforeend','<label>Describe your relevant experience<textarea></textarea></label>'));
  await p.waitForTimeout(900);
  assert.equal(await p.locator('textarea').inputValue(),'Designed learning programmes.');
  assert.equal(await p.locator('input').first().inputValue(),'Edited');
  assert.equal(await p.evaluate(()=>!!window.sent),false);

  await p.evaluate(()=>document.querySelector('form').insertAdjacentHTML('beforeend',
    '<label>Street address (required)<input required id=street></label><label>Postal code *<input required id=postcode></label>'));
  await p.waitForFunction(()=>document.querySelector('#postcode').value==='12345');
  assert.equal(await p.locator('#street').inputValue(),'Test Lane');
  await p.evaluate(()=>{
    window.receipts=[];
    window.chrome.runtime.sendMessage=async()=>({ok:false});
    window.chrome.storage={local:{set:async data=>window.receipts.push(data)}};
  });
  await p.addScriptTag({path:fileURLToPath(new URL('./confirmation.js',import.meta.url))});
  await p.evaluate(()=>document.body.innerHTML='<h1>Application submitted</h1><input aria-invalid=true>');
  await p.waitForTimeout(600);
  assert.equal(await p.evaluate(()=>window.receipts.length),0);
  await p.evaluate(()=>document.body.innerHTML='<h1>Thank you for your interest</h1>');
  await p.waitForTimeout(600);
  assert.equal(await p.evaluate(()=>window.receipts.length),0);
  await p.evaluate(()=>document.body.innerHTML='<h1>Your application has been submitted!</h1>');
  await p.waitForFunction(()=>window.receipts.length===1);
  assert.equal(await p.evaluate(()=>Object.keys(window.receipts[0])[0]),'jp-confirmed:https://jobs.lever.co/test/id/apply');

  const aq=await browser.newPage();
  await aq.route('**/*',r=>r.fulfill({contentType:'text/html',body:`<form>
    <label>Email or Username<input id="email-input"></label><label>First name<input id="given"></label>
    <input type=password><button>Continue</button></form>`}));
  await aq.goto('https://talent.aquent.com/quick-apply/123/start');
  await aq.evaluate(()=>{
    window.chrome ??= {};
    window.chrome.runtime={id:'fixture',getURL:path=>'chrome-extension://fixture/'+path,
      onMessage:{addListener(listener){window.report=listener}},
      sendMessage:async()=>({ok:true,fields:{email:'test@example.test',firstName:'Sam'}})};
    document.addEventListener('submit',e=>{e.preventDefault();window.sent=true});
  });
  await aq.addScriptTag({path:fileURLToPath(new URL('./automatic.js',import.meta.url))});
  await aq.waitForFunction(()=>document.querySelector('#email-input').value==='test@example.test',null,{timeout:4000});
  assert.equal(await aq.locator('#given').inputValue(),'');
  const fields=await aq.evaluate(()=>new Promise(resolve=>window.report({type:'jobpilot.auto.status'},
    {id:'fixture',url:'chrome-extension://fixture/popup.html'},result=>resolve(result.fields))));
  assert.deepEqual(fields,[{label:'email or username',value:'test@example.test'}]);
  await aq.evaluate(()=>{
    // The verified form can replace sign-in without changing the /start URL.
    document.querySelector('#given').id='first-name';
    document.querySelector('form').insertAdjacentHTML('beforeend',
      '<label>Last Name<input id="last-name"></label><input id="resume-file" type="file">');
    document.querySelector('button').textContent='Submit';
    document.querySelector('form').insertAdjacentHTML('beforeend',
      '<input placeholder="Enter your street, city, or postal code" id="home"><label>Professional Profile URL<input type=url id="profile"></label><label>Website, Vimeo, Behance etc<input id="work"></label>');
    window.chrome.runtime.sendMessage=async msg=>!msg.application || msg.file ? {ok:false} : ({ok:true,fields:{firstName:'Sam',city:'Example City',country:'Italy',linkedin:'https://example.test/profile',portfolio:'https://example.test/work'}});
    document.querySelector('#home').addEventListener('input',()=>{
      const option=document.createElement('div');
      option.setAttribute('role','option');
      option.innerText='Example City, Italy';
      option.onclick=()=>window.chosen=true;
      document.body.append(option);
    });
  });
  await aq.waitForFunction(()=>document.querySelector('#first-name').value==='Sam',null,{timeout:4000});
  await aq.waitForFunction(()=>window.chosen,null,{timeout:4500});
  assert.equal(await aq.locator('#profile').inputValue(),'https://example.test/profile');
  assert.equal(await aq.locator('#work').inputValue(),'https://example.test/work');
  assert.equal(await aq.locator('[type=password]').inputValue(),'');
  assert.equal(await aq.evaluate(()=>!!window.sent),false);
  await aq.close();

  const ashby=await browser.newPage();
  await ashby.route('**/*',r=>r.fulfill({contentType:'text/html; charset=utf-8',body:`<form>
    <label>Full Name*<input required id=full></label>
    <label>Preferred First Name *<input required id=preferred></label>
    <label>Please provide relevant work samples you’d like to share with the hiring team<input type=url id=samples></label>
    <div><label>Location</label><div><input role=combobox aria-controls=cities></div></div>
    <div role=listbox id=cities><div role=option>Example City, Italy</div></div>
    <div><label>Select your country of employment</label><div><input role=combobox aria-controls=countries></div></div>
    <div role=listbox id=countries><div role=option>Italy</div></div>
    <div><label>Please select the country you hold citizenship in</label><div><input role=combobox id=citizen></div></div>
    <button>Submit Application</button></form>`}));
  await ashby.goto('https://jobs.ashbyhq.com/example/job-123/application');
  await ashby.evaluate(()=>{
    let calls=0;
    window.chrome={runtime:{id:'test',onMessage:{addListener(){}},sendMessage:async()=>{
      if (!calls++) throw Error('worker starting');
      return {ok:true,fields:{name:'Sam Example',firstName:'Sam',city:'Example City',country:'Italy',employmentCountry:'Italy',portfolio:'https://portfolio.example.test/'}};
    }}};
    document.querySelector('#cities [role=option]').onclick=()=>window.picked=true;
    document.querySelector('#countries [role=option]').onclick=()=>window.countryPicked=true;
  });
  const script={path:fileURLToPath(new URL('./automatic.js',import.meta.url))};
  await ashby.addScriptTag(script);
  await ashby.addScriptTag(script);
  await ashby.waitForFunction(()=>window.picked && window.countryPicked,undefined,{timeout:10000});
  assert.equal(await ashby.locator('#preferred').inputValue(),'Sam');
  assert.equal(await ashby.locator('#full').inputValue(),'Sam Example');
  assert.equal(await ashby.locator('#samples').inputValue(),'https://portfolio.example.test/');
  assert.equal(await ashby.locator('#citizen').inputValue(),'');
  await ashby.close();

  const binary=await browser.newPage();
  const pair=question=>`<div class="ashby-application-form-field-entry">
    <label class="ashby-application-form-question-title">${question}</label>
    <div role=group class="ashby-application-form-input-yesno">
      <button type=button aria-pressed=false data-option=yes>Yes</button>
      <button type=button aria-pressed=false data-option=no>No</button>
      <input type=checkbox hidden>
    </div></div>`;
  await binary.route('**/*',r=>r.fulfill({contentType:'text/html',body:`<form>
    <label>Github Profile<input id=github></label>
    <label>Passport Country<input id=passport></label>
    <label>Country of Residence<input id=residence></label>
    ${pair('Are you over the age of 18?')}${pair('Will you need sponsorship?')}${pair('Unknown declaration?')}
    <button type=submit>Submit Application</button></form>`}));
  await binary.goto('https://jobs.ashbyhq.com/example/design/application');
  await binary.evaluate(()=>{
    window.chrome={runtime:{id:'test',onMessage:{addListener(){}},sendMessage:async()=>({ok:true,fields:{
      github:'https://github.com/example',country:'Italy',exact:{'are you over the age of 18?':'Yes','will you need sponsorship?':'No'}
    }})}};
    document.querySelectorAll('button[type=button]').forEach(n=>n.onclick=()=>n.setAttribute('aria-pressed','true'));
    document.querySelector('form').onsubmit=e=>{e.preventDefault();window.sent=true};
  });
  await binary.addScriptTag(script);
  await binary.waitForFunction(()=>document.querySelector('#github').value,undefined,{timeout:5000});
  assert.equal(await binary.locator('#residence').inputValue(),'Italy');
  assert.equal(await binary.locator('#passport').inputValue(),'');
  assert.deepEqual(await binary.locator('[aria-pressed=true]').allTextContents(),['Yes','No']);
  assert.equal(await binary.evaluate(()=>!!window.sent),false);
  await binary.close();

  // First American: fill every known required field, advance through Next controls,
  // fill the next page, and stop at the final Submit button.
  const firstPage=await browser.newPage();
  let nextClicks=0, finalSubmits=0;
  await firstPage.route('**/*',r=>r.fulfill({contentType:'text/html',body:`<!doctype html>
    <form id="step">
      <select id="country" required><option value="">Country</option><option>Italy</option></select>
      <input id="cntryFields.firstName" required>
      <input id="cntryFields.lastName" required>
      <input id="cntryFields.addressLine1" required>
      <input id="cntryFields.postalCode" required>
      <input id="cntryFields.city" required>
      <select id="cntryFields.region" required><option value="">Region</option><option>Example Region</option></select>
      <input id="email" type="email" required>
      <select id="phoneWidget.countryPhoneCode" required><option value="">Dial code</option><option>+39</option></select>
      <input id="phoneWidget.phoneNumber" required>
      <button type="button" id="next">Next</button>
    </form>`}));
  await firstPage.goto('https://careers.firstam.com/apply?jobSeqNo=12345');
  assert.equal(await firstPage.locator('#job-description-url').count(),0,'live First American variants need not expose the internal job-description marker');
  await firstPage.evaluate(() => {
    window.chrome = {runtime:{
      id:'firstam-fixture',
      onMessage:{addListener(){}},
      sendMessage:async message => message.file
        ? {error:'no-file-request-in-this-fixture'}
        : {ok:true,hash:'fixture-hash',fields:{
          source:'JobPilot',priorEmployee:'No',country:'Italy',firstName:'Sam',lastName:'Candidate',
          street:'Via Example 1',postalCode:'00000',city:'Example City',province:'Example Region',
          email:'sam.candidate@example.test',device:'Laptop',dial:'+39',nationalPhone:'3331234567',
          emailConsent:false,experience:'Designed digital learning programmes and curriculum.'
        }}
    }};
    document.querySelector('#next').addEventListener('click',()=>{
      window.__nextClicks=(window.__nextClicks||0)+1;
      document.querySelector('#step').innerHTML=`
        <label>Describe your relevant experience<textarea id="experience" required></textarea></label>
        <button type="button" id="next">Next</button>
        <button type="submit" id="final-submit">Submit application</button>`;
      document.querySelector('#next').addEventListener('click',()=>{
        window.__nextClicks++;
        document.querySelector('#step').innerHTML='<h2>Final review</h2><button type="submit" id="final-submit">Submit application</button>';
      });
      document.querySelector('#step').addEventListener('submit',e=>{e.preventDefault();window.__finalSubmits=(window.__finalSubmits||0)+1;});
    });
  });
  await firstPage.addScriptTag({path:fileURLToPath(new URL('./automatic.js',import.meta.url))});
  await firstPage.waitForFunction(()=>window.__nextClicks===2 && document.body.innerText.includes('Final review'),{timeout:10000});
  assert.equal(await firstPage.evaluate(()=>window.__nextClicks),2,'JobPilot advances both completed First American steps');
  assert.equal(await firstPage.evaluate(()=>window.__finalSubmits||0),0,'JobPilot never clicks final Submit');
  assert.equal(await firstPage.locator('#final-submit').count(),1,'owner is left on the final review page');
  assert.ok(await firstPage.locator('body').innerText().then(text => text.includes('Final review')),
    'the second-page required narrative was filled before final review');
  assert.equal(await firstPage.locator('#final-submit').count(),1,'owner is left on the final review page');
  await firstPage.close();

  // Popup status must be additive: it must not destroy the existing extension controls.
  const popup=await browser.newPage();
  await popup.setContent('<button id="existing-control">Existing JobPilot control</button>');
  await popup.evaluate(() => {
    window.chrome={runtime:{getManifest:()=>({version:'0.12.0'}),reload:()=>{window.reloads=(window.reloads||0)+1}},tabs:{
      query:async()=>[{id:7,url:'https://jobs.lever.co/example/123/apply?ref=private#hidden'}],
      sendMessage:async()=>({ready:true,attached:true})
    }};
  });
  await popup.addScriptTag({path:fileURLToPath(new URL('./status.js',import.meta.url))});
  await popup.locator('#jobpilot-auto-status').waitFor();
  assert.equal(await popup.locator('#existing-control').count(),1,'autofill status preserves existing popup controls');
  assert.match(await popup.locator('#jobpilot-auto-status').innerText(),/Local profile connected/);
  assert.match(await popup.locator('#jobpilot-auto-status').innerText(),/CV attached/);
  await popup.addScriptTag({path:fileURLToPath(new URL('./documents.js',import.meta.url))});
  const links=await popup.locator('#jobpilot-documents a').evaluateAll(nodes=>nodes.map(a=>a.href));
  assert.deepEqual(links,['letter','cv'].map(kind=>'https://gmphub.github.io/jobpilot/cover-letter?document='+kind+'#posting=https%3A%2F%2Fjobs.lever.co%2Fexample%2F123%2Fapply'));
  assert.equal(await popup.locator('#existing-control').count(),1);
  assert.equal(await popup.locator('#jobpilot-release span').innerText(),'JobPilot · v0.12.0');
  await popup.getByRole('button',{name:/Reload extension/}).click();
  assert.equal(await popup.evaluate(()=>window.reloads),1);
  assert.equal(await popup.locator('#jobpilot-reload').isDisabled(),true);
  await popup.close();

  console.log('Automatic fill, standing answers, consent boundaries, dynamic fields, First American multi-step navigation, iframe messaging, popup preservation and stop-before-Submit passed.');
} finally {await browser.close();}
