import assert from 'node:assert/strict';
import { curatedListings, isItalyEligibleRemote, scoreJob } from '../public/automation/scan.mjs';

const now = Date.parse('2026-12-25T19:55:00+01:00');
const jobs = await curatedListings(now);
assert.equal(jobs.length, 1, 'one manually verified open vacancy is available before its expiry');
const job = jobs[0];
assert.equal(job.title, 'Instructional Designer');
assert.equal(job.company, 'Gamindo');
assert.equal(job.source, 'Indeed');
assert.equal(job.opportunityChannel ?? 'employment', 'employment');
assert.equal(job.active, true);
assert.equal(isItalyEligibleRemote(job), true, 'the listing is explicitly remote in Italy');
assert.ok(scoreJob(job).score >= 40, 'the real Instructional Designer title passes the production relevance threshold');
assert.equal((await curatedListings(Date.parse('2026-12-29T00:00:00Z'))).length, 0,
  'expired curated vacancies are automatically excluded');
console.log('Curated Italy-remote vacancy tests passed.');
