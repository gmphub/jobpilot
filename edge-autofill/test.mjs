import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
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
      firstName:'Sam',priorEmployee:'No',personalConnection:'No',emailConsent:true,experience:'Designed learning programmes.'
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
  console.log('Automatic fill, standing answers, consent boundaries, dynamic fields, edits and no-submit passed.');
} finally {await browser.close();}
