import assert from 'node:assert/strict';
import type { Page } from 'playwright';
import { runAgentForm, type FormTransport } from '../runner/agentForms.mts';
import { resolveAgentField } from '../runner/agentAnswers.mts';
import type { AgentMaterials } from '../src/lib/agentMaterials';

// In-memory browser and transport. No navigation, network calls or live applicant data.
const url = 'https://careers.fixture.test/jobs/123';
const title = 'Course Designer';
const company = 'Fixture';
const applicant = {email:'test@example.test',cvSha256:'test'};
const materials = {profile:applicant} as unknown as AgentMaterials;
const consent = 'Do you consent to processing your personal data for this application?';
const positive = 'Thank you for applying!';
type Case = {
  action?:string; location?:string; initial?:string; heading?:string; employer?:string; text?:string;
  response?:string; consentAnswer?:string; kind?:string; missingIdentity?:boolean;
  savedAnswers?:Record<string,string>;
};
async function run(input: Case) {
  let current = 'about:blank';
  const page = {
    url: () => current,
    goto: async (target: string) => {
      current = input.location ?? target;
      return { status:()=>200, ok:()=>true };
    },
    waitForTimeout: async () => {}
  } as unknown as Page;
  const form = input.action ?? input.location ?? input.initial ?? url;
  const control = {required:true, options:[] as string[], value:'', invalid:false, credential:false, unsupported:false, form, target:''};
  const fields = [input.missingIdentity
    ? {...control,kind:'text',label:'Reference email'}
    : {...control,kind:'email',label:'E-mail'}];
  if (input.consentAnswer != null)
    fields.push({...control,kind:input.kind ?? 'radio',label:consent,options:['Yes','No']});
  let fills = 0, reservations = 0, sends = 0;
  const transport: FormTransport = async cmd => {
    if (cmd.mode === 'fill') {
      fills++;
      fields[cmd.index].value = String(cmd.answer);
      return true;
    }
    if (cmd.mode === 'submit') { sends++; return true; }
    if (cmd.mode !== 'read') throw Error('Unexpected simulated action');
    return {
      token:'test', url:current, title:input.heading ?? title,
      text:sends ? input.response ?? positive : [
        input.heading ?? title,input.employer ?? company,input.text, input.consentAnswer != null ? consent : '', 'Submit application'
      ].join('\n'),
      fields:sends ? [] : structuredClone(fields),
      actions:sends ? [] : [{kind:'submit',text:'Submit application',url:form,target:'',method:'post',ownerMethod:'post',disabled:false,wrongForm:false,link:false,ambiguousNext:false}],
      overflow:false, unsupported:false
    };
  };
  const result = await runAgentForm(page,{
    url:input.initial ?? url, title, company, applicant, guard:async()=>{}, reserve:async()=>{ reservations++; },
    resolve:async field => {
      if (field.label === 'Reference email') return applicant.email;
      const answers = input.savedAnswers ?? (field.label === consent && input.consentAnswer ? {[field.id]:input.consentAnswer} : {});
      return resolveAgentField(field, materials, answers, async()=>{throw Error('Unexpected letter')}, null);
    }
  },transport);
  if (input.savedAnswers && result.state === 'review' && result.questions?.[0]?.label === consent)
    input.savedAnswers[result.questions[0].id] = 'Yes';
  return [result.state,fills,reservations,sends];
}

const blocked = ['blocked',0,0,0];
const reviewed = {consentAnswer:'',savedAnswers:{}};
assert.deepEqual(await run(reviewed),['review',0,0,0]);
assert.deepEqual(await run(reviewed),['confirmed',2,1,1]);
assert.deepEqual(await run({...reviewed,action:'https://careers.fixture.test/finish'}),['review',0,0,0]);
for (const kind of ['radio','select']) {
  assert.deepEqual(await run({consentAnswer:'No',kind}),blocked);
  assert.deepEqual(await run({consentAnswer:'Yes',kind}),['confirmed',2,1,1]);
}
for (const action of ['/newsletter/signup','/subscribe','/register','/apply?postingId=456',
  '/jobs/123?redirect=https://elsewhere.test/', '/jobs/123?currentJobId=456']) {
  assert.deepEqual(await run({action:new URL(action,url).href}),blocked,action);
}
for (const text of ['Start your AI interview','Please complete a voice interview to continue.',
  'We already have an application from you for this role.', 'Duplicate application.',
  'You have previously applied to this position.', 'You have already sent an application for this role.',
  'By applying, you allow us to store and share your information with other employers.',
  'By applying you grant us permission to retain your information for future vacancies.',
  'Please complete our recorded video assessment.',
  'Complete the CAPTCHA to proceed.', 'Verify you are a human.']) {
  assert.deepEqual(await run({text}),blocked,text);
}
for (const text of ['Remote within Germany only.', 'This position can only be performed from Germany.',
  'This job is open to candidates in Brazil only.']) {
  assert.deepEqual(await run({text}),['excluded',0,0,0],text);
}
for (const text of ['Remote within Italy only.', 'Remote within Germany or Italy only.',
  'This job is open to candidates in the European Union only.',
  'By applying you get access to a fully remote team.', 'We offer video assessment software to clients.']) {
  assert.deepEqual(await run({text}),['confirmed',1,1,1],text);
}
assert.deepEqual(await run({initial:'https://www.linkedin.com/jobs/view/123456789'}),blocked);
assert.deepEqual(await run({location:url+'?postingId=456'}),blocked);
assert.deepEqual(await run({missingIdentity:true}),blocked);
assert.deepEqual(await run({heading:'Senior Course Designer'}),blocked);
assert.deepEqual(await run({employer:'Different Fixture'}),blocked);
assert.deepEqual(await run({employer:'Careers at Fixture, Ltd.'}),['confirmed',1,1,1]);
assert.deepEqual(await run({heading:'Course Designer at Fixture',text:'The hiring process includes an interview.'}),['confirmed',1,1,1]);
for (const conflict of ['Your application could not be submitted. Please try again.',
  'We already have an application from you for this role.', 'Your application is not complete. Confirm your email to finish.',
  'Verify your email to complete your application.', 'Application failed.', 'Your application was not submitted.',
  'Your application was unsuccessful.', 'An error occurred submitting your application.',
  'There was a problem submitting your application.', 'Your application is pending. Please check your email to activate it.',
  'Your application has been saved as a draft.',
  'Your application has not been sent.']) {
  assert.deepEqual(await run({response:positive+'\n'+conflict}),['uncertain',1,1,1],conflict);
}
assert.deepEqual(await run({response:positive+'\nWe will review your application. Check your email for updates.'}),
  ['confirmed',1,1,1]);
console.log('Form destination, applicant identity, consent, interview and conflicting receipt guards passed offline.');
