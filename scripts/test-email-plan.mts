import assert from 'node:assert/strict';
import { byEmailOnly } from '../src/lib/emailApplication.ts';
import { planEmail } from '../src/lib/emailPlan.ts';

const address = 'team@lumen.example';
const brief = [
  'Your three short answers',
  'Email these to with “Interface designer” as the subject.',
  '1. Link to your portfolio and a number-heavy screen you designed. What was your own part in it?',
  '2. Name a product with beautiful charts. Explain one detail.',
  '3. How many days a week could you offer for £1,000 per month and for £2,000 per month?',
  'Your application comes by email to our company.'
].join('\n');
const job = {id:'board:9',company:'Lumen',title:'Designer',url:'https://board.example/jobs/9',description:brief};
const profile = {name:'Sam Lee',email:'sam@sample.example',portfolio:'https://sample.example/work · https://sample.example/blog'};
const evidence = {vacancyRecipient:address,recipientJobId:job.id};
const saved = {
  progressSampleUrl:'https://sample.example/work/results.png',
  progressContribution:'I designed the results view.',
  chartDesignExample:'In Atlas, paired labels make it easy to compare intervals.',
  gbp1000Days:'2',gbp2000Days:'4'
};
const plan = (description:string, facts:Record<string,unknown>={}, answers:Record<string,string>={}, url=job.url) =>
  planEmail({...job,description,url},profile,facts,answers);
function questions(result:ReturnType<typeof planEmail>) {
  assert.equal(result.state,'review');
  assert.ok(result.questions.every(q=>q.label && q.options.length===0));
  return result.questions.map(q=>q.id);
}
assert.ok(byEmailOnly(brief));
assert.deepEqual(questions(plan(brief,saved)),['email:recipient']);
assert.deepEqual(questions(plan(brief,{...saved,...evidence,recipientJobId:'other'})),['email:recipient']);
assert.deepEqual(questions(plan(brief,evidence)),Object.keys(saved).map(key=>'email:'+key));
const reviewed = Object.fromEntries(Object.entries(saved).map(([k,v])=>['email:'+k,v]));
const actual = plan(brief,{...evidence,...saved});
assert.equal(actual.state,'ready');
assert.equal(actual.to,address);
assert.equal(actual.subject,'Interface designer');
assert.equal(actual.attachCV,false);
for(const value of [saved.progressSampleUrl,saved.progressContribution,saved.chartDesignExample,'2 days','4 days','https://sample.example/work']) assert.ok(actual.body.includes(value));
assert.ok(!actual.body.includes('sample.example/blog'));
assert.deepEqual(plan(brief,{}, {...reviewed,'email:recipient':address}),actual);
assert.deepEqual(plan(brief.replace('to with','to '+address+' with'),{...saved,...evidence}),actual);

for (const monthly of [
  '£1,000 a month, and at £2,000 a month',
  'GBP 1000 per month and GBP 2000 per month',
  '£1,000 and £2,000 monthly'
]) assert.deepEqual(plan(brief.replace('£1,000 per month and for £2,000 per month',monthly),{...saved,...evidence}),actual);

const cv = 'Please email your CV to '+address+' with "New hire" as the subject line.';
const site = 'https://careers.lumen.example/job/9';
assert.deepEqual(questions(plan(cv)),['email:recipient']);
const ready = plan(cv,{}, {},site);
assert.equal(ready.state,'ready');
assert.equal(ready.subject,'New hire');
assert.equal(ready.attachCV,true);
assert.equal(ready.to,address);
assert.deepEqual(plan(cv,{}, {'email:recipient':address}),ready);
assert.equal(plan('Send your resume to '+address+'.',evidence).state,'ready');
assert.equal(plan('Apply by email to '+address+'. Attach your CV.\nSubject: Course editor 42',evidence).state,'ready');
for(const text of [
  'Email us for help applying.','Apply online. '+cv,'Do not '+cv,'Never email your CV to '+address,
  'Please email your CV to privacy@lumen.example.', 'Applications by email only. Contact us for help.',
  cv+'\nBcc: other@lumen.example',cv+'\nSubject: Something else',cv+'\nCC: '+address,
  cv+' Send your salary expectations.',cv+' Include a cover letter.',cv+' What are your skills?',
  cv.replace(address,address+', extra@lumen.example'),cv.replace(address,address+'%0d%0aBcc:other'),
  cv.replace('New hire','New\nhire'),cv.replace('New hire','<b>Apply</b>'),
  brief+'\n4. Provide a work permit.',brief.replace('£2,000','£5,000')
]) assert.notEqual(plan(text,{...saved,...evidence}).state,'ready',text);
assert.notEqual(plan(cv,{}, {},'https://lumen.example.attacker.test/9').state,'ready');
assert.notEqual(plan(cv.replace(address,'team@attacker.test'),{}, {},site).state,'ready');
assert.notEqual(plan(cv,{...evidence,vacancyRecipient:'different@lumen.example'}).state,'ready');
assert.notEqual(plan(cv,{}, {'email:recipient':'other@lumen.example'}).state,'ready');
for(const bad of [address+'\nBcc: x@lumen.example',address+',extra@lumen.example','mailto:'+address,'user@localhost']) {
  assert.notEqual(plan(brief,{...saved,...evidence,vacancyRecipient:bad}).state,'ready');
  assert.notEqual(plan(brief,saved,{'email:recipient':bad}).state,'ready');
}
for (const patch of [{gbp1000Days:'8'},{gbp2000Days:'1'},{gbp1000Days:'0'},{progressSampleUrl:'file:///tmp/private'},{chartDesignExample:'test\r\nBcc: x'}]) {
  assert.notEqual(plan(brief,{...saved,...evidence,...patch}).state,'ready');
}
assert.equal(byEmailOnly('Send your CV to https://forms.example/9'),false);
for (const text of [
  'Please email your CV to '+address+' and list your preferred rate.',
  'Email your CV to '+address+' along with a short introduction.',
  'Email your CV to '+address+'. Send a copy to our entire team.',
  'Email your CV to '+address+'. Do not send your CV by email.',
  'Email your CV to '+address+'. Also call the hiring manager.',
  'Email your CV to '+address+'. No attachments allowed.',
  'Send your CV to '+address+'. Use “New hire” as your subject. Include the project code.',
  brief.replace('per month','per year').replace('per month','per year'),
  brief.replace('days a week','hours a week'),
  brief.replace('number-heavy screen','checkout screen'),
  brief+' State your earliest start date.',
  brief.replace('£1,000 per month','£1,000 per day'),
  brief.replace('£2,000 per month','£2,000 per quarter'),
  brief.replace('£1,000','EUR 1,000'),
  brief.replace('£2,000','USD 2,000'),
  brief.replace('£2,000 per month','£2,000 every other month'),
]) assert.notEqual(plan(text,{...saved,...evidence}).state,'ready',text);
assert.equal(plan('Please email your CV to: '+address+'.',{}, {},site).state,'ready');
assert.equal(plan('Email your CV to '+address+'.\nSubject: “New hire”',{}, {},site).state,'ready');
assert.notEqual(plan('Email your CV to team@lumen.example.attacker.test.',{}, {},'https://lumen.example.attacker.test/9').state,'ready');
assert.notEqual(plan('Email your CV to. Privacy contact '+address+'.',{}, {},site).state,'ready');

console.log('Email plans require an exact recipient, complete supported instructions and safe, single-recipient content.');
