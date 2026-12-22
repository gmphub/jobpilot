import assert from 'node:assert/strict';
import { profileForApplication } from '../src/lib/applicationAssistant';
import { isSyntheticIdentityValue } from '../src/lib/identity';
import type { Profile } from '../src/types';
const workspace = {
 name:'Workspace Candidate',email:'workspace@company.org',phone:'+39 333 1234567',location:'Sorso, Italy',
 linkedin:'https://linkedin.com/in/workspace-person',portfolio:'https://workspace.org/portfolio',timezone:'Europe/Rome',
 summary:'Workspace summary',skills:['Workspace skill'],tools:['Workspace tool'],languages:[{name:'Italian',level:'Native'}],
 targetTitles:['Learning Architect'],excludeKeywords:[],remoteOnly:true,experiences:[{title:'Workspace role'}],
 education:[{degree:'Workspace degree'}],certifications:['Workspace certificate'],updatedAt:'2026-12-17'
} as unknown as Profile;
const cv={...workspace,name:'',email:'',phone:'',location:'',linkedin:'',portfolio:'',timezone:'',
 summary:'CV professional summary',skills:['CV skill'],tools:['CV tool'],languages:[{name:'English',level:'Fluent'}],
 experiences:[{title:'CV role'}],education:[],certifications:[]} as unknown as Profile;
const merged=profileForApplication(cv,workspace);
assert.equal(merged.name,workspace.name); assert.equal(merged.email,workspace.email);
assert.equal(merged.phone,workspace.phone); assert.equal(merged.location,workspace.location);
assert.equal(merged.linkedin,workspace.linkedin); assert.equal(merged.portfolio,workspace.portfolio);
assert.equal(merged.timezone,workspace.timezone); assert.equal(merged.summary,cv.summary);
assert.deepEqual(merged.skills,cv.skills); assert.deepEqual(merged.experiences,cv.experiences);
assert.deepEqual(merged.education,workspace.education); assert.deepEqual(merged.certifications,workspace.certifications);
assert.deepEqual(profileForApplication(undefined,workspace),workspace);
const demoWorkspace={...workspace,name:'Riley Example',email:'riley.example@example.com',phone:'+1 555 0199',location:'Springfield, Example State',linkedin:'https://www.linkedin.com/in/riley-example'};
const verifiedCv={...cv,name:'Verified Candidate',email:'verified@company.org',phone:'+39 333 1234567',location:'Cagliari, Italy',linkedin:'https://www.linkedin.com/in/verified-person',portfolio:'https://verified-person.org'};
const recovered=profileForApplication(verifiedCv,demoWorkspace);
assert.equal(recovered.name,'Verified Candidate');
assert.equal(recovered.email,'verified@company.org');
assert.equal(recovered.phone,'+39 333 1234567');
assert.equal(recovered.location,'Cagliari, Italy');
assert.equal(recovered.linkedin,'https://www.linkedin.com/in/verified-person');
const blanked=profileForApplication(undefined,demoWorkspace);
assert.equal(blanked.name,'');
assert.equal(blanked.email,'');
assert.equal(blanked.phone,'');
assert.equal(blanked.location,'');
assert.equal(blanked.linkedin,'');
assert.equal(isSyntheticIdentityValue('name','Riley Example'),true);
assert.equal(isSyntheticIdentityValue('email','riley.example@example.com'),true);
assert.equal(isSyntheticIdentityValue('phone','+1 555 0199'),true);
assert.equal(isSyntheticIdentityValue('phone','+39 000 000'),true);
assert.equal(isSyntheticIdentityValue('location','Springfield, Example State'),true);
assert.equal(isSyntheticIdentityValue('linkedin','https://www.linkedin.com/in/riley-example'),true);
assert.equal(isSyntheticIdentityValue('name','Verified Candidate'),false);
console.log('Profile reconciliation passed.');
