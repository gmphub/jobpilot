/**
 * Cross-browser runtime proof of the auto-draft merge guarantee.
 *
 * Why this file exists
 * --------------------
 * scripts/test-auto-draft.mts proves the rule (letterWinner) on hand-built snapshots. This
 * script proves the *path*: two independent browsers (two separate zustand store instances), a
 * shared cloud workspace, and the merge code the app actually runs on every save and on every
 * incoming snapshot. If the merge path ever breaks, CI says so before the owner has to find out.
 *
 * How the two browsers are built
 * ------------------------------
 * The store module exports one created instance, and the repo's existing scripts
 * (test-sync-merge.mts, test-auto-draft.mts, ...) all share that single process-wide instance.
 * The only way to get a second, independent instance of a module-level `create(persist(...))`
 * is to make Node evaluate the module twice: the store is loaded through a cache-busted module
 * URL (`useStore.ts?browser=1`), which is a distinct entry in the ESM registry with its own
 * zustand state. Each browser then has its own jobs/profile/settings, its own saveCoverLetter
 * and its own mergeRemoteState — the real store actions, never a re-implementation. (The
 * assertion that the two instances differ is below, so the setup cannot silently collapse
 * into one browser.)
 *
 * What is real, and what the cloud model is
 * ----------------------------------------
 * REAL, driven through the app's own code:
 *   - planAutoDrafts / autoDraftedTodayCount / coverLetterAuthor (src/lib/autoDraft.ts)
 *   - saveCoverLetter(..., autoDraft=true) — exactly what the scan loop in src/hooks/useScan.ts
 *     calls, including its "re-read before each write" guard (hasUserCoverLetter)
 *   - upsertJobs — the store action a scan's re-fetch runs
 *   - mergeRemoteState — the store action the Firestore snapshot listener calls
 *   - mergeJobs — the exported save-path seam: saveWorkspace() runs
 *     `mergeJobs(local.jobs, remote.jobs)` *before* writing the workspace document
 * MODEL, not real: the Firestore document itself. There is no Firebase, no runTransaction, no
 * onSnapshot and no validateRemoteState here; the cloud is a plain `{ jobs, profile }` object
 * standing in for the shared document. What is proven is the decision logic on the way in
 * (mergeRemoteState) and on the way out (mergeJobs), which is where the owner's letter is won
 * or lost. That is an honest proof of the merge path, not of the transport.
 *
 * Every scenario ends in an assertion; a failure throws and the script exits non-zero.
 */
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

type Store = import('../src/store/useStore.ts').Store;
type StoreModule = typeof import('../src/store/useStore.ts');
type Job = import('../src/types/index.ts').Job;
type Profile = Store['profile'];

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const AUTODRAFT_PATH = `${ROOT}src/lib/autoDraft.ts`;
const SCRIPT_PATH = fileURLToPath(new URL('./test-cross-browser-autodraft.mts', import.meta.url));

/** Load the app modules on demand, so a mutated on-disk copy is only read in the negative control. */
async function loadApp() {
  const [store, autoDraft, sync] = await Promise.all([
    import('../src/store/useStore.ts'),
    import('../src/lib/autoDraft.ts'),
    import('../src/lib/firebaseSync.ts')
  ]);
  return {
    ...store,
    ...autoDraft,
    mergeJobs: sync.mergeJobs as (local: Job[], remote: Job[]) => Job[]
  };
}

type App = Awaited<ReturnType<typeof loadApp>>;

/** One browser tab: its own store instance, plus the two sync edges it participates in. */
class Browser {
  readonly tag: string;
  private readonly useStore: StoreModule['useStore'];
  readonly app: App;

  constructor(tag: string, useStore: StoreModule['useStore'], app: App) {
    this.tag = tag;
    this.useStore = useStore;
    this.app = app;
  }

  get jobs(): Job[] {
    return this.useStore.getState().jobs;
  }

  job(id: string): Job {
    const found = this.jobs.find((job) => job.id === id);
    assert.ok(found, `[${this.tag}] job ${id} is missing from this browser`);
    return found;
  }

  reset(): void {
    this.useStore.getState().resetAll();
  }

  seed(jobs: Job[], profile: Profile): void {
    this.useStore.setState({ jobs, profile });
  }

  /** Exactly the scan's auto-draft loop (src/hooks/useScan.ts), driven through the real store. */
  runScan(now?: Date): { planned: string[]; drafted: string[] } {
    const planned = this.app.planAutoDrafts(this.jobs, this.useStore.getState().profile, this.useStore.getState().settings, now ?? new Date());
    const drafted: string[] = [];
    for (const draft of planned) {
      // Re-read before each write: a sync merge may have delivered a letter in another browser.
      const current = this.jobs.find((job) => job.id === draft.id);
      if (current && this.app.hasUserCoverLetter(current)) continue;
      this.useStore.getState().saveCoverLetter(draft.id, draft.letter, this.app.AUTO_DRAFT_LABEL, true);
      drafted.push(draft.id);
    }
    return { planned: planned.map((draft) => draft.id), drafted };
  }

  /** The owner types a letter: the ordinary (non-machine) save path. */
  ownerEdits(id: string, letter: string): void {
    this.useStore.getState().saveCoverLetter(id, letter);
  }

  /** A later scan re-fetches the listing: source fields refresh, the owner's fields stay. */
  refetch(relistings: Job[]): void {
    this.useStore.getState().upsertJobs(relistings);
  }

  /** Receive the shared workspace, exactly as the Firestore snapshot listener does. */
  receive(cloud: Cloud): void {
    this.useStore.getState().mergeRemoteState({ jobs: cloud.jobs, profile: cloud.profile });
  }

  /** Push through the save path: the merge saveWorkspace() runs before it writes the document. */
  push(cloud: Cloud): Cloud {
    const written = this.app.mergeJobs(this.jobs, cloud.jobs);
    cloud.jobs = written;
    return cloud;
  }
}

/** The shared Firestore document, as far as this proof needs it. */
class Cloud {
  jobs: Job[];
  readonly profile: Profile;

  constructor(jobs: Job[], profile: Profile) {
    this.jobs = jobs;
    this.profile = profile;
  }

  job(id: string): Job {
    const found = this.jobs.find((job) => job.id === id);
    assert.ok(found, `[cloud] job ${id} is missing from the shared document`);
    return found;
  }
}

/** A machine draft must read back as machine-written, never as the owner's text. */
function assertMachineLetter(label: string, job: Job, app: App, message: string): void {
  assert.equal(app.coverLetterAuthor(job), 'auto', `${label}: ${message}: the letter is machine-written`);
}

/**
 * The owner's letter must survive, and nothing may claim it back for the machine: it still
 * reads as the owner's text, and no stale draft stamp may outrank the owner's mutation clock
 * (which is what would make it read — and be counted — as a machine draft again).
 */
function assertOwnerLetter(label: string, job: Job, app: App, letter: string, message: string): void {
  assert.equal(job.coverLetter, letter, `${label}: ${message}: the owner's letter survives`);
  assert.equal(app.coverLetterAuthor(job), 'user', `${label}: ${message}: the letter still reads as the owner's`);
  const stamp = app.autoDraftedAt(job);
  assert.ok(
    stamp === undefined || stamp <= (job.userStateUpdatedAt ?? ''),
    `${label}: ${message}: no stale draft stamp may outrank the owner's mutation clock`
  );
}

/** A clock tick, so an owner edit is strictly newer than the machine stamp it answers. */
async function tick(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 5));
}

// ---------------------------------------------------------------------------
// Scenarios
// ---------------------------------------------------------------------------

/** Scenario A — the H1 bug: browser 1 drafts, the owner edits in browser 2, browser 1 pushes stale. */
async function scenarioA(b1: Browser, b2: Browser, profile: Profile): Promise<void> {
  const id = 'x-a';
  const ownerLetter = 'The letter I wrote in one browser while the other had a machine draft';
  const seeded = [draftableJob(id, 92)];
  b1.reset();
  b1.seed(seeded, profile);
  b2.reset();
  b2.seed(seeded, profile);
  const cloud = new Cloud(seeded, profile);

  // Browser 1 runs the scan: a machine draft, no user mutation.
  const scan = b1.runScan();
  assert.deepEqual(scan.drafted, [id], `[${b1.tag}] the scan drafts the strong match`);
  assertMachineLetter(b1.tag, b1.job(id), b1.app, 'after its own scan');

  // Browser 1 saves the workspace; browser 2 receives it, as the snapshot listener delivers it.
  b1.push(cloud);
  b2.receive(cloud);
  const received = b2.job(id);
  assert.ok(received.coverLetter && received.coverLetter.length > 200, `[${b2.tag}] the machine letter arrived`);
  assertMachineLetter(b2.tag, received, b2.app, 'after receiving the shared document');
  assert.equal(received.status, 'new', 'a draft never changes pipeline status');

  // The owner types a letter in browser 2, after the draft landed there.
  await tick();
  b2.ownerEdits(id, ownerLetter);
  assertOwnerLetter(b2.tag, b2.job(id), b2.app, ownerLetter, 'after the owner edit');

  // Browser 2 saves its edit: the workspace document now holds the owner's letter.
  b2.push(cloud);
  assertOwnerLetter('[cloud]', cloud.job(id), b2.app, ownerLetter, 'the owner edit reached the shared document');

  // Browser 1, still holding its stale snapshot, pushes through the save path.
  const saved = b1.push(cloud);
  assertOwnerLetter('[cloud]', saved.job(id), b2.app, ownerLetter, 'on the save path (mergeJobs)');

  // Browser 2 receives the document browser 1 just wrote: convergence, not regression.
  b2.receive(saved);
  assertOwnerLetter(b2.tag, b2.job(id), b2.app, ownerLetter, 'after receiving the other browser’s push');

  // Browser 1 also receives what it wrote: its stale machine letter must not come back.
  b1.receive(saved);
  assertOwnerLetter(b1.tag, b1.job(id), b1.app, ownerLetter, 'the drafting browser converges to the owner letter');
  console.log(`scenario A (draft in browser 1, owner edit in browser 2, stale push from browser 1): OK — the owner letter survives`);
}

/** Scenario B — the mirror: browser 2 drafts, the owner edits in browser 1, browser 2 pushes stale. */
async function scenarioB(b1: Browser, b2: Browser, profile: Profile): Promise<void> {
  const id = 'x-b';
  const ownerLetter = 'The letter I typed in the first browser after the second drafted';
  const seeded = [draftableJob(id, 95)];
  b1.reset();
  b1.seed(seeded, profile);
  b2.reset();
  b2.seed(seeded, profile);
  const cloud = new Cloud(seeded, profile);

  // Browser 2 drafts first, then pushes.
  const scan = b2.runScan();
  assert.deepEqual(scan.drafted, [id], `[${b2.tag}] the scan drafts the strong match`);
  assertMachineLetter(b2.tag, b2.job(id), b2.app, 'after its own scan');
  b2.push(cloud);
  b1.receive(cloud);
  assertMachineLetter(b1.tag, b1.job(id), b1.app, 'after receiving the shared document');

  // Browser 1's owner types over the machine draft.
  await tick();
  b1.ownerEdits(id, ownerLetter);
  assertOwnerLetter(b1.tag, b1.job(id), b1.app, ownerLetter, 'after the owner edit');

  // Browser 1 saves its edit: the workspace document now holds the owner's letter.
  b1.push(cloud);
  assertOwnerLetter('[cloud]', cloud.job(id), b1.app, ownerLetter, 'the owner edit reached the shared document');

  // Browser 2 pushes its stale snapshot through the save path.
  const saved = b2.push(cloud);
  assertOwnerLetter('[cloud]', saved.job(id), b1.app, ownerLetter, 'on the save path (mergeJobs)');

  // Both browsers converge.
  b1.receive(saved);
  assertOwnerLetter(b1.tag, b1.job(id), b1.app, ownerLetter, 'after receiving the other browser’s push');
  b2.receive(saved);
  assertOwnerLetter(b2.tag, b2.job(id), b2.app, ownerLetter, 'the drafting browser converges to the owner letter');
  console.log('scenario B (draft in browser 2, owner edit in browser 1, stale push from browser 2): OK — the owner letter survives');
}

/** Scenario C — the owner edits in both browsers: the later write wins, and neither is a draft. */
async function scenarioC(b1: Browser, b2: Browser, profile: Profile): Promise<void> {
  const id = 'x-c';
  const first = 'First real letter, written in browser one';
  const second = 'Second real letter, written later in browser two';
  const seeded = [draftableJob(id, 90)];
  b1.reset();
  b1.seed(seeded, profile);
  b2.reset();
  b2.seed(seeded, profile);
  const cloud = new Cloud(seeded, profile);

  b1.ownerEdits(id, first);
  assertOwnerLetter(b1.tag, b1.job(id), b1.app, first, 'after the first owner edit');
  b1.push(cloud);
  b2.receive(cloud);
  assert.equal(b2.job(id).coverLetter, first, `[${b2.tag}] the synced letter arrives`);

  await tick();
  b2.ownerEdits(id, second);
  assertOwnerLetter(b2.tag, b2.job(id), b2.app, second, 'after the second owner edit');

  // Browser 2 pushes the newer letter, then browser 1 pushes back its older snapshot.
  b2.push(cloud);
  assert.equal(cloud.job(id).coverLetter, second, 'the later write wins on the save path');
  b1.receive(cloud);
  assert.equal(b1.job(id).coverLetter, second, `[${b1.tag}] the older write loses on receive`);

  const pushedBack = b1.push(cloud);
  assert.equal(pushedBack.job(id).coverLetter, second, 'an older snapshot pushed back cannot rewind the letter');
  b2.receive(pushedBack);
  assert.equal(b2.job(id).coverLetter, second, `[${b2.tag}] the older write loses on receive too`);

  // Neither letter is a machine draft: no bookkeeping stamp anywhere in this scenario.
  for (const browser of [b1, b2] as Browser[]) {
    const job = browser.job(id);
    assert.equal(browser.app.autoDraftedAt(job), undefined, `[${browser.tag}] no machine stamp on an owner's letter`);
    assert.equal(browser.app.coverLetterAuthor(job), 'user', `[${browser.tag}] the winning letter is the owner's text`);
  }
  console.log('scenario C (owner edits in both browsers): OK — the later write wins and neither letter is a machine draft');
}

/**
 * Scenario D — a stale device replays an auto-draft AFTER the owner's edit, with a newer clock.
 * This is the load-bearing scenario for the ownership rule (see the negative control below):
 * here the machine stamp is *newer* than the owner's letter, so "later write wins" would lose
 * the owner's text and only the ownership rule saves it.
 */
async function scenarioD(b1: Browser, b2: Browser, profile: Profile): Promise<void> {
  const id = 'x-d';
  const ownerLetter = 'The letter the owner wrote before the stale device woke up';
  const seeded = [draftableJob(id, 88)];
  b1.reset();
  b1.seed(seeded, profile);
  b2.reset();
  b2.seed(seeded, profile);
  const cloud = new Cloud(seeded, profile);

  // Browser 1: the owner writes, and saves the workspace.
  b1.ownerEdits(id, ownerLetter);
  assertOwnerLetter(b1.tag, b1.job(id), b1.app, ownerLetter, 'after the owner edit');
  b1.push(cloud);
  assert.equal(cloud.job(id).coverLetter, ownerLetter, 'the owner letter is in the shared document');

  // Browser 2 is stale: it never received that write. It wakes up, scans, and the listing is
  // re-fetched with a newer timestamp — so its replay carries a newer clock than the owner's
  // letter it is about to meet.
  const relisted = { ...seeded[0], fetchedAt: new Date(Date.now() + 60_000).toISOString() };
  b2.refetch([relisted]);
  const scan = b2.runScan();
  assert.deepEqual(scan.drafted, [id], `[${b2.tag}] the slot still looks empty to the stale device`);
  const draft = b2.job(id);
  const stamp = b2.app.autoDraftedAt(draft);
  assert.ok(stamp, `[${b2.tag}] the replay carries a fresh auto-draft stamp`);
  assert.ok(
    stamp > (cloud.job(id).userStateUpdatedAt ?? ''),
    'D: the stale device’s draft stamp is newer than the owner letter it will meet'
  );
  assertMachineLetter(b2.tag, draft, b2.app, 'the stale device has drafted');

  // Browser 2 pushes through the save path. The ownership rule is the only thing that can win here.
  const saved = b2.push(cloud);
  assertOwnerLetter('[cloud]', saved.job(id), b1.app, ownerLetter, 'D: on the save path (mergeJobs)');
  assert.equal(b1.app.autoDraftedAt(saved.job(id)), undefined, "D: the losing draft's stamp is dropped with it");
  assert.equal(b1.app.coverLetterAuthor(saved.job(id)), 'user', 'D: the owner letter does not inherit the stale stamp');

  // The stale device converges when it receives the document it just wrote.
  b2.receive(saved);
  assertOwnerLetter(b2.tag, b2.job(id), b2.app, ownerLetter, 'D: after receiving the shared document');
  console.log('scenario D (stale replay with a newer stamp): OK — the owner letter wins and the stamp is dropped');
}

/** Scenario E — the per-day budget is persisted bookkeeping, not a per-browser counter. */
async function scenarioE(b1: Browser, b2: Browser, profile: Profile): Promise<void> {
  const ids = ['x-e0', 'x-e1', 'x-e2', 'x-e3', 'x-e4', 'x-e5'];
  const seeded = ids.map((id, index) => draftableJob(id, 90 - index));
  b1.reset();
  b1.seed(seeded, profile);
  b2.reset();
  b2.seed(seeded, profile);
  const cloud = new Cloud(seeded, profile);
  // One "today" for the whole scenario. The real scan passes no `now` and uses the clock; the
  // fixed value only keeps the UTC-day budget measured against a single day across the scenario.
  const today = new Date();

  // Browser 1 drafts up to the cap.
  const scan = b1.runScan(today);
  assert.equal(scan.planned.length, 5, `[${b1.tag}] the scan plans exactly the per-day cap`);
  assert.equal(scan.drafted.length, 5, `[${b1.tag}] the scan saves the per-day cap`);
  for (const id of ids.slice(0, 5)) assertMachineLetter(b1.tag, b1.job(id), b1.app, 'inside the day cap');
  assert.equal(b1.job(ids[5]).coverLetter, undefined, 'the sixth match is left for the next day');

  // Browser 1 saves the workspace; the stamps travel with the letters.
  b1.push(cloud);
  for (const id of ids.slice(0, 5)) {
    assert.ok(cloud.job(id).coverLetter && cloud.job(id).coverLetter.length > 200, `[cloud] ${id} holds the drafted letter`);
  }
  assert.equal(b1.app.autoDraftedTodayCount(cloud.jobs, today), 5, 'the shared document spends the day budget');

  // Browser 2 has drafted nothing itself: its local count is zero until it receives the document.
  const ownBookkeeping = b2.jobs.map((job) => b2.app.autoDraftedAt(job)).filter((at) => at !== undefined);
  assert.equal(ownBookkeeping.length, 0, `[${b2.tag}] no local draft bookkeeping of its own`);
  b2.receive(cloud);
  for (const id of ids.slice(0, 5)) {
    const stamp = b2.app.autoDraftedAt(b2.job(id));
    assert.ok(stamp, `[${b2.tag}] ${id} carries a stamp`);
    assert.equal(
      stamp,
      b1.app.autoDraftedAt(cloud.job(id)),
      `[${b2.tag}] ${id}’s stamp came from the persisted document, not from a local counter`
    );
  }
  assert.equal(b2.app.autoDraftedTodayCount(b2.jobs, today), 5, `[${b2.tag}] the day budget arrived with the document`);

  // Browser 2 scans: the budget is spent in every browser, even though this one drafted nothing.
  const secondScan = b2.runScan(today);
  assert.deepEqual(secondScan.planned, [], `[${b2.tag}] nothing more is planned once the day budget is spent`);
  assert.deepEqual(secondScan.drafted, [], `[${b2.tag}] nothing more is saved once the day budget is spent`);
  assert.equal(b2.job(ids[5]).coverLetter, undefined, `[${b2.tag}] the sixth match stays undrafted in the second browser`);
  b2.push(cloud);
  assert.equal(b1.app.autoDraftedTodayCount(cloud.jobs, today), 5, 'a second browser cannot spend the budget twice');
  console.log('scenario E (per-day budget across browsers): OK — five drafted in one browser, nothing in the other');
}

// ---------------------------------------------------------------------------
// The negative control: prove the assertions above are not vacuous
// ---------------------------------------------------------------------------

/**
 * Scenarios A, B, C and E are guarded by more than the ownership rule: in A, B and C the
 * owner's letter is already the *later* write, so "later write wins" produces the same answer;
 * E involves no competing owner letter. The rule that only the ownership rule can win is
 * scenario D, where the machine stamp is newer than the owner's letter.
 *
 * So the negative control removes exactly that rule — the two ownership lines of
 * letterWinner() — and re-runs the scenarios in a child process that imports the patched
 * module fresh. The patch is an exact, verified string replacement of
 *
 *   if (localAuthor === 'user' && remoteAuthor !== 'user') return local;
 *   if (remoteAuthor === 'user' && localAuthor !== 'user') return remote;
 *
 * and the original bytes are restored in a finally block, byte for byte. If scenario D still
 * passes with the rule disabled, the assertions above are vacuous and this script fails.
 * (The child's failure must name scenario D — a failure for any other reason is also a failure
 * of this proof, and is reported as such.)
 */
const OWNERSHIP_RULE = `  if (localAuthor === 'user' && remoteAuthor !== 'user') return local;
  if (remoteAuthor === 'user' && localAuthor !== 'user') return remote;`;

async function runNegativeControl(): Promise<void> {
  const original = readFileSync(AUTODRAFT_PATH, 'utf8');
  if (!original.includes(OWNERSHIP_RULE)) {
    throw new Error(`The negative control cannot find the ownership rule in ${AUTODRAFT_PATH} — it was renamed; update this script`);
  }
  const patched = original.replace(
    OWNERSHIP_RULE,
    `  // Negative control: the ownership rule is disabled; only "the letter written later" can win.
  void localAuthor;
  void remoteAuthor;`
  );
  writeFileSync(AUTODRAFT_PATH, patched, 'utf8');
  try {
    // Resolve tsx from this repo's node_modules (an absolute URL, so it does not depend on cwd).
    const tsx = import.meta.resolve('tsx');
    const result = spawnSync(process.execPath, ['--import', tsx, SCRIPT_PATH, '--negative-control'], { encoding: 'utf8' });
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
    if (result.status === 0) {
      throw new Error(
        `The negative control is vacuous: the scenarios still passed with letterWinner's ownership rule disabled.\n` +
        `Child output: ${output.trim().slice(0, 400) || '(none)'}`
      );
    }
    if (!output.includes('D:')) {
      throw new Error(
        `The negative control failed for an unexpected reason (no scenario-D failure in the child output).\n` +
        `Child output: ${output.trim().slice(0, 400) || '(none)'}`
      );
    }
    const firstLine = output.trim().split('\n').find((line) => line.includes('D:')) ?? '';
    console.log(`negative control: scenario D fails with the ownership rule disabled (child exit ${result.status}) — ${firstLine.trim().slice(0, 120)}`);
  } finally {
    writeFileSync(AUTODRAFT_PATH, original, 'utf8');
  }
}

// ---------------------------------------------------------------------------
// Fixtures and entry point
// ---------------------------------------------------------------------------

/** A job the planner will actually draft: real posting text (300+ characters) and a strong score. */
function draftableJob(id: string, score: number): Job {
  const description =
    `We are hiring a learning experience designer to build onboarding programmes, storyboard courses, write assessments and work with subject-matter experts across ${id}. `.repeat(3);
  return {
    id,
    source: 'Test board',
    externalId: id,
    title: 'Learning Experience Designer',
    company: `Company ${id}`,
    location: 'Remote',
    remoteScope: 'worldwide',
    remoteEvidence: 'Worldwide',
    url: `https://example.test/${id}`,
    description,
    tags: ['learning experience design'],
    fetchedAt: '2026-12-14T10:00:00.000Z',
    postedAt: '2026-12-13T10:00:00.000Z',
    status: 'new',
    notes: '',
    research: '',
    timeline: [],
    contacts: [],
    score: { total: score, components: [], matchedKeywords: [], missingKeywords: [], verdict: '' }
  } as unknown as Job;
}

async function main(): Promise<void> {
  const negativeControl = process.argv.includes('--negative-control');
  const app = await loadApp();
  const identity = app.useStore.getState().profile;
  const profile: Profile = { ...identity, name: 'Test Owner', updatedAt: '2026-12-15T00:00:00.000Z' };

  // Two independent browsers: two module instances, two stores.
  const b1mod = (await import('../src/store/useStore.ts?browser=1')) as StoreModule;
  const b2mod = (await import('../src/store/useStore.ts?browser=2')) as StoreModule;
  if (b1mod.useStore === b2mod.useStore) {
    throw new Error('the two browsers share one store instance — this proof would be vacuous');
  }
  const b1 = new Browser('browser 1', b1mod.useStore, app);
  const b2 = new Browser('browser 2', b2mod.useStore, app);

  await scenarioA(b1, b2, profile);
  await scenarioB(b1, b2, profile);
  await scenarioC(b1, b2, profile);
  await scenarioD(b1, b2, profile);
  await scenarioE(b1, b2, profile);

  if (!negativeControl) {
    await runNegativeControl();
    console.log('cross-browser auto-draft checks passed');
  }
}

main().then(
  () => process.exit(0),
  (error: unknown) => {
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    console.error(`cross-browser auto-draft checks FAILED\n${message}`);
    process.exit(1);
  }
);