import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const script=name=>readFile(new URL('./contact/'+name,import.meta.url),'utf8');
const browser=await chromium.launch();
try {
  const desk=await browser.newPage();
  const employer=await browser.newPage();
  const popup=await browser.newPage();
  for(const page of [desk,employer]) await page.route('**/*',r=>r.fulfill({contentType:'text/html',body:'<main></main>'}));
  await desk.goto('https://gmphub.github.io/jobpilot/apply/role1');
  await employer.goto('https://agency.test/vacancies/123/apply');
  await employer.setContent('<form><label>Full name<input></label><label>Telefone<input type="tel"></label><input type="checkbox" required></form>');
  await desk.evaluate(()=>{
    document.body.innerHTML='<section data-contact-desk="role1" data-role-label="Agency · Learning Designer"></section>';
    window.chrome={runtime:{id:'test',getURL:file=>'chrome-extension://test/'+file,onMessage:{addListener:fn=>window.receive=fn}}};
    window.addEventListener('jobpilot:contact-request',e=>{
      if(e.detail==='role1')window.dispatchEvent(new CustomEvent('jobpilot:contact-response',{detail:JSON.stringify({name:'Alba Rossi',phone:'+39 321 1234567'})}));
    });
    window.addEventListener('jobpilot:field-report',e=>{window.report=JSON.parse(e.detail);e.preventDefault();});
  });
  await desk.addScriptTag({content:await script('desk.js')});
  await employer.addScriptTag({content:await script('fields.js')});
  await popup.exposeFunction('relay',msg=>desk.evaluate(m=>{
    let result=null;
    window.receive(m,{id:'test',url:'chrome-extension://test/popup.html'},r=>result=r);
    return result;
  },msg));
  await popup.exposeFunction('scan',args=>employer.evaluate(a=>jobPilotContactScan(...a),args));
  await popup.evaluate(url=>{
    window.chrome={tabs:{query:async q=>q.active?[{id:7,url}]:[{id:7},{id:9}],
      sendMessage:async(id,msg)=>{if(id!==9)throw Error();return window.relay(msg);}},
      scripting:{executeScript:async({args,target})=>{
        if(target.tabId!==7 || (args[0] && target.documentIds[0]!=='doc'))throw Error();
        return [{documentId:'doc',result:await window.scan(args)}];
      }}};
  },employer.url());
  await popup.addScriptTag({content:await script('fields.js')});
  await popup.addScriptTag({content:await script('popup.js')});
  await popup.getByRole('button',{name:'Fill contacts and report'}).click({timeout:5000});
  await popup.getByText(/Report received by JobPilot/).waitFor({timeout:5000});
  assert.equal(await employer.locator('input').first().inputValue(),'Alba Rossi');
  assert.equal(await employer.locator('input[type=tel]').inputValue(),'+39 321 1234567');
  assert.equal(await employer.locator('input[type=checkbox]').isChecked(),false);
  assert.deepEqual(await desk.evaluate(()=>window.report),{type:'jp.report',role:'role1',host:'agency.test',required:1,
    fields:[{key:'name',state:'filled'},{key:'phone',state:'filled'}]});
  assert.equal(await popup.evaluate(()=>window.relay({type:'jp.contacts',role:'wrong'})),null);
  await employer.evaluate(()=>document.body.innerHTML='<form><label>Username<input autocomplete=username></label><input type=password></form>');
  await popup.evaluate(()=>document.body.replaceChildren());
  await popup.addScriptTag({content:await script('popup.js')});
  await popup.getByPlaceholder('Use profile email').fill('custom-user',{timeout:5000});
  await popup.getByRole('button',{name:'Fill contacts and report'}).click({timeout:5000});
  await popup.getByText(/Report received by JobPilot/).waitFor({timeout:5000});
  assert.equal(await employer.locator('input').first().inputValue(),'custom-user');
  assert.deepEqual(await desk.evaluate(()=>window.report),{type:'jp.report',role:'role1',host:'agency.test',required:0,
    fields:[{key:'username',state:'filled'}]});
  console.log('Popup, isolated form and Apply bridge passed with simulated browser messaging.');
} finally { await browser.close(); }
