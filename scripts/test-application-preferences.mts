import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import type { Job, JobSearchPreferences } from '../src/types/index.ts';

// Use only an in-memory browser, the real merge/codec path and synthetic jobs.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './firebase') return { shortCircuit: true,
      url: 'data:text/javascript,export const firebaseAuth={},firebaseDb={};' };
    return next(specifier, context);
  }
});
globalThis.fetch = async () => { throw Error('Network disabled for preference tests'); };
const memory = new Map<string,string>();
Object.assign(globalThis, { window: { dispatchEvent() {}, localStorage: {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => memory.set(key, value),
  removeItem: (key: string) => memory.delete(key)
}}});
const { useStore } = await import('../src/store/useStore.ts');
const { buildBackupPayload, leanJobsForSync } = await import('../src/lib/backup.ts');
const { mergeSyncPayload } = await import('../src/lib/firebaseSync.ts');
const { encodeWorkspace, decodeWorkspace } = await import('../src/lib/workspaceCodec.ts');
const { availableJobs, isSearchMatch } = await import('../src/lib/scoring.ts');
const { mergeJobState, hydrateSyncedJob } = await import('../src/store/jobState.ts');
const { jobSearchPreferences } = await import('../src/lib/jobSearch.ts');
const { AUTO_DRAFT_PER_DAY, planAutoDrafts } = await import('../src/lib/autoDraft.ts');
const { getState } = useStore;
const preferences: JobSearchPreferences = {
  titles: ['product'], levels: ['senior'], types: ['full-time'], confirmedRemoteOnly: true
};
const when = '2026-03-01T10:00:00Z';
const job = (id: string, patch: Partial<Job> = {}): Job => ({
  id, source: 'Example', externalId: id, title: 'Senior Product Designer', company: 'Workshop',
  url: 'https://example.test/roles/' + id, remoteScope: 'region', location: 'Europe (Remote)',
  remoteEvidence: 'Work from Europe', employmentType: 'Full time', status: 'new', fetchedAt: when,
  description: 'Design the onboarding flow for the web product and test designs with customers. '.repeat(5),
  notes: '', research: '', timeline: [], contacts: [], tags: [],
  score: { total: 93, verdict: 'Match', components: [], matchedKeywords: [], missingKeywords: [] },
  ...patch
});
const eligible = job('eligible');
const excluded = [
  job('country', {location:'Remote Europe, excluding Italy'}),
  job('italy', {description: 'We cannot hire applicants from Italy. '.repeat(12)}),
  job('residence', {description: 'Candidates must reside in the United States. '.repeat(12)}),
  job('onsite', {description: 'On-site attendance is required. '.repeat(12)}),
  job('long', {remoteEvidence: 'x'.repeat(350) + ' We cannot hire applicants from Italy.'}),
  job('type', {employmentType:'Part time'}), job('level', {title:'Junior Product Designer'}),
  job('title', {title:'Senior UX Designer'}),
  job('remote', {location:'Remote', remoteScope:'unknown', remoteEvidence:''})
];
getState().resetAll();
getState().updateProfile({ name:'Owner Fixture', email:'owner@example.test', jobSearch:preferences });
getState().updateSettings({ includeUnknownRemote:false, autoDraftLetters:true });
useStore.setState({jobs:[eligible,...excluded]});
const compact = buildBackupPayload({sync:true});
assert.deepEqual(compact.profile.jobSearch, preferences);
assert.equal(compact.jobs[0].employmentType, 'Full time');
assert.equal(compact.jobs[0].remoteEvidence, 'Work from Europe');
assert.equal(leanJobsForSync([eligible])[0].remoteEvidence, undefined);
assert.equal(leanJobsForSync([{...eligible, remoteEvidence:'x'.repeat(321)}], [], true)[0].remoteEvidence, undefined);
assert.equal(compact.jobs[0].description, undefined);
const badge = {...eligible,source:'LinkedIn alert',tags:['private note','LinkedIn Easy Apply']};
assert.deepEqual(leanJobsForSync([badge])[0].tags,['LinkedIn job alert','LinkedIn Easy Apply']);
assert.equal(leanJobsForSync([{...badge,source:'Another board'}])[0].tags,undefined);
assert.equal(leanJobsForSync([{...badge,tags:['Other']}])[0].tags,undefined);
const local = new Map(memory);
getState().resetAll();
for (const [k,v] of local) memory.set(k,v);
await useStore.persist.rehydrate();
assert.deepEqual(getState().profile.jobSearch, preferences, 'browser reload keeps private filters');

// Exercise both envelopes, including gzip used by large workspaces.
for (const large of [false,true]) {
  const snapshot = large ? { ...compact, jobs:[...compact.jobs,
    job('archive', {status:'applied',notes:'x'.repeat(925000)})] } : compact;
  const envelope = await encodeWorkspace(snapshot);
  assert.equal(envelope.version, large ? 3 : 2);
  const wire = await decodeWorkspace(JSON.parse(JSON.stringify(envelope))) as { state: typeof compact };
  getState().resetAll();
  getState().mergeRemoteState(wire.state);
  const { profile, settings, jobs } = getState();
  assert.deepEqual(jobSearchPreferences(profile), preferences);
  assert.equal(settings.includeUnknownRemote, false);
  assert.deepEqual(jobs.filter(j => j.status === 'new' && isSearchMatch(j, preferences)).map(j => j.id), ['eligible']);
  assert.deepEqual(availableJobs(jobs, profile, []).map(j => j.id), ['eligible']);
  assert.deepEqual(jobs[0].timeline, [], 'cold hydration restores omitted fields');
}

// Description-only restrictions must survive multiple devices even if the
// first sync happened before strict geography was selected.
const denied = excluded.find(j => j.id === 'italy')!;
const [leanDenied] = leanJobsForSync([denied]);
assert.equal(leanDenied.description, undefined);
assert.equal(leanDenied.remoteEvidence, undefined);
assert(!JSON.stringify(leanDenied).includes('cannot hire'));
const [resynced] = leanJobsForSync([hydrateSyncedJob(leanDenied)], [], true);
assert.equal(availableJobs([resynced], getState().profile, []).length, 0);
assert.equal(isSearchMatch(resynced, preferences), false);
const refreshed = { ...eligible, id: denied.id, url: denied.url, fetchedAt: '2026-03-02T10:00:00Z' };
for (const strict of [false, true]) {
  const [freshCompact] = leanJobsForSync([refreshed], [], strict);
  const updated = mergeJobState(denied, freshCompact);
  assert.equal(availableJobs([updated], getState().profile, []).length, 1, 'a stale description cannot veto a newer eligible source');
  assert.equal(leanJobsForSync([updated])[0].locationBlock, undefined, 'do not issue another veto based on stale evidence');
  const manual = mergeJobState({ ...denied, capturedDescriptionAt: when }, freshCompact);
  assert.equal(manual.description, denied.description, 'preserve an explicit employer capture');
}
for (const [left, right] of [[resynced, refreshed], [refreshed, resynced]]) {
  const merged = mergeJobState(left, right);
  assert.equal(availableJobs([merged], getState().profile, []).length, 1, 'a newer posting supersedes old restriction evidence');
  const persisted = mergeSyncPayload({ ...compact, jobs:[left] }, { ...compact, jobs:[right] });
  assert.equal(availableJobs(leanJobsForSync(persisted.jobs, [], true), getState().profile, []).length, 1);
}
assert.equal(availableJobs([mergeJobState({ ...refreshed, fetchedAt: when }, resynced)], getState().profile, []).length, 0);
assert.equal(availableJobs([{ ...resynced, capturedDescriptionAt: refreshed.fetchedAt, description: refreshed.description }],
  getState().profile, []).length, 1, 'a subsequent employer capture supersedes stale source evidence');

const stale = { ...compact, profile:{ ...compact.profile, updatedAt:'2097-01-01T00:00:00Z', jobSearchUpdatedAt:'2000-01-01T00:00:00Z',
  jobSearch:{ ...preferences, types:['contract'] } } };
for (const [a,b] of [[stale, compact],[compact, stale]])
  assert.deepEqual(mergeSyncPayload(a,b).profile.jobSearch, preferences);
// A client from before this feature sends no jobSearch when editing unrelated profile fields.
const { jobSearch: _saved, jobSearchUpdatedAt: _clock, ...olderClient } = compact.profile;
const sparse = { ...compact, profile:{ ...olderClient, updatedAt:'2098-01-01T00:00:00Z', headline:'New headline' } };
assert.deepEqual(mergeSyncPayload(compact,sparse).profile.jobSearch, preferences);
getState().mergeRemoteState(sparse);
assert.equal(getState().profile.headline, 'New headline');
getState().mergeRemoteState(stale);
assert.deepEqual(getState().profile.jobSearch, preferences, 'stale remote must not undo newer filters');
const { profile, settings } = getState();
const draftIds = (jobs: Job[]) => planAutoDrafts(jobs, profile, settings, new Date(when)).map(d => d.id);
assert.deepEqual(draftIds([...excluded,eligible]), ['eligible']);
const skipped = Array.from({length:AUTO_DRAFT_PER_DAY}, (_,i) => job('excluded-'+i,{employmentType:'Contract'}));
assert.deepEqual(draftIds([...skipped,eligible]), ['eligible'], 'skip filtered roles before applying the draft budget');
assert.deepEqual(draftIds([job('manual',{employmentType:'Part time',manualImportAt:when}),
  job('project',{employmentType:'Part time',opportunityChannel:'freelance'})]), ['manual','project']);
const disabled = { ...preferences, titles:[] };
getState().mergeRemoteState({profile:{ ...profile, updatedAt:'2097-01-01T00:00:00Z', jobSearchUpdatedAt:'2097-01-01T00:00:00Z', jobSearch:disabled }});
assert.deepEqual(jobSearchPreferences(getState().profile), disabled);
assert.deepEqual(planAutoDrafts([eligible], getState().profile, settings), []);
console.log('Application preferences passed local reload, v2/v3 sync, compact hydration, merge and auto-draft checks.');
