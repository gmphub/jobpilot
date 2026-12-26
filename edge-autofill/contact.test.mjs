import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source = name=>readFile(new URL('./contact/'+name, import.meta.url),'utf8');
const browser=await chromium.launch(process.env.CHROMIUM ? {executablePath:process.env.CHROMIUM} : {});
try {
  const page=await browser.newPage();
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:`<form>
    <label>First name *<input name="candidateFirstName"></label>
    <input autocomplete="family-name"><input name="userEmail" type="email" value="keep@local.test">
    <span id="tel">Numero di telefono</span><input aria-labelledby="tel" type="tel" required>
    <fieldset><legend>Emergency contact</legend><label>Phone<input type="tel"></label></fieldset>
    <input aria-label="Reference email" type="email"><input hidden autocomplete="name">
    <input type="checkbox" required>Consent<button>Submit</button></form>`}));
  await page.goto('https://unfamiliar.test/careers/step/17');
  await page.addScriptTag({content:await source('fields.js')});
  const identity={name:'Alba Rossi',firstName:'Alba',lastName:'Rossi',email:'alba@local.test',phone:'+39 321 1234567'};
  const run=data=>page.evaluate(fields=>jobPilotContactScan(fields,location.href),data);
  const values=()=>page.locator('input').evaluateAll(nodes=>nodes.map(e=>e.value));
  assert.equal((await run(null)).fields.length,4);
  assert.equal((await values())[0],'');
  const result=await run(identity);
  assert.deepEqual((await values()).slice(0,7),['Alba','Rossi','keep@local.test',identity.phone,'','','']);
  assert.deepEqual(result.fields.map(f=>f.state),['filled','filled','existing','filled']);
  assert.equal(result.required,1);
  assert.ok(!JSON.stringify(result).includes(identity.phone));
  assert.ok(!await page.locator('[type=checkbox]').isChecked());
  assert.ok((await run(identity)).fields.every(f=>f.state==='existing'));
  await page.evaluate(()=>document.body.innerHTML='<input placeholder="Nome completo"><input name="telefone"><input name="email"><input type="email" aria-label="Email"><input name="password" type="password">');
  const pt=await run(identity);
  assert.deepEqual(await values(),[identity.name,identity.phone,'','','']);
  assert.equal(pt.fields.filter(f=>f.state==='ambiguous').length,2);
  await page.evaluate(()=>document.body.innerHTML='<form><input type=email><input type=password></form><input id="phoneNumber" maxlength="4"><input autocomplete="name" onchange="this.value=&quot;&quot;">');
  assert.deepEqual((await run(identity)).fields.map(f=>f.state),['review','review']);
  assert.deepEqual(await values(),['','','','']);
  assert.ok((await page.evaluate(()=>jobPilotContactScan({},'https://other.test/'))).error);
  console.log('Unfamiliar HTTPS application contact fill, preservation, validation and privacy passed.');
} finally { await browser.close(); }
