import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runEmailApplication } from '../runner/applicationEmail.mts';
import { savedDesignAnswer } from '../runner/designAnswers.mts';
import { resolveAgentField } from '../runner/agentAnswers.mts';
import type { AgentTask } from '../src/lib/agentDesk';
const dir = mkdtempSync(join(tmpdir(),'jobpilot-email-'));
const file = join(dir,'sender.json');
const profile = {email:'designer@example.org',name:'Joséphine Designer',portfolio:'https://example.org/design'};
const job = {id:'sample1',company:'Studio',title:'Designer',url:'https://careers.studio.example/openings/14',
  description:'Remote. Email your CV to careers@studio.example with "Designer" as the subject.'};
const pdf = Buffer.from('%PDF-1.6\nTest');
const cv = {name:'file.pdf',base64:pdf.toString('base64'),sha256:createHash('sha256').update(pdf).digest('hex')};
const task = {...job,key:'one',token:'example',answers:{},email:job,
  materials:{profile,jobId:job.id,title:job.title,company:job.company,cv}} as unknown as AgentTask;
const facts = {version:1,email:profile.email,confirmedAt:new Date().toISOString(),answers:{
  gbp1000Days:'2',gbp2000Days:'4',chartDesignExample:'A chart detail I like.',progressContribution:'Built the charts.',
  progressSampleUrl:'https://example.org/details'}};
const field = (label:string) => ({id:'form1',label,required:true,options:[],kind:'text'});
const days = 'How many days a week could you give us at £1,000 a month, and at £2,000 a month?';
const choose = (label:string) => savedDesignAnswer(field(label),task.materials,facts);
assert.equal(choose('How many days per week can you work for GBP 1000 per month?'),'2');
assert.equal(choose('How many days a week can you commit at £2,000 a month?'),'4');
assert.match(String(await resolveAgentField(field(days),task.materials,{},async()=>{throw Error()},facts)),/^2 days.*4 days/);
assert.equal(choose('Name a product whose charts or numbers you find beautiful. Point to one detail and say what it gets right.'),facts.answers.chartDesignExample);
assert.match(choose('Link to your portfolio and to the best-looking number-heavy screen you designed. What was your own part in it?')!,/Built the charts/);
for (const q of [days.replace('£','$'),days.replace('a month','a year'),days+' Do you agree?',days.replace('days','hours'),
  days.replace('2,000','3,000'),'Your daily rate?', 'How many days per week can you work?']) assert.equal(choose(q),undefined);
assert.equal(savedDesignAnswer({...field(days),maxLength:9},task.materials,facts),undefined);
assert.equal(savedDesignAnswer(field(days),task.materials,{...facts,email:'other@example.org'}),undefined);

const previous = {fetch:globalThis.fetch,mail:process.env.JOBPILOT_MAIL_FILE,answers:process.env.JOBPILOT_ANSWER_FILE};
const events:string[] = [];
const gate = {async guard(){events.push('guard')},async reserve(){events.push('reserve')}};
const run = (t=task) => runEmailApplication(t,gate);
const fresh = (title:string) => ({...task,title,email:{...job,title},materials:{...task.materials,title}});
let result = 'ok', message = '';
try {
  delete process.env.JOBPILOT_ANSWER_FILE;
  process.env.JOBPILOT_MAIL_FILE = file;
  globalThis.fetch = async (url,init) => {
    assert.equal(init?.redirect,'error');
    if (url==='https://oauth2.googleapis.com/token') {
      events.push('refresh');
      return Response.json({access_token:'token',token_type:'Bearer',
        scope:'openid email https://www.googleapis.com/auth/gmail.send'+(result==='read'?' gmail.readonly':'')});
    }
    if (url==='https://openidconnect.googleapis.com/v1/userinfo') {
      events.push('identity');
      return Response.json({email_verified:true,email:result==='wrong'?'other@example.org':profile.email});
    }
    assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
    events.push('send');
    message = Buffer.from(JSON.parse(String(init?.body)).raw,'base64url').toString();
    if (result==='timeout') throw Error('lost acknowledgement');
    if (result==='refused') return new Response(null,{status:403});
    return Response.json({id:result==='no-id'?'':'sample',labelIds:result==='draft'?['DRAFT']:['SENT']});
  };
  assert.equal((await run()).state,'blocked');
  writeFileSync(file,JSON.stringify({version:1,email:profile.email,clientId:'demo.apps.googleusercontent.com',
    clientSecret:'secret',refreshToken:'fake'}),{mode:0o600});
  chmodSync(file,0o644);
  assert.equal((await run()).state,'blocked');
  chmodSync(file,0o600);
  assert.equal((await run({...task,url:'https://other.example/job'})).state,'blocked');
  assert.equal((await run({...task,materials:{...task.materials,cv:{...cv,sha256:'bad'}}})).state,'blocked');
  for (const description of [
    'Please do not ever send your CV to careers@studio.example.',
    'Never, under any circumstances, send your CV to careers@studio.example.',
    'Please do not, under any condition, send your CV to careers@studio.example.',
    'We are unable to accept applications by email. Send your CV to careers@studio.example.',
    'Please refrain from sending applications by email. Send your CV to careers@studio.example.',
    'If requested, send your CV to careers@studio.example.',
    'Only shortlisted applicants should send your CV to careers@studio.example.',
    'Once invited, please email your CV to careers@studio.example.',
    'Unless we contact you, do not send your CV to careers@studio.example.',
    'Please wait until invited to send your CV to careers@studio.example.',
    'Email submissions are prohibited. Send your CV to careers@studio.example.',
    'We will not review applications sent by email. Send your CV to careers@studio.example.',
    'We no longer accept applications by email. Send your CV to careers@studio.example.',
    'No applications by email. Send your CV to careers@studio.example.',
    'We do not accept new applications by email. Send your CV to careers@studio.example.',
    'Applications via email are closed. Send your CV to careers@studio.example.',
    'Email applications will no longer be accepted. Send your CV to careers@studio.example.'
  ]) {
    assert.equal((await run({...task,email:{...job,description}})).state,'blocked',description);
  }
  assert.deepEqual(events,[]);
  for (result of ['read','wrong']) assert.equal((await run()).state,'blocked');
  assert.ok(!events.includes('reserve'));
  result = 'ok';
  await assert.rejects(runEmailApplication(fresh('Changed'),{...gate,async reserve(){throw Error('paused')}}));
  assert.ok(!events.includes('send'));
  events.length = 0;
  assert.equal((await run({...task,email:{...job,description:'No prior experience required. '+job.description}})).state,'confirmed');
  assert.deepEqual(events,['guard','refresh','identity','guard','reserve','send']);
  assert.match(message,/^To: careers@studio.example\r$/m);
  assert.match(message,/^Subject: =\?UTF-8\?B\?RGVzaWduZXI=\?=/m);
  assert.doesNotMatch(message,/secret|token|Bcc:|Cc:/i);
  assert.equal((await run({...task,key:'other-board'})).state,'blocked');
  assert.equal(events.filter(x=>x==='send').length,1);
  const joint = fresh('Joint');
  joint.email.description=job.description.replace('your CV','your CV and a cover letter');
  assert.equal((await run(joint)).state,'blocked');
  assert.equal((await runEmailApplication(joint,{...gate,async fetchLetter(){return {file:cv}}})).state,'confirmed');
  assert.equal(message.match(/Content-Disposition: attachment/g)?.length,2);
  assert.match(message,/CoverLetter.pdf/);
  const review = fresh('Board');
  review.email.url = review.url = 'https://board.example/role';
  const held = await run(review);
  assert.equal(held.state,'review');
  review.answers[held.questions[0].id]='careers@studio.example';
  const edited = structuredClone(review);
  edited.email.description = 'Updated. '+job.description;
  assert.equal((await run(edited)).state,'review');
  assert.equal((await run(review)).state,'confirmed');
  for (result of ['timeout','refused','draft','no-id']) {
    events.length=0;
    const other = fresh('Designer '+result);
    assert.equal((await run(other)).state,'uncertain');
    assert.equal((await run(other)).state,'blocked');
    assert.equal(events.filter(x=>x==='send').length,1);
  }
  console.log('Email identity, scope, PDFs, single dispatch, ambiguous outcomes and saved design answers passed offline.');
} finally {
  globalThis.fetch = previous.fetch;
  if (previous.mail) process.env.JOBPILOT_MAIL_FILE=previous.mail; else delete process.env.JOBPILOT_MAIL_FILE;
  if (previous.answers) process.env.JOBPILOT_ANSWER_FILE=previous.answers; else delete process.env.JOBPILOT_ANSWER_FILE;
  rmSync(dir,{recursive:true,force:true});
}

// Exercise the exact transport used by the Worker with no desktop credentials,
// no credentials or message contents in results, and no outbound connections.
async function testCloudTransport() {
  const {dispatchApplication,dispatchSelfTest,emailClaimKey,validSender,verifySender} =
    await import('../runner/emailDispatch.mts');
  const credentials = {version:1 as const,email:profile.email,clientId:'demo.apps.googleusercontent.com',
    clientSecret:'dummy-client-secret',refreshToken:'dummy-credential'};
  const claimKey = emailClaimKey(credentials.email,job.company,job.title);
  assert.equal(claimKey,createHash('sha256').update('["designerexampleorg","studio","designer"]').digest('hex'));
  assert.equal(claimKey,emailClaimKey('DESIGNER@example.org','Studio.','De-signer'));
  assert.equal(validSender(credentials,profile.email),true);
  assert.equal(validSender(credentials,'other@example.org'),false);
  for (const bad of [null,{},[],{...credentials,version:2},{...credentials,refreshToken:''},
    {...credentials,recipient:'contact@example.org'},{...credentials,clientId:'untrusted'},
    {...credentials,email:profile.email+'\r\nBcc: other@example.org'}]) {
    assert.equal(validSender(bad,credentials.email),false);
  }
  const claims = new Set<string>();
  const claim = async (key:string) => {
    events.push('claim');
    if (claims.has(key)) return false;
    claims.add(key);
    return true;
  };
  const once = () => claim('delivery-test');
  const calls = {credentials,claim,facts:{}};
  const sent:string[]=[];
  let mode = '';
  const before = globalThis.fetch;
  try {
    globalThis.fetch = async (url,options) => {
      assert.equal(options?.redirect,'error');
      const request = new Request(url,options);
      if (url==='https://oauth2.googleapis.com/token') {
        events.push('refresh');
        assert.equal((await request.formData()).get('refresh_token'),credentials.refreshToken);
        if (mode==='token-failed') throw Error(credentials.refreshToken);
        return Response.json({access_token:'access',token_type:'Bearer',
          scope:'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/gmail.send'+
            (mode==='overbroad'?' https://www.googleapis.com/auth/gmail.readonly':'')});
      }
      assert.equal(request.headers.get('authorization'),'Bearer access');
      if (url==='https://openidconnect.googleapis.com/v1/userinfo') {
        events.push('identity');
        return Response.json({email_verified:mode!=='unverified',email:mode==='wrong'?'other@example.org':profile.email});
      }
      assert.equal(request.method,'POST');
      assert.equal(url,'https://gmail.googleapis.com/gmail/v1/users/me/messages/send');
      events.push('send');
      const data = await request.json() as {raw:string};
      sent.push(Buffer.from(data.raw,'base64url').toString('utf8'));
      if (mode==='timeout') throw Error(credentials.clientSecret);
      return Response.json({id:'simulated',labelIds:['SENT','INBOX']});
    };
    events.length=0;
    assert.equal(await verifySender(credentials),true);
    assert.deepEqual(events,['refresh','identity']);
    for (mode of ['wrong','overbroad','unverified','token-failed']) {
      assert.equal(await verifySender(credentials),false);
      assert.equal(await dispatchSelfTest(credentials,once),'blocked');
      assert.equal((await dispatchApplication(task,gate,calls)).state,'blocked');
    }
    mode='';
    assert.equal(await dispatchSelfTest(credentials,async()=>{throw Error(credentials.clientSecret)}),'blocked');
    assert.equal(claims.size,0);
    assert.equal(sent.length,0);
    events.length=0;
    assert.equal(await dispatchSelfTest(credentials,once),'confirmed');
    assert.deepEqual(events,['refresh','identity','claim','send']);
    assert.equal(await dispatchSelfTest(credentials,once),'blocked');
    assert.equal(sent.length,1);
    assert.deepEqual(sent[0].match(/^(?:To|Cc|Bcc): .*$/gim),['To: '+credentials.email]);
    assert.match(sent[0],/^From: .*<designer@example.org>\r$/m);
    const subject = sent[0].split('Subject: ')[1].split('\r\nDate: ')[0];
    assert.equal(subject.split('\r\n ').map(part=>Buffer.from(part.slice(10,-2),'base64').toString()).join(''),
      'JobPilot cloud delivery test JP-CLOUD-01');
    assert.doesNotMatch(sent[0],/multipart|attachment|@studio\.example|dummy-credential|dummy-client-secret/i);
    assert.equal((await dispatchApplication(task,gate,{...calls,claim:async()=>{throw Error(credentials.refreshToken)}})).state,'blocked');
    assert.equal(sent.length,1);
    const other = structuredClone(task);
    other.url=other.email!.url='https://studio.example/other-board';
    other.key='other-board';
    const attempts = await Promise.all([task,other].map(t=>dispatchApplication(t,gate,calls)));
    assert.deepEqual(attempts.map(a=>a.state).sort(),['blocked','confirmed']);
    assert.deepEqual([...claims],['delivery-test',claimKey]);
    assert.equal(sent.length,2);
    assert.match(sent[1],/^To: careers@studio.example\r$/m);
    assert.match(sent[1],/^Content-Disposition: attachment/m);
    assert.doesNotMatch(JSON.stringify(attempts),/@|dummy-|simulated/);
    mode='timeout';
    assert.equal(await dispatchSelfTest(credentials,()=>claim('uncertain-test')),'uncertain');
    assert.equal(await dispatchSelfTest(credentials,()=>claim('uncertain-test')),'blocked');
    const interrupted = fresh('Unconfirmed');
    assert.equal((await dispatchApplication(interrupted,gate,calls)).state,'uncertain');
    assert.equal((await dispatchApplication(interrupted,gate,calls)).state,'blocked');
    assert.equal(sent.length,4);
    console.log('Offline cloud sender passed identity, restricted delivery test, concurrent aliases and lost confirmation.');
  } finally { globalThis.fetch=before; }
}
await testCloudTransport();
