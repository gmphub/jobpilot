import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { OWNER_UIDS } from '../src/lib/access.ts';
import { vacancyKey } from '../src/lib/vacancy.ts';
import { makeJob } from '../src/lib/sourceJob.ts';
import { availableJobs, scoreJob, titleMatchScore, isSearchMatch as eligibleSearchMatch } from '../src/lib/scoring.ts';
import { isSearchMatch, jobLevel, jobSearchPreferences, jobTitleGroups, jobType,
  levelChoices, titleChoices, typeChoices } from '../src/lib/jobSearch.ts';
import type { Profile } from '../src/types';
import type { AgentPolicy, AgentRow } from '../src/lib/agentQueue.ts';

// Isolated queue and history. No authentication, cloud writes or applications.
const uid = OWNER_UIDS[0];
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === './firebase') return { shortCircuit: true,
      url: 'data:text/javascript,export const firebaseAuth={currentUser:{uid:"'+uid+'"}},firebaseDb={};' };
    return next(specifier, context);
  }
});
Object.assign(globalThis, { window: {
  localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  __jobPilotWorkspaceHydrated: true, __jobPilotFirebaseStatus: 'synced'
} });
Object.defineProperty(navigator, 'onLine', { value: true });
globalThis.fetch = async url => {
  assert.equal(url, '/automation/history.json');
  return Response.json([]);
};
const { useStore } = await import('../src/store/useStore.ts');
const { matches, filterKey, createDesk, recoverHistory } = await import('../src/lib/agentDesk.ts');
const { getState } = useStore;
const profile = getState().profile;
const all = jobSearchPreferences(profile);
const narrow = { ...all, titles: ['product'], levels: ['senior'], types: ['full-time'] };
const started = Date.parse('2026-01-01T10:00:00Z');
const firstSeenAt = '2026-01-02T10:00:00Z';
const job = makeJob({
  id: 'public:one', firstSeenAt, title: 'Sr. Product Designer', company: 'Classroom', source: 'Example',
  externalId: 'one', location: 'Remote – Italy', remoteScope: 'region', employmentType: 'FULL_TIME',
  description: 'Design web experiences.', url: 'https://jobs.lever.co/classroom/one'
});
for (const [group, choices] of [['titles', titleChoices], ['levels', levelChoices], ['types', typeChoices]] as const) {
  assert.deepEqual(all[group], choices.map(c => c.id));
  assert.equal(all[group].length, new Set(all[group]).size);
  for (const bad of [[], ['removed'], null, 'wrong-type']) {
    const saved = jobSearchPreferences({ ...profile, jobSearch: { [group]: bad } } as Profile);
    assert.deepEqual(saved, { ...all, [group]: [] });
    assert.equal(isSearchMatch(job, saved), false);
  }
}
assert.deepEqual(jobSearchPreferences({ ...profile, jobSearch: { ...all, titles: ['product', 'old', 'product'] } }).titles, ['product']);
assert.equal(jobSearchPreferences(profile).confirmedRemoteOnly, false);
assert.equal(isSearchMatch(job, narrow), true);
for (const { id, label } of titleChoices) {
  if (id === 'other') continue;
  assert.ok(titleMatchScore(label, profile.targetTitles).value >= 0.6, label);
  assert(jobTitleGroups({ ...job, title: label }).includes(id), label);
}

for (const [title, groups] of [
  ['Instructional Designer', ['instructional']], ['Learning Experience Designer', ['learning-experience']],
  ['Learning Designer', ['learning']], ['E-Learning Designer', ['e-learning']], ['Digital Learning Designer', ['e-learning']],
  ['Curriculum Designer', ['curriculum']], ['Learning & Development Manager', ['development']],
  ['Training Designer', ['training']], ['UX/UI Designer', ['ux', 'ui']], ['UI & UX Designer', ['ux', 'ui']],
  ['UX Designer', ['ux']], ['UI Designer', ['ui']], ['User Experience Designer', ['ux']],
  ['Product Designer', ['product']], ['UX Researcher', ['research']], ['Interaction Designer', ['interaction']],
  ['Service Designer', ['service']], ['Content Designer', ['content']], ['Guidance Coordinator', ['other']]
] as const) assert.deepEqual(jobTitleGroups({ ...job, title }), groups, title);
for (const [title, id] of [
  ['Design Intern', 'intern'], ['Jr. UI Designer', 'junior'], ['Mid-Level Product Designer', 'mid'],
  ['Sr. UX Designer', 'senior'], ['Principal Designer', 'lead'], ['Senior Design Manager', 'manager'],
  ['Head of Product Design', 'director'], ['VP, Product Design', 'executive'], ['International Leadership Designer', 'unspecified']
]) assert.equal(jobLevel({ ...job, title }), id, title);
for (const [employmentType, id] of [
  ['full_time', 'full-time'], ['Part time', 'part-time'], ['Fixed-term', 'contract'],
  ['independent contractor', 'freelance'], ['Volunteer', 'other'], ['', 'unspecified']
]) assert.equal(jobType({ ...job, employmentType }), id, employmentType);
assert.equal(jobType({ ...job, title: 'UX Designer (Freelance)', employmentType: undefined }), 'freelance');

const other = { ...job, title: 'Senior Instructional Designer', id: 'two', url: 'https://jobs.lever.co/classroom/two' };
const selected = { ...profile, jobSearch: narrow };
const examples = [job, other];
assert.deepEqual(availableJobs(examples, profile, []), availableJobs(examples, { ...profile, jobSearch: all }, []));
assert.deepEqual(availableJobs(examples, selected, []), [job]);
assert.deepEqual(scoreJob(job, selected, {}), scoreJob(job, profile, {}), 'preferences cannot change public rankings');
assert.deepEqual(availableJobs([{ ...job, title: 'UX Designer Intern' }], { ...profile, jobSearch: all }, []), []);
assert.deepEqual(availableJobs([{ ...job, status: 'applied' }], selected, []), []);
assert.equal(availableJobs([{ ...other, manualImportAt: firstSeenAt }], selected, []).length, 1);
assert.equal(availableJobs([{ ...other, opportunityChannel: 'freelance' }], selected, [], { channel: 'freelance' }).length, 1);

const strict = { ...selected, jobSearch: { ...narrow, confirmedRemoteOnly: true } };
const unknown = { ...job, location: 'Remote', remoteScope: 'unknown' as const };
assert.equal(availableJobs([unknown], selected, [], { includeUnknownRemote: true }).length, 1);
for (const example of [unknown, { ...unknown, description: 'Our customers live in Europe.' },
  { ...unknown, remoteScope: 'worldwide' as const, description: 'Fully remote.' },
  { ...job, location: 'Remote Europe time zone' }, { ...unknown, description: 'Remote, EMEA time zones.' },
  { ...job, location: 'Remote Europe, excluding Italy' }, { ...job, remoteScope: 'country' as const }]) {
  assert.equal(eligibleSearchMatch(example, strict.jobSearch), false);
  assert.deepEqual(availableJobs([example], strict, [], { includeCountryLimited: true, includeUnknownRemote: true }), []);
}
for (const example of [job, { ...job, location: 'EMEA' }, { ...job, location: 'Worldwide', remoteScope: 'worldwide' as const }, { ...unknown, description: 'Remote worldwide.' }]) {
  assert.equal(eligibleSearchMatch(example, strict.jobSearch), true);
  assert.equal(availableJobs([example], strict, []).length, 1);
}

getState().updateSettings({ minScore: 0, scanOnOpen: true });
useStore.setState({ jobs: examples });
const policy: AgentPolicy = { uid, started, enabled: true, generation: 'fixture', filterKey: await filterKey(getState()) };
getState().updateProfile({ jobSearch: narrow });
assert.deepEqual(matches(getState(), examples, started).map(j => j.id), [job.id]);
assert.deepEqual(matches(getState(), [other], started), []);
assert.equal(await filterKey(getState()), policy.filterKey);
assert.equal(recoverHistory({ ...getState(), jobs: [{ ...job, employmentType: undefined }] }, [job], started)[0].employmentType, 'FULL_TIME');
getState().updateSettings({ includeUnknownRemote: false });
assert.deepEqual(matches(getState(), [unknown], started), []);
getState().updateSettings({ includeUnknownRemote: true });
assert.equal(matches(getState(), [unknown], started).length, 1);

useStore.setState({ jobs: [other] });
const row: AgentRow = { ...policy, jobId: other.id, key: await vacancyKey(other.url), state: 'queued', url: other.url,
  company: other.company, title: other.title, discovered: Date.parse(firstSeenAt),
  updated: Date.now(), leaseUntil: 0, token: '', reason: '', questions: [], answers: {} };
const { filteredQueueKeys } = await import('../src/lib/agentDesk.ts');
assert.ok(filteredQueueKeys(getState(),[row]).has(row.key));
for (const state of ['reserved','uncertain','preparing','confirmed'] as const)
  assert.equal(filteredQueueKeys(getState(),[{...row,state}]).size,0);
const claims: string[] = [];
const desk = createDesk(uid, async () => {}, {
  watch(callback: (p: AgentPolicy, rows: AgentRow[]) => void) { callback(policy, [row]); return () => {}; },
  async claim(key: string) { claims.push(key); return null; },
  async enqueue() { assert.fail('Must not create a second queue record'); }
} as unknown as Parameters<typeof createDesk>[2]);
await desk.next();
await desk.next();
await desk.nextUntil(Date.now() + 60_000);
await desk.nextDeferred();
assert.deepEqual(claims, [], 'narrowing preferences must not consume queued applications');
getState().updateProfile({ jobSearch: all });
await desk.nextDeferred();
assert.deepEqual(claims, [], 'Mac standby may not take a cloud claim after preferences change');
await desk.nextUntil(Date.now() + 60_000);
desk.stop();
assert.deepEqual(claims, [row.key], 'restoring preferences resumes the original queue record');
assert.equal(await filterKey(getState()), policy.filterKey);
assert.deepEqual(getState().jobs, [other]);
console.log('Employment search defaults, facets, geography, existing title gates, grant and queue restoration passed.');
