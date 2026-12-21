import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { approveBatch, batchManifestSha256, canonicalBatchManifest, eligibleApprovedItems, validateBatchManifest, verifyBatchApproval, type BatchManifest } from '../src/lib/batchApproval.ts';
const manifest: BatchManifest = {
 version:1, ownerId:'owner-1', createdAt:'2026-12-21T12:00:00.000Z',
 items:[{jobId:'scheduled:linkedin:4504337640',draftId:'application:scheduled:linkedin:4504337640',employer:'Example Employer',title:'Learning Experience Designer',
 sourceUrl:'https://www.linkedin.com/jobs/view/4504337640',employerUrl:'https://boards.greenhouse.io/example/jobs/123',employerUrlVerified:true,
 cvAssetId:'cv-lxd',cvFileName:'CV.pdf',cvSha256:'a'.repeat(64),tailoredCvSha256:'b'.repeat(64),
 coverLetterText:'A tailored cover letter',coverLetterSha256:createHash('sha256').update('A tailored cover letter').digest('hex'),
 postingStatus:'active',postingFreshness:'fresh',ownerIdentity:{name:'Owner Name',email:'owner@example.test'},
 professionalContext:{summary:'Learning designer',skills:['Design'],tools:['Figma'],languages:[],experiences:[],education:[],certifications:[],portfolio:'',linkedin:'',targetRole:'Learning Experience Designer',company:'Example Employer',jobDescription:'Remote role'},
 answers:[{question:'Why this role?',answer:'I design clear learning experiences.',source:'cv',confidence:'high'}],answersComplete:true,
 eligibility:[
  {key:'location',value:'Remote from Italy accepted',source:'employer-posting',confirmed:true},
  {key:'workAuthorization',value:'Owner confirmed: authorised to work',source:'owner-profile',confirmed:true},
  {key:'sponsorship',value:'Owner confirmed: sponsorship not required',source:'owner-profile',confirmed:true},
  {key:'salary',value:'Owner decision: proceed if not stated',source:'owner-profile',confirmed:true},
  {key:'availability',value:'Owner confirmed: immediate',source:'owner-profile',confirmed:true},
  {key:'consent',value:'Owner reviewed employer declarations',source:'owner-entered',confirmed:true}
 ],eligible:true,blockers:[]}]
};
assert.deepEqual(validateBatchManifest(manifest),[]);
assert.equal(canonicalBatchManifest(manifest),canonicalBatchManifest({...manifest,items:[{...manifest.items[0]}]}));
const digest=await batchManifestSha256(manifest);
assert.equal(digest,await batchManifestSha256(manifest));
const approval=await approveBatch(manifest,'owner-1','2026-12-21T12:01:00.000Z');
assert.equal(await verifyBatchApproval(manifest,approval,'owner-1'),true);
assert.equal(await verifyBatchApproval(manifest,approval,'other-owner'),false);
assert.equal((await eligibleApprovedItems(manifest,approval,'owner-1')).length,1);
const changed=structuredClone(manifest); changed.items[0].answers[0].answer='Changed';
assert.equal(await verifyBatchApproval(changed,approval,'owner-1'),false);
assert.equal((await eligibleApprovedItems(changed,approval,'owner-1')).length,0);
const changedCv=structuredClone(manifest); changedCv.items[0].cvSha256='d'.repeat(64);
assert.equal(await verifyBatchApproval(changedCv,approval,'owner-1'),false);
const unconfirmedOptional=structuredClone(manifest); unconfirmedOptional.items[0].eligibility.push({key:'demographic',value:'',source:'owner-entered',confirmed:false});
assert.ok(validateBatchManifest(unconfirmedOptional).some((e)=>e.includes('unconfirmed eligibility, demographic, or consent')));
const blocked=structuredClone(manifest); blocked.items[0].eligible=false; blocked.items[0].blockers=['Voice interview required'];
const blockedApproval=await approveBatch(blocked,'owner-1');
assert.equal((await eligibleApprovedItems(blocked,blockedApproval,'owner-1')).length,0);
const unknown=structuredClone(manifest); unknown.items[0].eligibility[0].confirmed=false;
assert.ok(validateBatchManifest(unknown).some((e)=>e.includes('missing confirmed eligibility')));
console.log('Batch approval checks passed: deterministic digest, owner binding, exact manifest invalidation, verified assets, and per-item eligibility isolation.');
