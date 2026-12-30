import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { approveBatch, type BatchManifest, type StoredApplicationBatch } from '../src/lib/batchApproval';
import { runApprovedBatch } from '../runner/batchExecution.mts';
import { submitSelected } from '../runner/selected.mts';

const fixture = await mkdtemp(join(tmpdir(), 'jobpilot-batch-'));
const browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
try {
  const ctx = await browser.newContext({serviceWorkers:'block'});
  const pdf = Buffer.from('%PDF-1.4 fixture');
  const hash = (v:string|Buffer) => createHash('sha256').update(v).digest('hex');
  const ownerId = 'synthetic-owner', at = new Date().toISOString();
  const letter = 'I design online learning experiences.';
  const manifest: BatchManifest = {
    version:1, ownerId, createdAt:at,
    items:['one','captcha','two'].map(jobId => ({
      jobId, employer:'Fixture Labs', title:'Learning Designer',
      sourceUrl:'https://source.invalid/' + jobId, employerUrl:'https://jobs.lever.co/fixture/'+jobId+'/apply',
      employerUrlVerified:true, cvAssetId:'test-cv', cvSha256:hash(pdf), coverLetterSha256:hash(letter),
      jobSnapshotSha256:hash(jobId), answersComplete:true, eligible:true, blockers:[],
      answers:[{question:'Preferred hours',answer:'40',source:'user-entered',confidence:'high'}],
      eligibility:(['location','workAuthorization','sponsorship','salary','availability','consent'] as const)
        .map(key=>({key,value:'Reviewed '+key,source:'owner-entered',confirmed:true}))
    }))
  };
  const approval=await approveBatch(manifest,ownerId,at);
  const batch:StoredApplicationBatch={id:'fixture-batch',state:'approved',manifest,approval,
    manifestSha256:approval.manifestSha256,createdAt:at,updatedAt:at,
    execution:Object.fromEntries(manifest.items.map(i=>[i.jobId,{jobId:i.jobId,status:'queued',updatedAt:at}]))};
  const auth={batchId:batch.id,ownerId,manifestSha256:approval.manifestSha256,batch};
  const sent:string[]=[];
  const denied:string[]=[];
  let writes=0, claims=0;
  let formAttrs='method="post"', buttonAttrs='', notice='';
  await ctx.exposeBinding('fixtureWrite',()=>{writes++;});
  await ctx.route('**/*',route=>{
    const url=route.request().url();
    const item=manifest.items.find(x=>x.employerUrl===url);
    if (!item) {denied.push(url);return route.abort();}
    if(route.request().method()==='POST'){
      sent.push(item.jobId);
      return route.fulfill({contentType:'text/html',body:'<h2>Thank you for applying!</h2>'});
    }
    return route.fulfill({contentType:'text/html',body:item.jobId==='captcha'?'<p>Verify you are human</p>':
      '<h1>Learning Designer</h1><p>Fixture Labs</p>'+notice+'<form '+formAttrs+'><label>Full name<input name="name" required></label>'+
      '<input type="email" required><input type="file" name="resume" required><button type="submit" '+buttonAttrs+'>Submit application</button></form>'+
      '<script>document.addEventListener("input",()=>window.fixtureWrite(),true)</script>'});
  });
  const run = async (item:typeof manifest.items[number], authorization:typeof auth, changedPdf=false, guard=async()=>true) => {
    const page=await ctx.newPage();
    try {
      const receipt = await submitSelected(page, {id:randomUUID(),jobId:item.jobId,draftId:'draft-'+item.jobId,url:item.employerUrl,
        title:item.title,company:item.employer,name:'Test Person',email:'person@fixturelabs.org',phone:'',file:'Test.pdf',
        formAnswers:item.answers,coverLetter:letter,fileSha256:item.cvSha256},fixture, async()=>true,
        {preparation:8500,challengeWait:1,humanWait:1200,confirmation:2200},
        async()=>(changedPdf?Buffer.from('%PDF-Changed'):pdf).toString('base64'),authorization,
        async()=>{claims++;return true;},guard);
      if (receipt.result!=='confirmed' && page.url()!=='about:blank') {
        console.log(item.jobId,receipt.result,receipt.message,
          await page.locator('input').evaluateAll(nodes=>nodes.map(n=>[n.type,!!n.value])));
      }
      return receipt;
    } finally {await page.close();}
  };
  for (const kind of ['destination','answer','consent','pdf','provenance','letter','revoked']) {
    const altered=structuredClone(auth);
    const item=altered.batch.manifest.items[0];
    if(kind==='destination') item.employerUrl+='?wrong';
    if(kind==='answer') item.answers[0].answer='99';
    if(kind==='provenance') item.answers[0].source='generated';
    if(kind==='consent') item.eligibility[5].confirmed=false;
    if(kind==='letter') item.coverLetterSha256=hash('replaced');
    const result=await run(item,altered,kind==='pdf',async()=>kind!=='revoked');
    assert.equal(result.result,'blocked',kind);
    assert.deepEqual([writes,claims,sent.length],[0,0,0],kind+' must stop before any disclosure');
  }
  for (const [attrs, button] of [
    ['method="get"', ''], ['', ''], ['method="post"', 'formmethod="get"'],
    ['method="post" action="https://elsewhere.invalid/collect"', ''],
    ['method="post"', 'formaction="/company/jobs/12345"']
  ]) {
    formAttrs=attrs;
    buttonAttrs=button;
    const unsafe=await run(manifest.items[0],auth);
    assert.equal(unsafe.result,'blocked',attrs+' '+button);
    assert.deepEqual([writes,claims,sent.length],[0,0,0]);
  }
  formAttrs='method="post"';
  buttonAttrs='';
  for (notice of [
    'By applying, you allow us to store and share your information with other employers.',
    'Remote within Germany only.', 'You have previously applied to this position.'
  ]) {
    const changed=await run(manifest.items[0],auth);
    assert.equal(changed.result,'blocked',notice);
    assert.deepEqual([writes,claims,sent.length],[0,0,0]);
  }
  notice='';
  // A separate site search must never be treated as the application form.
  notice='<form method="get" action="/search"><input type="search"></form>';
  const result=await runApprovedBatch(batch,{ownerId,persist:async()=>{},execute:(item,a)=>run(item,a)});
  assert.deepEqual(result.confirmed,['one','two'], JSON.stringify(result.execution));
  assert.deepEqual(result.blocked,['captcha']);
  assert.deepEqual(sent,['one','two']);
  assert.equal(claims,2);
  assert.deepEqual(denied,[]);
  console.log('One approval, two intercepted form receipts, one isolated challenge. Seven authorization changes and eight live form changes stopped before disclosure.');
} finally {
  await browser.close();
  await rm(fixture,{recursive:true,force:true});
}
