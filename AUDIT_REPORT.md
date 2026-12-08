# GMP JobPilot — Full Project Audit

**Audit date:** 2026-12-08
**Audited repository:** `https://github.com/gmphub/jobpilot`
**Audited commit:** `4a77849 fix: stop Firebase sync write loop`
**Audit branch at report creation:** `docs/co-master-handoff`
**Live application:** https://gmphub.github.io/jobpilot/
**Reported user symptoms:**

- A job marked `Applied` in one browser does not appear as applied in the others.
- Three jobs marked `Not relevant` in one browser do not show the same feedback in the others.
- Hard refresh and Firebase sign-out/sign-in did not resolve it.

## Executive conclusion

The repository builds and the existing logic tests pass, but the current Firebase synchronization design is not safe for concurrent browser edits. The reported symptoms have concrete code-level causes:

1. **P0 — Conflict resolution compares feed freshness with user state.** `jobChangedAt()` uses the maximum of `fetchedAt` and timeline dates. A later feed refresh can therefore beat a newer user status mutation and restore an old `new`/open copy over `Applied` or `dismissed`.
2. **P0 — Firebase replaces the entire workspace document on every write.** Two browsers can write complete snapshots concurrently. The later snapshot can erase a change made by the other browser. There is no transaction, revision, compare-and-set, write queue, or entity-level Firestore structure.
3. **P1 — The current workspace payload includes CV data and may include base64 document data.** A Firestore document-size failure can block all later status and feedback synchronization. The UI still says the CV never leaves the device, which is not true after Firebase sign-in.
4. **P1 — Sync failures are dispatched but not visibly shown.** The user can see a local `Applied` state even if Firestore rejected the write.
5. **P1 — The Firebase lifecycle is not fully torn down on component cleanup.** Remounts can leave old subscriptions active.
6. **P2 — Remote payload versioning is not validated or migrated.** The envelope and payload use different version fields, and the remote payload is cast without validation.
7. **P2 — Documentation and product copy still describe the pre-Firebase “no account/no server” architecture.**

The first fix should not be a cosmetic refresh or another sign-out. It must make user-managed job state conflict-safe and make Firestore writes durable and observable.

## Audit scope and method

The audit was read-only with respect to application code. It covered:

- Firebase initialization, Auth, Firestore rules, snapshot listeners and writes.
- Zustand persistence, migrations, local/remote merge logic and job actions.
- Feed, dashboard, pipeline, application assistant and relevance-feedback UI paths.
- Backup payload shape, CV assets and privacy copy.
- PWA/service-worker caching and update behavior.
- Relay/server source fetching and operational limits.
- CI, deployment workflows, package scripts and repository documentation.
- Existing tests and local quality gates.

Authenticated live Firestore reads, browser network traces and the actual affected user's Firestore document could not be inspected from this audit environment. Those are required after the code-level fixes for final end-to-end confirmation.

## Verification results

All local baseline checks passed:

```text
pnpm typecheck                         PASS
pnpm exec tsx scripts/test-logic.mts   PASS
pnpm exec tsx scripts/test-relevance-feedback.mts PASS
pnpm build                             PASS
node --check server/index.cjs          PASS
git diff --check                       PASS
```

Build emits only the existing large-chunk warning for the generated JavaScript bundle. The test harness also prints a non-fatal Zustand warning because its mocked storage is unavailable; the test process still passes.

The GitHub quality-gates workflow currently runs typecheck, `test-logic.mts` and build. It does **not** run `test-relevance-feedback.mts`, even though that test is part of the repository's practical persistence/relevance gate.

## Findings by priority

### P0-1 — Wrong conflict clock for user-managed job state

**Files:**

- `src/store/useStore.ts:205-210`
- `src/store/useStore.ts:603-611`
- `src/store/useStore.ts:401-428`
- `src/store/useStore.ts:430-462`

Current helper:

```ts
export function jobChangedAt(job: Pick<Job, 'fetchedAt' | 'timeline'>): string {
  return [job.fetchedAt, ...(job.timeline ?? []).map((event) => event.date)]
    .filter(Boolean)
    .sort()
    .at(-1) ?? '';
}
```

`mergeRemoteState()` starts with local jobs and replaces a local job with the remote copy when `jobChangedAt(remote) >= jobChangedAt(local)`.

This mixes two unrelated clocks:

- `fetchedAt`: freshness of a source listing, often changed by a later scan.
- `timeline`: user/application mutations, including Applied, dismissed, interview and offer events.

Concrete failure sequence:

1. Browser A has a job with `status: new` and `fetchedAt = 10:00`.
2. Browser B marks it `Applied` at 10:01, adding a timeline event.
3. Browser A scans at 10:02 and receives the same role with a new `fetchedAt`, but source data still has `status: new` and the old timeline.
4. A remote snapshot merges Browser A's copy over Browser B's status because `fetchedAt = 10:02` is newer than the Applied timeline.
5. The merged state can be written back, erasing Applied for every browser.

The same failure affects `dismissed` from `markJobNotRelevant`, and any pipeline status set through drag-and-drop or the stage selector.

**Required fix:** separate source freshness from user mutation freshness. Add a stable, explicit user-state mutation marker, for example `userStateUpdatedAt` or a per-field mutation version, and update it whenever status, application URL, follow-up date, relevance or other user-controlled job metadata changes. Conflict resolution must use that marker for user-managed fields and `fetchedAt` only for source fields. Prefer field-level merge so a feed refresh updates title/description/salary without touching status, timeline, feedback or application data.

**Required regression tests:**

- Newer `fetchedAt` with older status must not undo Applied.
- Newer `fetchedAt` with older status must not undo dismissed/not relevant.
- A newer Applied status must win over an older open copy.
- A newer Not Relevant feedback event must remain after a scan merge.
- Application URL and follow-up updates must carry their own mutation evidence.

### P0-2 — Full-document last-write-wins Firestore writes

**Files:**

- `src/lib/firebaseSync.ts:42-47`
- `src/lib/firebaseSync.ts:83-92`
- `src/lib/backup.ts:4-20`

Every store change eventually calls `setDoc(workspaceRef(user), { state: buildBackupPayload() })`. This replaces the whole workspace document. There is no transaction or revision check.

Concrete race:

1. Browser A and Browser B both read document revision R.
2. A marks a job Applied.
3. B marks three jobs Not Relevant, or runs a scan.
4. A and B each debounce and write a complete snapshot based on R.
5. The later write replaces the earlier write; the earlier browser's change may disappear from Firestore.
6. Snapshot listeners merge the winner and can repeat the conflict.

The current “merge then save once” correction avoids one timestamp-generated write loop, but it does not make concurrent complete-document writes atomic or conflict-safe. An older in-flight write can also finish after a newer write and become the final document.

**Required fix, preferred design:** split user workspace data into Firestore entities/subcollections:

```text
users/{uid}/workspace/meta
users/{uid}/workspace/jobs/{jobId}
users/{uid}/workspace/feedback/{feedbackId}
users/{uid}/workspace/cvs/{cvId}          # metadata only, no large binary data
users/{uid}/workspace/drafts/{draftId}
```

Use `serverTimestamp()` or explicit mutation versions and merge only the changed entity. A job status mutation then cannot replace unrelated jobs or source scan results.

**Acceptable interim fix:** keep one document temporarily but add a revision envelope, serialize writes, maintain a pending mutation queue, reload the latest snapshot before each write, merge user fields with explicit mutation timestamps, and retry on conflict. This is less robust than entity-level documents and must include tests for two concurrent browser mutations.

### P1-1 — CV data and potential base64 documents are in the Firestore payload

**Files:**

- `src/lib/backup.ts:4-20`
- `src/types/index.ts:62-75`
- `src/components/Layout.tsx:146-150`
- `src/pages/Settings.tsx` privacy/data copy

`buildBackupPayload()` sends all `cvs`. `CVAsset.localDataUrl?: string` can contain a base64 PDF or other document. Firestore has a per-document size limit. Once the workspace becomes too large, `setDoc` fails and status/feedback writes can fail along with CV synchronization.

The sidebar currently says:

```text
Your CV never leaves this device.
```

That is false after the user signs into Firebase because the workspace includes profile data, CV metadata, extracted text and potentially `localDataUrl`.

**Required fix:** define an explicit sync projection. At minimum, exclude `localDataUrl` and other binary content from Firestore. Decide whether extracted CV text is syncable; disclose it clearly. Use Firebase Storage only if the user explicitly accepts it and rules are secured. Add payload-size checks and a visible error before a status mutation appears permanently synced.

### P1-2 — No visible synchronization acknowledgement or failure state

**Files:**

- `src/lib/firebaseSync.ts:33-35, 77, 90-91`
- `src/components/Layout.tsx:90-99, 162-164`

Firebase errors are dispatched as `jobpilot:firebase-error`, but Layout does not subscribe to those events. There is no visible “saving”, “saved”, “offline”, “failed” or “retrying” state. A local Applied or Not Relevant action therefore looks complete even if authentication expired, Firestore rules reject the write, the document is too large or the network is offline.

**Required fix:** expose a small sync status store or context:

- `signed-out`
- `connecting`
- `synced at ...`
- `saving`
- `offline/pending`
- `error — retry`

Keep local actions usable, but clearly identify whether the change reached Firebase. Add a retry queue with bounded backoff and an explicit flush before sign-out.

### P1-3 — Firebase subscriptions are not fully torn down

**Files:**

- `src/components/Layout.tsx:85-88`
- `src/lib/firebaseSync.ts:80-102, 117-123`

Layout starts the singleton sync but its effect cleanup returns only the separate user observer unsubscribe. It does not call `stopFirebaseSync()`. The `started` guard prevents repeated setup in normal cases, but remounts can leave the original store/auth subscription alive and make lifecycle behavior hard to reason about.

**Required fix:** either initialize Firebase sync once at the app root, or return a cleanup that calls `stopFirebaseSync()` and correctly reinitializes on mount. Add a development test or instrumentation to ensure one store listener and one Firestore listener exist after StrictMode effect replay.

### P1-4 — Relevance feedback is wired but its job-state side effect is not conflict-safe

**Files:**

- `src/components/JobRow.tsx:75-82`
- `src/pages/Feed.tsx:63-72, 234-238`
- `src/store/useStore.ts:430-462, 597-611`

The UI event path is correct:

```text
JobRow → mark-not-relevant event → Feed → markJobNotRelevant()
```

The feedback itself is unioned by `jobId|createdAt`, which is relatively resilient. However, `markJobNotRelevant()` also changes the job status to `dismissed`, and that status is subject to the faulty `fetchedAt` conflict clock. A stale source copy can therefore reintroduce an open job representation even though the feedback should hide it.

**Required fix:** make relevance feedback a durable per-job mutation/tombstone that the source upsert and remote merge cannot override. Preserve the dismissed/rejected/applied state independently from feed refreshes.

### P1-5 — Applied updates can lack new mutation evidence

**File:** `src/store/useStore.ts:464-487`

`markJobApplied()` deliberately does not add a timeline event when the job is already applied:

```ts
const alreadyApplied = job.status === 'applied';
...
timeline: alreadyApplied ? job.timeline : [...job.timeline, ...]
```

If application URL or follow-up changes after the first Applied action, those changes have no new timeline evidence and can be lost during a concurrent merge.

**Required fix:** add field-specific mutation timestamps or always add a meaningful timeline event for application URL/follow-up changes. Do not use timeline as the only conflict mechanism.

### P2-1 — Remote state versioning is inconsistent and unvalidated

**Files:**

- `src/lib/firebaseSync.ts:20, 43-47, 57-59`
- `src/lib/backup.ts:6-8`
- `src/store/useStore.ts:681-693`

The Firestore envelope writes `version: 1`, while the payload writes `version: 2`. The remote state is then cast directly to `Partial<AppState>` without checking either version or required fields. A stale, malformed or partially migrated Firestore document can be merged into current state.

**Required fix:** define an envelope type, validate it, migrate payload versions explicitly and reject/quarantine incompatible documents with a visible error. Keep local Zustand migration and remote Firestore migration separate but consistent.

### P2-2 — No Firebase synchronization tests exist

Existing tests cover scoring, content generation, persistence fixtures and relevance feedback, but there is no test suite for:

- two concurrent user status mutations;
- scan freshness versus pipeline status;
- feedback union across snapshots;
- stale snapshot after a local mutation;
- write queue serialization;
- Firestore permission/size failures;
- remote payload migration.

**Required fix:** add pure merge tests first, then mocked Firestore listener/write tests. Do not require real credentials in CI.

### P2-3 — Documentation and UI copy conflict with Firebase behavior

**Files:**

- `README.md:3, 15, 19`
- `plan.md:5, 10`
- `TODO.md:5, 51, 55`
- `src/components/Layout.tsx:147-150`
- `vite.config.ts:18`

Stale claims include:

- “without sending your data to a server”;
- “No backend, no database, no account”;
- “nothing leaves the device unless exported”;
- repository push still listed as blocked even though the project is now on `gmphub/jobpilot`;
- PWA description still says local-first without mentioning optional account sync.

The current product is still local-first, but Firebase sync is an explicit user choice that sends the persisted sync projection to Firestore.

**Required fix:** update product copy and TODO status after the sync design is stable. State exactly what is local, what is synchronized after sign-in and what is never sent.

### P2-4 — GitHub Actions quality gates omit relevance/persistence coverage

`.github/workflows/quality-gates.yml` runs:

- typecheck;
- `scripts/test-logic.mts`;
- build.

It does not run `scripts/test-relevance-feedback.mts`, despite that suite covering a user-requested filtering behavior and the repository rules requiring relevant persistence tests.

**Required fix:** add the relevance-feedback test to CI. Add sync merge tests as soon as they exist.

### P2-5 — PWA update parity remains a user-visible risk

**Files:**

- `vite.config.ts:11-67`
- `src/components/Layout.tsx:165-172`
- `src/main.tsx:7-11`

The service worker caches the app shell and installed desktop/PWA browsers can remain on an old bundle until update activation. Firestore URLs are not obviously cached by Workbox, so this is not the primary data-conflict cause, but different client bundles can make debugging impossible.

**Required fix:** add a visible build/version identifier and a sync protocol/version indicator. Verify that `Update available` activates the current bundle and that old clients cannot write an incompatible payload.

### P2-6 — Scheduled scan output is not the Firebase workspace

**Files:**

- `.github/workflows/job-scan.yml`
- `public/automation/scan.mjs`
- `server/index.cjs`

The scheduled GitHub job creates `data/jobs.json` and `data/digest.md` artifacts. It does not write normalized jobs into the user's Firestore workspace. The relay serves source results but does not perform account-scoped workspace writes.

**Required fix:** do not claim unattended Firebase feed updates until an explicit, secure ingestion design exists. If added later, use a server-side trusted path with strict user authorization and avoid exposing service-account keys to the browser.

### P2-7 — Relay has operational hardening gaps

**File:** `server/index.cjs`

The relay currently uses `Access-Control-Allow-Origin: *`, no authentication, in-memory cache only, fixed request timeout and no durable source health history. It is acceptable for public job-source proxying in a controlled deployment, but it is not an account workspace API and should not be used to accept user data or Firebase writes.

Future hardening should include origin restrictions, rate limiting, source-specific health states and explicit privacy wording.

### P2-8 — Repository documentation layout is stale

`README.md` describes `src/lib/sources/` as a directory while the current code uses `src/lib/sources.ts`. Several historical descriptions also refer to old source counts and the pre-Firebase architecture.

Update documentation only after the current source and sync architecture is finalized, to avoid repeating another stale handoff.

## What is confirmed to work statically

- Firebase workspace path is `users/{uid}/workspace/main`.
- Firestore rules restrict access to the authenticated owner's `main` workspace.
- Google sign-in is wired through `signInWithPopup`.
- Local `Applied` and `Not relevant` actions are wired in the UI.
- Relevance feedback is included in the backup payload.
- The Gist implementation is removed from current source code.
- TypeScript, build, logic and relevance tests pass.
- GitHub PR #21 removed Gist and PR #22 fixed the generated-timestamp write loop.
- Latest Pages deployment after PR #22 succeeded.

## What cannot be confirmed without authenticated browser access

The audit could not directly inspect:

- the affected user's Firestore document;
- the Firebase Auth UID associated with each browser;
- actual Firestore writes and snapshot network traces;
- live permission-denied, offline or document-size errors;
- whether every installed browser has activated the latest service worker;
- whether the deployed project rules exactly match the checked-in rules.

After P0/P1 fixes, use Edge, Chrome and Vivaldi with the same Google account and test Applied, Not Relevant, notes and a pipeline drag-and-drop without scanning. Check browser console/network logs for Firestore errors and verify the Firestore document directly in the Firebase Console.

## Recommended implementation order

1. Add pure merge tests that reproduce the reported Applied and Not Relevant failures.
2. Introduce explicit user mutation metadata separate from `fetchedAt`.
3. Make feed refreshes preserve user-managed fields.
4. Replace full-document last-write-wins with entity-level Firestore writes, or implement a tested serialized revision/merge queue as an interim step.
5. Exclude local binary CV data from the sync projection and update privacy copy.
6. Add visible sync status, acknowledgement and retry behavior.
7. Fix Firebase lifecycle cleanup.
8. Add remote payload validation/version migration.
9. Add all new regression suites to GitHub Actions.
10. Update README, plan, TODO and PWA copy.
11. Perform authenticated three-browser smoke testing and inspect Firestore rules/document state.

## Audit decision

Do **not** add more job sources, ATS automation or visual polish before the P0 synchronization issues are fixed and verified. The current code passes compilation but does not yet meet the product requirement that one private Firebase workspace be consistent across browsers.
