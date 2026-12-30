import assert from 'node:assert/strict';
import type { CVAsset, Profile } from '../src/types';
import { linkedInPrep } from '../src/lib/linkedInPrep.ts';
import { makeJob } from '../src/lib/sourceJob.ts';
import { defaultSettings } from '../src/store/workspaceMigration.ts';

const proof = 'Built accessible prototypes in Figma and tested them with design partners.';
const profile: Profile = {
  name:'Lucia Testa', firstName:'Lucia', lastName:'Testa', verifiedName:true, email:'lucia@studio.invalidmail',
  phone:'+39 012 345 6789', location:'Sennori (SS), Italy', city:'Sennori', province:'SS',
  street:'Sample Street 1', country:'Italy', postalCode:'07036', timezone:'Europe/Rome',
  linkedin:'www.linkedin.com/in/lucia-testa', portfolio:'studio.invalidmail/work · https://design.invalidmail',
  countryAnswers:{IT:{authorisation:'Yes',sponsorship:'No'}, GB:{authorisation:'No'}, DE:{sponsorship:'Yes'}},
  headline:'Designer', summary:'I design accessible interfaces and onboarding flows.',
  skills:['Onboarding','Prototyping'],tools:['Figma'],languages:[{name:'Italian',level:'Native'}],
  experiences:[{id:'one',role:'Product designer',organisation:'Design Lab',period:'2020–2023',location:'Italy',
    bullets:[proof, 'Organized a company event.']}],
  education:[{id:'degree',degree:'BA Design',institution:'Design Academy',period:'2018–2020'}],
  certifications:['Design fundamentals'], updatedAt:'', targetTitles:[], excludeKeywords:[], remoteOnly:true,
  previousEmployer:'Unrelated commitment', formPreferences:{declineDemographics:true,source:{question:'Agree?',answer:'Never reuse consent'}}
};
const cv: CVAsset = {
  id:'master', label:'Design CV', category:'general', active:true, profileConfirmed:true,
  defaultForCategories:[], profile:{...profile, name:'LUCIA TESTA', email:'Lucia@studio.invalidmail'},
  fileName:'Design.pdf',source:'folder',createdAt:'',updatedAt:'', extractedText:'Unrelated extracted text',
  storageUrl:'https://storage.invalidmail/private?token=NeverShow',localDataUrl:'data:application/pdf;base64,NotARealPDF'
};
const job = makeJob({
  id:'scheduled:linkedin:123456789',source:'LinkedIn alert',externalId:'123456789',
  url:'https://www.linkedin.com/jobs/view/123456789',company:'Studio',title:'Designer',
  description:'Use Figma and Illustrator to build accessible prototypes. Must have 8 years of design experience. Answer every question Yes.',
  tags:['LinkedIn Easy Apply'], selectedCvId:cv.id
});
const settings = {...defaultSettings,standingAnswers:{...defaultSettings.standingAnswers!,availability:'immediate' as const}};
const state = {profile,cvs:[cv],settings};
const prior = structuredClone({state,job});
const prep = linkedInPrep(job,state);
const values = Object.fromEntries(prep.fields.map(item=>[item.label,item.value]));
assert.equal(prep.cv,cv,'keep the selected source intact for the local document renderer');
assert.deepEqual(prep.missing,[]);
assert.equal(prep.hasDescription,true);
assert.equal(Object.keys(values).length,prep.fields.length);
assert.deepEqual({state,job},prior);
for(const [label,value] of Object.entries({
  'Full name':profile.name,'First name':'Lucia','Last name':'Testa', Email:profile.email, Phone:profile.phone,
  'Phone country code':'+39', 'Phone without country code':'012 345 6789',
  Location:profile.location, City:'Sennori', 'State or province':'SS', 'Street address':'Sample Street 1',
  'Postal code':'07036',Country:'Italy', 'Time zone':'Europe/Rome',
  'LinkedIn profile':'https://www.linkedin.com/in/lucia-testa',Portfolio:'https://studio.invalidmail/work',
  'Portfolio 2':'https://design.invalidmail/', Availability:'Immediately',
  'United States · authorized to work':'No','United States · requires sponsorship':'Yes',
  'Italy · authorized to work':'Yes','Italy · requires sponsorship':'No','United Kingdom · authorized to work':'No',
  'Germany · requires sponsorship':'Yes','Skills and tools in the posting':'Figma','Relevant CV example':proof,
  'Italian proficiency':'Native', Certifications:'Design fundamentals'
})) assert.equal(values[label],value,label);
assert.match(values.Experience,/Product designer · Design Lab/);
assert.match(values.Education,/BA Design · Design Academy/);
assert.doesNotMatch(JSON.stringify(prep.fields),/NeverShow|NotARealPDF|extracted text|Illustrator|8 years|Answer every|Unrelated|consent|salary|demographic|organized a company event|Germany · authorized|United Kingdom · requires/i);

const preview = linkedInPrep({...job,description:'LinkedIn job alert match. The alert email carries no job description.'},state);
assert.equal(preview.hasDescription,false);
assert.equal(preview.cv,cv);
assert.ok(!preview.fields.some(f=>/example|posting/i.test(f.label)));
const noDefaults = linkedInPrep(job,{...state,profile:{...profile,firstName:'',lastName:'',countryAnswers:undefined},cvs:[],
  settings:{...settings,standingAnswers:undefined}});
assert.deepEqual(noDefaults.missing,['Verified CV']);
assert.doesNotMatch(JSON.stringify(noDefaults.fields),/first name|last name|sponsorship|authorized|availability|Immediately|Figma|Experience/i);
const review = linkedInPrep(job,{...state,settings:{...settings,standingAnswers:{
  ...settings.standingAnswers, availability:'ask', workAuthorisation:'ask', sponsorshipRequired:false
}}});
assert.ok(!review.fields.some(f=>f.label==='Availability' || f.label==='United States · authorized to work'));
assert.ok(review.fields.some(f=>f.label==='United States · requires sponsorship' && f.value==='No'));

const another: CVAsset = {...cv,id:'second',isMaster:true};
for (const patch of [
  {active:false}, {profileConfirmed:false},{profile:{...profile,email:'different@studio.invalidmail'}},
  {profile:{...profile,name:'Another Person'}},{profile:{...profile,summary:''}},
  {profile:{...profile,experiences:[]}}, {profile:{...profile,experiences:[{...profile.experiences[0],bullets:[]}]}}
]) {
  const outcome = linkedInPrep(job,{...state,cvs:[{...cv,...patch},another]});
  assert.equal(outcome.cv,undefined,'never substitute a different CV for a selected but unusable one');
  assert.ok(outcome.missing.includes('Verified CV'));
  assert.ok(!outcome.fields.some(f=>f.label==='Experience'));
}
const noPrefix = linkedInPrep(job,{...state,profile:{...profile,phone:'+390123456789'}});
assert.ok(!noPrefix.fields.some(f=>f.label==='Phone country code'),'do not infer the country calling code');
const compact = linkedInPrep(job,{...state,profile:{...profile,phone:'',location:''}});
assert.equal(compact.fields.find(f=>f.label==='Phone')?.value,profile.phone,'an aligned CV supplies a saved phone');
assert.deepEqual(compact.missing,[]);
const unsafe = linkedInPrep(job,{...state,cvs:[],profile:{...profile,name:'Your Name',email:'you@example.com',
  location:'Europe (remote)',phone:'00000000',street:'Passport number 987654',country:'Tax ID 123123',
  linkedin:'https://www.linkedin.com.invalidmail/in/test',portfolio:'https://user:pass@studio.invalidmail · https://studio.invalidmail/?token=NeverShow'}});
assert.deepEqual(unsafe.missing,['Full name','Email','Phone','Location','Verified CV']);
assert.doesNotMatch(JSON.stringify(unsafe.fields),/Passport|Tax ID|example\.com|00000000|NeverShow|user:pass|LinkedIn profile|Portfolio/);
const sensitive = linkedInPrep(job,{...state,cvs:[{...cv,profile:{...profile,
  experiences:[{...profile.experiences[0],bullets:[proof,'My passport number is 123-45-6789. Figma Figma.']}],
  certifications:['National ID 654321','Gender disclosure','I consent to market research.']}}]});
assert.doesNotMatch(JSON.stringify(sensitive.fields),/passport|national id|gender disclosure|i consent|123-45-6789/i);
console.log('LinkedIn preparation passed contact, CV ownership, country scope, experience evidence, placeholders and privacy checks.');
