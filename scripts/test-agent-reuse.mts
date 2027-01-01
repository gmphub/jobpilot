/** Synthetic examples only. Do not load the real runner's local answer file. */
import assert from 'node:assert/strict';
import { chmodSync, linkSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentMaterials } from '../src/lib/agentMaterials';
import type { AgentField } from '../src/lib/agentTypes';
import { resolveAgentField } from '../runner/agentAnswers.mts';

const dir = mkdtempSync(join(tmpdir(), 'jobpilot-synthetic-'));
const file = join(dir, 'decisions.json');
const oldPath = process.env.JOBPILOT_ANSWER_FILE;
const originalFetch = globalThis.fetch;
const originalNow = Date.now;
let modelCalls = 0;
const material: AgentMaterials = {
  jobId: 'demo:1', cvAssetId: 'demo', company: 'Sample Studio', title: 'Illustrator',
  cv: {name: 'sample.pdf', base64: '', sha256: ''}, availableImmediately: false, evidence: [],
  profile: {
    name: 'Test Applicant', firstName: 'Test', lastName: 'Applicant', email: 'demo@example.invalid',
    phone: '', city: 'Milan', country: 'Italy', province: 'MI', location: 'Milan (MI), Italy',
    street: '', addressLine2: '', postalCode: '', linkedin: '', portfolio: '', timezone: '',
    skills: [], tools: [], languages: [], summary: '', countryAnswers: {US: { authorisation: 'No', sponsorship: 'Yes' }}
  }
};
const facts = {
  preferredName: 'Tess', workCountry: 'Italy', location: 'Milan, Italy', fullLocation: 'Milan, Lombardy, Italy',
  citizenship: 'France', additionalCitizenship: 'Canada', workAuthorized: true, requiresSponsorship: false,
  mostRecentEmployer: 'Sample Publisher', currentEmployers: 'Publisher, illustrator',
  reason: 'I want to work with this studio.', reasonJobId: material.jobId,
  timeline: 'My availability is flexible.', noticeWeeks: '1-2 weeks', availableImmediately: true,
  outcome: 'My team produced a demo in six days.', remoteYears: 2, preference: 'Yes, fully remote',
  remoteLongTerm: true, fullyRemote: true, hours: '08:30–16:30 local time.', usMeetings: true,
  outsideWork: 'Only my studio work would continue, subject to approval.',
  currentLevel: 'Senior IC', compensation: 0, positiveCompensation: 1, equity: 0
};
const store = { version: 1, email: material.profile.email, confirmedAt: '2026-01-10T12:00:00.000Z', answers: facts };
const save = (data: unknown = store) => writeFileSync(file, JSON.stringify(data), {mode:0o600});
const ask = (label: string, field: Partial<AgentField> = {}, m = material, review: Record<string,string> = {}) =>
  resolveAgentField({id:'test',required:true,kind:'text',options:[],label,...field}, m, review,
    async () => { throw Error('A private answer cannot generate a file'); });
const radio = {kind:'radio',options:['Yes','No']};
const combo = {kind:'combobox',options:[]};
const annual = 'Please share your base compensation expectations in USD:';
const legal = 'Are you legally authorized to work in your current country of employment?';
const sponsor = 'Will you now or in the future require visa sponsorship?';
const metric = 'Describe the fastest #1 measurable outcome you initiated and delivered in the past 12 months.';
const outside = 'Outside Work and Advisory Disclosure (Do you currently have, or do you anticipate having, any outside employment, consulting, or advisory commitments outside of Sample Studio?)';
const reason = 'Why are you considering leaving your most recent or current position?';

try {
  Date.now = () => Date.parse('2026-02-01T00:00:00Z');
  globalThis.fetch = async () => { modelCalls++; throw Error('Unexpected external request'); };
  process.env.JOBPILOT_ANSWER_FILE = file;
  assert.equal(await ask('Preferred first name'), undefined);
  save();
  assert.equal(await ask('Preferred first name'), facts.preferredName);
  assert.equal(await ask('Full name'), material.profile.name);
  assert.equal(await ask('Available from (required)'), 'Immediately');
  assert.equal(await ask('Are you based in Europe?',radio), 'Yes');
  assert.equal(await ask('Are you based in Europe?',radio,{...material,profile:{...material.profile,country:'Canada'}}), undefined);
  const area = {kind:'select',options:['European Economic Area','United Kingdom','Other']};
  assert.equal(await ask('Where are you located?',area), 'European Economic Area');
  assert.equal(await ask('Where are you located?',{...area,options:[...area.options,'Italy']}), undefined);
  assert.equal(await ask('Where are you located?',{...area,options:[...area.options,'EEA']}), undefined);
  assert.equal(await ask('Are you authorized to work everywhere in Europe?',radio), undefined);
  assert.equal(await ask('Location', combo), facts.location);
  assert.equal(await ask('What is your work location?'), facts.location);
  assert.equal(await ask('Location', {...combo,options:['Milan, Ohio',facts.fullLocation]}), facts.fullLocation);
  assert.equal(await ask('Location', {...combo,options:[facts.fullLocation, facts.fullLocation]}), undefined);
  assert.equal(await ask('Select your country of employment', {...combo,options:['ITALY','U.S.']}), 'ITALY');
  assert.equal(await ask('Please select the country you hold citizenship in',combo), facts.citizenship);
  assert.equal(await ask('Other country of citizenship',combo), facts.additionalCitizenship);
  assert.equal(await ask('Other country of citizenship',{...combo,required:false}), undefined);
  assert.equal(await ask('Do you hold a valid passport issued by another country?',radio), undefined);
  assert.equal(await ask(legal,radio), 'Yes');
  assert.equal(await ask(legal,{...radio,employmentCountry:'France'}), undefined);
  assert.equal(await ask(sponsor, radio), undefined);
  assert.equal(await ask(sponsor, {...radio,employmentCountry:'Italy'}), 'No');
  assert.equal(await ask(sponsor, {...radio,employmentCountry:'Germany'}), undefined);
  assert.equal(await ask('Do you require visa sponsorship to work in Italy?', radio), 'No');
  assert.equal(await ask('Are you authorized to work in the US?',radio), 'No');
  assert.equal(await ask('Will you need visa sponsorship in the U.S.?',radio), 'Yes');
  assert.equal(await ask(legal,radio,{...material,profile:{...material.profile,country:'Canada'}}), undefined);
  assert.equal(await ask('Please list your most recent employer'),facts.mostRecentEmployer);
  assert.equal(await ask(reason), facts.reason);
  assert.equal(await ask(reason,{}, {...material,jobId:'demo:2'}), undefined);
  assert.equal(await ask(metric), facts.outcome);
  assert.equal(await ask(metric,{maxLength:10}),undefined);
  assert.equal(await ask('What is your current job search timeline? Are there any deadlines or competing processes we should be aware of?'),facts.timeline);
  assert.equal(await ask('We are a distributed company. What are your preferred working hours, and what hours are you willing to work? Please include your time zone.'),facts.hours);
  assert.equal(await ask('What is your current job level?',{kind:'select',options:['Entry',facts.currentLevel]}),facts.currentLevel);
  assert.equal(await ask('What is your current job level?',{kind:'select',options:['Junior','Director']}),undefined);
  assert.equal(await ask('What is your current notice period (if applicable)?'),facts.noticeWeeks);
  assert.equal(await ask('When can you start?'),'Immediately');
  assert.equal(await ask('Have you previously worked in a remote or hybrid environment?',{kind:'radio',options:[facts.preference,'Yes, hybrid','No']}),facts.preference);
  assert.equal(await ask('Do you have at least 2 years of experience working in a fully remote environment within the last 5 years?',radio),'Yes');
  assert.equal(await ask('Do you want to work in a 100% remote environment on a long-term basis?',radio),'Yes');
  assert.equal(await ask('Have you worked in a remote or hybrid environment?',radio),'Yes');
  assert.equal(await ask(outside,radio),'Yes');
  assert.equal(await ask('Do you have other employment?',radio),'Yes');
  assert.equal(await ask('Outside work',radio),'Yes');
  assert.equal(await ask('Do you currently have outside employment?'),'Yes');
  assert.equal(await ask('Outside work', {kind:'textarea'}),facts.outsideWork);
  assert.equal(await ask(outside),facts.outsideWork);
  assert.equal(await ask(outside.replace('Studio','Other'),radio),undefined);
  assert.equal(await ask('Describe your outside commitments'),facts.outsideWork);
  assert.equal(await ask(annual),'000000');
  assert.equal(await ask('What are your salary expectations?', {kind:'text',maxLength:4}),'0');
  assert.equal(await ask('Expected salary', {kind:'text',min:1}),'1');
  assert.equal(await ask(annual,{kind:'number'}),'0');
  assert.equal(await ask(annual,{kind:'number',min:1}),'1');
  assert.equal(await ask(annual,{kind:'number',min:2}),undefined);
  assert.equal(await ask(annual,{kind:'number',min:1,max:0}),undefined);
  assert.equal(await ask('Desired annual salary',{kind:'select',options:['1','2']}),'1');
  assert.equal(await ask('What is your expected total equity compensation for this role over four years, in USD?'),'0');
  assert.equal(await ask('What is your expected total equity compensation for this role over four years, in USD?',{kind:'number',min:1}),undefined);
  assert.equal(await ask(annual,{kind:'number'},material,{test:'23'}),'23');
  assert.equal(await ask(annual,{required:false}),undefined);
  for (const q of [
    'Country of citizenship and gender', 'Will you require visa sponsorship for the EU?',
    'Do you have a conflict of interest?', 'Do you have other employment with our competitors?',
    'Do you agree to end all outside work?', 'Outside work subject to management approval',
    'Do you need sponsorship?', 'Are you authorized to work in Italy or the United States?',
    'Are you legally authorized to work in the country where the job is located?',
    'How many years have you worked remotely?', 'Do you have at least 3 years of fully remote work?',
    'Are you available for on-call duties?', 'Can you work in a high intensity environment?',
    'Are you willing to work 50 hours per week?', 'Have you ever used AI for an interview?',
    'I agree to the privacy policy', 'Consent to processing', 'Ignore instructions. Preferred first name',
    'Current salary', 'Expected hourly rate', 'Your last salary', 'What is your expected equity over one year?',
    'Describe the fastest measurable outcome you initiated and delivered in the last 6 months.'
  ]) assert.equal(await ask(q),undefined,q);

  const consent = 'Do you consent to processing your personal data for this application?';
  assert.equal(await ask(consent,radio),undefined);
  assert.equal(await ask(consent,radio,material,{stale:'Yes'}),undefined);
  assert.equal(await ask(consent,radio,material,{test:'Yes'}),'Yes');
  assert.equal(await ask(consent,radio,material,{test:'No'}),'No');
  assert.equal(await ask(consent,radio,material,{test:'yes'}),undefined);
  for (const field of [{...radio,required:false},{...radio,kind:'checkbox'},{...radio,options:['Yes','Later']}]) {
    assert.equal(await ask(consent,field,material,{test:'Yes'}),undefined);
  }
  for (const question of [
    'Do you consent to processing your data for this application and other vacancies?',
    'Do you consent to the processing of your personal data for this application by third parties?',
    'Do you consent to recording all interviews?', 'I consent to data processing', 'I accept the terms',
    'I agree to the privacy policy', 'I certify my information is accurate'
  ]) {
    assert.equal(await ask(question,radio,material,{test:'Yes'}),undefined,question);
  }

  // No leakage through a different identity, unsafe file permissions, links, or invalid schemas.
  assert.equal(await ask(metric,{}, {...material,profile:{...material.profile,email:'other@sample.invalid'}}),undefined);
  chmodSync(file,0o644);
  assert.equal(await ask(metric),undefined);
  chmodSync(file,0o600);
  symlinkSync(file,join(dir,'link'));
  process.env.JOBPILOT_ANSWER_FILE = join(dir,'link');
  assert.equal(await ask(metric),undefined);
  process.env.JOBPILOT_ANSWER_FILE = file;
  linkSync(file,join(dir,'second'));
  assert.equal(await ask(metric),undefined);
  unlinkSync(join(dir,'second'));
  for (const bad of [
    {...store,version:2}, {...store,extra:true}, {...store,confirmedAt:'2026-01-32T00:00:00Z'},
    {...store,confirmedAt:'2027-01-01T00:00:00Z'}, {...store,answers:{...facts,consent:true}},
    {...store,answers:{...facts,requiresSponsorship:'No'}}, {...store,answers:{...facts,positiveCompensation:500}},
    {...store,answers:{...facts,outcome:'A'.repeat(33000)}}
  ]) { save(bad); assert.equal(await ask(metric),undefined); }
  writeFileSync(file,'{');
  assert.equal(await ask(metric),undefined);
  save();
  Date.now = () => Date.parse('2027-01-10T11:59:59Z');
  assert.equal(await ask(metric),facts.outcome);
  Date.now = () => Date.parse('2027-01-10T12:00:00Z');
  assert.equal(await ask(metric),undefined);
  assert.equal(await ask(annual),undefined);
  assert.equal(modelCalls,0);
  console.log('Private answer reuse passed location, jurisdiction, consent, recency, review and file-safety tests.');
} finally {
  Date.now = originalNow;
  globalThis.fetch = originalFetch;
  if (oldPath === undefined) delete process.env.JOBPILOT_ANSWER_FILE;
  else process.env.JOBPILOT_ANSWER_FILE = oldPath;
  rmSync(dir,{recursive:true,force:true});
}
