import assert from 'node:assert/strict';
import { shouldRepointDraftCv } from '../src/lib/draftRepair';
import type { ApplicationDraft, CVAsset } from '../src/types';

const cv = (id: string): CVAsset => ({
  id, label: id, fileName: `${id}.pdf`, category: 'lxd', source: 'upload',
  active: true, defaultForCategories: ['lxd'], createdAt: '', updatedAt: ''
} as CVAsset);

const draft = (over: Partial<ApplicationDraft> = {}): ApplicationDraft => ({
  id: 'application:job-1', jobId: 'job-1', ats: 'generic', state: 'needs-user-input',
  cvAssetId: 'cv:deleted-teacher', answers: [], checks: [],
  decision: { matchedRuleId: 'fallback', fallback: true, reasons: [] } as ApplicationDraft['decision'],
  // This is a generated descriptor created at draft preparation, not proof of an owner upload.
  uploads: [{ id: 'cv:deleted-teacher', label: 'Old Teacher CV', assetId: 'cv:deleted-teacher', status: 'ready' }],
  evidence: [{ id: 'e1', kind: 'decision', label: 'Rule decision', value: 'fallback', source: 'rule', confidence: 'medium', capturedAt: '' }],
  blockers: [], warnings: [], selectedReason: 'Selected for teacher roles',
  createdAt: '', updatedAt: '', ...over
} as ApplicationDraft);

const cvs = [cv('cv:lxd'), cv('cv:teacher')];
assert.equal(shouldRepointDraftCv(draft(), cvs, 'cv:lxd'), true, 'stale generated upload descriptor must not block CV repair');
assert.equal(shouldRepointDraftCv(draft({ sendAttempt: { id:'a', url:'https://example.com', status:'pending', message:'sending' } }), cvs, 'cv:lxd'), false, 'attempted draft is immutable');
assert.equal(shouldRepointDraftCv(draft({ evidence: [{ id:'e2', kind:'browser', label:'Form opened', source:'browser', confidence:'high', capturedAt:'' }] }), cvs, 'cv:lxd'), false, 'browser evidence makes draft immutable');
assert.equal(shouldRepointDraftCv(draft({ evidence: [{ id:'e3', kind:'decision', label:'Owner approval', source:'user-entered', confidence:'high', capturedAt:'' }] }), cvs, 'cv:lxd'), false, 'owner evidence makes draft immutable');
assert.equal(shouldRepointDraftCv(draft({ cvAssetId:'cv:lxd' }), cvs, 'cv:lxd'), false, 'valid CV reference remains untouched');
assert.equal(shouldRepointDraftCv(draft(), [], undefined), false, 'wait for CV hydration');
assert.equal(shouldRepointDraftCv(draft(), cvs, 'cv:ghost'), false, 'unknown CV cannot be selected');
assert.equal(shouldRepointDraftCv(draft(), [ { ...cv('cv:lxd'), active:false } ], 'cv:lxd'), false, 'inactive CV cannot be selected');
console.log('Draft repair checks passed: stale generated CV descriptors are rebuilt; attempted or owner-touched drafts remain immutable.');
