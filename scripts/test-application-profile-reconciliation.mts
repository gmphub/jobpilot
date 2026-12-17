import assert from 'node:assert/strict';
import { profileForApplication } from '../src/lib/applicationAssistant';
import type { Profile } from '../src/types';
const workspace = {
 name:'Workspace Candidate',email:'workspace@example.test',phone:'+39 333 1234567',location:'Sorso, Italy',
 linkedin:'https://linkedin.com/in/candidate',portfolio:'https://portfolio.example.test',timezone:'Europe/Rome',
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
assert.equal(profileForApplication(undefined,workspace),workspace);
console.log('Profile reconciliation passed.');
