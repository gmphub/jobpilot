import assert from 'node:assert/strict';
import { shouldRepointDraftCv } from '../src/lib/draftRepair';
import type { ApplicationDraft, CVAsset } from '../src/types';

const cv = (id: string): CVAsset => ({
  id,
  label: id,
  fileName: `${id}.pdf`,
  category: 'lxd',
  source: 'upload',
  createdAt: '2026-12-11T00:00:00.000Z',
  updatedAt: '2026-12-11T00:00:00.000Z',
} as unknown as CVAsset);

const draft = (over: Partial<ApplicationDraft> = {}): ApplicationDraft => ({
  id: 'application:job-1',
  jobId: 'job-1',
  ats: 'generic',
  state: 'needs-user-input',
  cvAssetId: 'cv-master-default',
  answers: [],
  checks: [],
  decision: { matchedRuleId: 'fallback', fallback: true, reasons: [] } as ApplicationDraft['decision'],
  uploads: [],
  evidence: [{ id: 'e1', kind: 'decision', label: 'Rule decision', value: 'fallback', source: 'rule', confidence: 'medium', capturedAt: '2026-12-11T00:00:00.000Z' }],
  blockers: [],
  warnings: [],
  selectedReason: 'fallback',
  createdAt: '2026-12-11T00:00:00.000Z',
  updatedAt: '2026-12-11T00:00:00.000Z',
  ...over,
} as unknown as ApplicationDraft);

const cvs = [cv('cv:lxd'), cv('cv:teacher')];

// Stale draft from cold start (placeholder id, CVs now hydrated): repair.
assert.equal(shouldRepointDraftCv(draft(), cvs, 'cv:lxd'), true, 'stale placeholder draft should be repaired');

// User touched the draft (upload prepared): never repair.
assert.equal(shouldRepointDraftCv(draft({ uploads: [{ id: 'u1', label: 'CV', status: 'ready' }] }), cvs, 'cv:lxd'), false, 'draft with uploads must not be repaired');

// User opened the ATS form (browser evidence): never repair.
assert.equal(shouldRepointDraftCv(draft({ evidence: [{ id: 'e2', kind: 'browser', label: 'ATS form opened', source: 'browser', confidence: 'medium', capturedAt: '2026-12-11T00:00:00.000Z' }] }), cvs, 'cv:lxd'), false, 'draft with browser evidence must not be repaired');

// User-entered evidence (approval, answers): never repair.
assert.equal(shouldRepointDraftCv(draft({ evidence: [{ id: 'e3', kind: 'decision', label: 'Approved', source: 'user-entered', confidence: 'high', capturedAt: '2026-12-11T00:00:00.000Z' }] }), cvs, 'cv:lxd'), false, 'draft with user evidence must not be repaired');

// Draft already points at a real CV: nothing to do.
assert.equal(shouldRepointDraftCv(draft({ cvAssetId: 'cv:lxd' }), cvs, 'cv:lxd'), false, 'valid draft must be left alone');

// Fresh selection does not resolve (cvs still empty): no repair possible.
assert.equal(shouldRepointDraftCv(draft(), [], undefined), false, 'no CVs hydrated yet means no repair');

// Fresh selection equals the stale id: no-op guard.
assert.equal(shouldRepointDraftCv(draft(), cvs, 'cv-master-default'), false, 'same stale id must not trigger a write');

// Fresh selection missing from cvs: no repair.
assert.equal(shouldRepointDraftCv(draft(), cvs, 'cv:ghost'), false, 'unknown fresh id must not be used');

console.log('Draft repair checks passed: cold-start placeholder drafts repoint once, user-touched drafts never do.');
