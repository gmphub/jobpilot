import assert from 'node:assert/strict';
import { autofillReportProblem } from '../runner/autofillReport.mts';
import type { RunnerFields } from '../runner/input.mts';
const fields={name:'Verified Candidate',firstName:'Verified',lastName:'Candidate',email:'verified.person@fixturelabs.org'} as RunnerFields;
assert.equal(autofillReportProblem({filled:['name','email'],missing:[],available:['name','email']},fields),undefined);
assert.equal(autofillReportProblem({filled:['firstName','lastName','email'],missing:[],available:['firstName','lastName','email']},fields),undefined);
assert.match(autofillReportProblem({filled:['email'],missing:['name'],available:['name','email']},fields)??'',/full name/);
assert.match(autofillReportProblem({filled:['name'],missing:['email'],available:['name','email']},fields)??'',/email/);
assert.equal(autofillReportProblem({filled:['email'],missing:[],available:['email']},fields),undefined,
 'multi-step contact page may contain email but not name; absent fields are completed on later steps');
assert.equal(autofillReportProblem({filled:['name'],missing:[],available:['name']},fields),undefined,
 'a name-only page does not fail because email belongs to another step');
assert.match(autofillReportProblem(null,fields)??'',/complete autofill report/);
assert.match(autofillReportProblem({filled:['email'],missing:[],available:undefined},fields)??'',/complete autofill report/);
console.log('Runner autofill-report tests passed: multi-step forms, present-field verification and missing-field failures.');
