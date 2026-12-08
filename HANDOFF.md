# GMP JobPilot — Co-master Agent Handoff

**Updated:** 2026-12-08
**Repository:** `https://github.com/gmphub/jobpilot`
**Live app:** https://gmphub.github.io/jobpilot/
**Current branch:** `main`
**Current commit:** `4a77849 fix: stop Firebase sync write loop`
**Working tree at handoff creation:** clean

## 1. Mission and product contract

JobPilot is the owner's private job-search workspace. The target search is fully remote Learning Experience Design, Instructional Design, learning design, teaching-language, UX and related roles, operated from Italy/Europe. The app discovers, normalizes, scores and tracks jobs. It must not submit job applications automatically or mass-apply.

The user wants:

- The source code and agent improvements kept in GitHub.
- GitHub branches, pull requests, CI quality gates and GitHub Pages deployment for development.
- One private Firebase account workspace shared across browsers and computers.
- Google account sign-in and Firestore synchronization instead of GitHub Gist tokens.
- Persistent job, pipeline, CV, notes, feedback and settings data across browsers.
- Current/live remote roles only, with transparent eligibility and relevance filtering.
- A visible `Not relevant` action whose feedback improves later filtering.
- No LinkedIn/Indeed automatic access or automatic application submission.

Do not submit real applications. Never store or request raw ATS credentials. Keep final ATS submission behind explicit per-application approval if that work is resumed.

## 2. Important collaboration rules

Read `/tmp/jobpilot-github-audit/read.txt` before coding. Its key rules are:

- Do not work directly on `main`; fetch latest `main` and create a focused branch.
- Preserve another agent's uncommitted work. Do not force-push, reset, or erase another agent's changes.
- Keep commits focused and use pull requests.
- Required baseline gates are:

```bash
pnpm typecheck
pnpm exec tsx scripts/test-logic.mts
pnpm build
```

The repository also has `scripts/test-relevance-feedback.mts`; run it when touching relevance or persistence. Run `node --check server/index.cjs` when touching the relay/server. Run `git diff --check` before commit.

The project contract prioritizes, in order: data loss/privacy/unsafe submission/build failures; scoring, eligibility, evidence and persistence correctness; source adapters/CI/diagnostics; then visual polish.

## 3. Recent completed work

### Firebase migration

Merged in commit `32b6443`:

- Firebase Google popup sign-in.
- Private Firestore workspace at `users/{uid}/workspace/main`.
- Real-time `onSnapshot` listener.
- Debounced Firestore writes from Zustand store changes.
- Checked-in Firestore rules and `firebase.json`.
- Firebase UI in `src/components/Layout.tsx`.

Firebase project:

- Project ID: `jobpilot-14bc5`
- Console: https://console.firebase.google.com/project/jobpilot-14bc5/overview
- Auth domain: `jobpilot-14bc5.firebaseapp.com`
- Web app ID: `1:776356427532:web:364ec93a270b7ae83c3b29`

The user enabled Google sign-in and created Firestore in the Firebase Console. The user selected the European region during database setup and published the rules below. If troubleshooting later, verify these facts in the console rather than assuming the UI path.

Current console path:

`Databases & Storage → Firestore → Rules`

Current rules in `firestore.rules`:

```text
rules_version = '2';

service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/workspace/{workspaceId} {
      allow read, write: if request.auth != null && request.auth.uid == userId && workspaceId == 'main';
    }
  }
}
```

Rules allow each authenticated Google user to read/write only their own `main` workspace. Do not broaden them.

### Gist removal and convergence fixes

PR #21 was merged as commit `057f5e7`:

- Removed the old GitHub Gist UI, token prompts, sync buttons and Gist scan flows.
- Deleted `src/lib/githubSync.ts`.
- Added `src/lib/backup.ts` for common local JSON/Firebase workspace payload construction.
- Removed Gist imports from layout, scan, dashboard, feed, job detail and settings.
- Removed legacy Gist localStorage keys on app startup:
  - `github-gist-id`
  - `github-gist-token`
  - `github-gist-last-sync`
- Firebase is now the only account synchronization path.

The original Gist code remains only in historical Git commits. It is not used by the current app.

PR #22 was merged as commit `4a77849`:

- Fixed a Firebase write loop in `src/lib/firebaseSync.ts`.
- The comparison before deciding whether to save the merged workspace now excludes generated `exportedAt`.
- This prevents every snapshot from looking different and repeatedly rewriting Firestore with stale/local state.
- This was needed because the user changed a job to `Applied` in Edge but other browsers did not receive the status reliably.

Both PRs passed the GitHub quality-gates workflow. The latest GitHub Pages deployment also passed:

- Deployment run: `48024677617`
- Result: success
- URL: https://gmphub.github.io/jobpilot/

The user reported that after a full reset in Edge it showed the same 16 roles as the other browsers. The next required manual test is to mark one role `Applied` in Edge and verify that Chrome and Vivaldi update it without a scan or manual refresh after the deployed service worker is active.

## 4. Current Firebase implementation

### `src/lib/firebase.ts`

Initializes Firebase Auth and Firestore for project `jobpilot-14bc5`. The Firebase web config is public client configuration and is checked in here. Do not introduce private service-account keys into the client.

### `src/lib/firebaseSync.ts`

Important behavior:

1. `startFirebaseSync()` installs one Zustand subscription and an Auth state listener.
2. When a Firebase user is present, it listens to `users/{uid}/workspace/main`.
3. If no document exists, it writes the current local workspace.
4. If a document exists, it calls `useStore.getState().mergeRemoteState(remote)` with `suppressSave = true`.
5. It compares a stable workspace representation that excludes `exportedAt`.
6. If local data contributed to the merge, it writes the merged union back once.
7. Normal local store changes are debounced for 1 second and saved to Firestore.
8. Errors are dispatched as `jobpilot:firebase-error` events.

The document stores:

```text
users/{uid}/workspace/main = {
  version: 1,
  updatedAt: ISO timestamp,
  state: buildBackupPayload()
}
```

`buildBackupPayload()` in `src/lib/backup.ts` contains the persisted profile, jobs, preps, settings, last scan, CVs, application drafts, relevance feedback, application rules, application asset config and deleted-job tombstones.

### `src/store/useStore.ts`

Zustand persistence key: `gmp-jobpilot-v1`. Current persistence version is `7`.

`mergeRemoteState()`:

- Unions deletion tombstones.
- Unions relevance feedback.
- Unions jobs by ID and lets the newer `jobChangedAt()` evidence win.
- Filters starter jobs, deleted jobs and feedback-excluded jobs.
- Merges interview preparation by newest `updatedAt`.
- Merges CVs by ID and newest `updatedAt`.
- Merges application drafts by ID and newest `updatedAt`.
- Unions application rules, with remote rule values winning by ID.
- Uses newer profile timestamps.
- Shallow-merges settings and source toggles.
- Uses the newer scan report.

The job status `Applied` is represented directly on `Job.status` and also gets a timeline event through `setJobStatus()` / `markJobApplied()`. Feed and dashboard exclude pipeline jobs from the open feed.

## 5. Main UI and data flows

- `src/main.tsx`: PWA registration, SPA redirect restore, application hash callback, legacy Gist localStorage cleanup.
- `src/App.tsx`: routes and app shell.
- `src/components/Layout.tsx`: Firebase sign-in/sign-out button and automatic `startFirebaseSync()` startup. It no longer shows `Sync this browser`.
- `src/hooks/useScan.ts`: source scan and local store update. It no longer pulls/pushes Gist.
- `src/pages/Dashboard.tsx`: counts open roles/pipeline/interviews, scan button, sources table and links to `/feed?source=...`.
- `src/pages/Feed.tsx`: filters, active feed, source/score/seniority filters, Apply/Open/Not relevant/Dismiss actions. It excludes pipeline jobs and profile/eligibility/feedback-excluded jobs.
- `src/pages/JobDetail.tsx`: job workspace, stage selector, Apply, Not relevant, tailoring, cover letter, interview prep, original posting and timeline.
- `src/pages/Settings.tsx`: profile, source toggles, automatic scan preferences, Firebase-independent JSON export/import, reset, source directory and autofill bookmarklet. The old GitHub Sync section is gone.
- `src/lib/sources.ts`: source fetching, normalization and deduplication.
- `src/lib/scoring.ts`: relevance, remote eligibility, scoring and feedback exclusion.
- `src/lib/applicationAssistant.ts`: application rule/asset validation and safety gates.
- `src/pages/ApplicationAssistant.tsx`: preview/approval flow; do not weaken its blockers.

## 6. Sources and product boundaries

Current enabled source defaults in `useStore.ts` include Remotive, Jobicy, Himalayas, eLearning Industry, HigherEdJobs, TES, Remote.co, Arbeitnow, Remote OK, We Work Remotely, Working Nomads, Jobspresso, Remote Leaf and Authentic Jobs. Foundever is disabled by default.

The project has a relay/server path and source adapters from earlier work. Public feeds must be normalized into the existing `Job` model, return per-source status and tolerate malformed/blocked responses. HigherEdJobs anti-bot gates, Remote.co timeouts and some specialist boards may remain unreliable. Do not pretend a source is live without a verified fetch.

Remote eligibility must continue to distinguish worldwide, region-limited, country-locked, onsite/hybrid and unknown roles. User-specific exclusions include Arabic language roles. Do not weaken filters merely to increase job counts.

## 7. Known documentation drift

`README.md` and `plan.md` still contain old statements such as “no account, no server, no database” and “nothing leaves the device unless exported.” Those statements were accurate before Firebase account sync and are now partially outdated. The next documentation task should update them to say:

- The app remains local-first.
- LocalStorage holds the browser workspace.
- When the user signs into Firebase, the persisted workspace is synchronized privately to that user's Firestore document.
- CVs, application history and notes therefore do leave the device only after deliberate Google sign-in, under the published per-user rules.
- Job boards and relay/network behavior still need separate privacy wording.

Do not change this handoff's Firebase facts without checking the source code and Firebase Console.

## 8. Unresolved risks and recommended tests

### P0/P1: verify status propagation end to end

Use three browsers (Edge, Chrome, Vivaldi), the same Google account `<the owner’s Google account>`, and the live URL.

1. Force-refresh each browser after the latest deployment so the new service worker is active.
2. Confirm each browser shows `Signed in · <the owner’s Google account>`.
3. Confirm all three show the same role count.
4. In one browser change a role to `Applied`.
5. Verify the other two browsers receive the status and remove that job from the open feed without clicking Scan now.
6. Change a job to `Not relevant` and verify feedback and exclusion propagate too.
7. Verify a browser signed into a different Google account cannot read the first account's workspace.
8. Check the browser console/network if propagation still fails; look for `permission-denied`, `Firebase save failed`, or repeated Firestore writes.

### Remaining technical risks

- Firestore writes replace the whole workspace document. Concurrent writes can still conflict even though merges attempt to union entities. A future P1 improvement should add a monotonic workspace revision or split high-churn entities into documents if needed.
- The Firestore document may eventually approach Firestore's document-size limit if many jobs, CVs and full descriptions are retained. A future migration should store normalized short job metadata or split collections before reaching that limit.
- `mergeRemoteState()` uses timestamps and IDs as conflict evidence. Equal timestamps and simultaneous edits need targeted tests.
- Firebase errors are dispatched but the current top-level UI does not clearly show a persistent sync error state. Add a small non-invasive status indicator only after reproducing a real error.
- The PWA service worker can leave an older bundle active in installed desktop apps. Test the Update available flow and document force-refresh/reinstall steps.
- The scheduled GitHub Actions job scan produces artifacts, but it is not automatically writing those results into the Firebase workspace. Do not claim unattended Firebase feed updates until that integration exists.
- The source adapters and relay may have different behavior from the static PWA. Verify deployment and CORS/timeout behavior before changing source filters.

## 9. Quality gates and deployment

Local baseline:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm exec tsx scripts/test-logic.mts
pnpm exec tsx scripts/test-relevance-feedback.mts
pnpm build
node --check server/index.cjs
# when relevant
git diff --check
```

CI workflow: `.github/workflows/quality-gates.yml`

- pnpm 11.25.0
- Node 22
- `pnpm install --frozen-lockfile`
- `pnpm typecheck`
- `pnpm exec tsx scripts/test-logic.mts`
- `pnpm build`

Pages workflow: `.github/workflows/deploy-pages.yml`

- Trigger: push to `main` or manual dispatch.
- Node 22 and pnpm 11.25.0.
- Builds `dist`, verifies `dist/index.html`, uploads and deploys Pages.

Job scan workflow: `.github/workflows/job-scan.yml`

- Scheduled every six hours UTC and manually dispatchable.
- Produces `data/jobs.json` and `data/digest.md` as artifacts.
- Uses Node 22.

## 10. Exact continuation procedure

```bash
cd /tmp/jobpilot-github-audit
git fetch origin
git switch main
git pull --ff-only origin main
git status --short --branch
```

Before coding, inspect open PRs/issues and any uncommitted work. Create a focused branch:

```bash
git switch -c fix/<short-name>
```

After coding, run the baseline gates, commit one logical change, push the branch and open a PR. Never force-push. Use the GitHub Actions result as the final gate before merge.

## 11. Recommended next task

The smallest useful next task is a browser-level Firebase propagation test and, if it fails, a focused fix. Test `Applied` and `Not relevant` propagation across Edge, Chrome and Vivaldi first. Do not add more job sources or ATS automation until cross-browser persistence is demonstrably correct.

After that, update `README.md`, `plan.md` and `TODO.md` so their privacy and architecture statements match Firebase account sync. Then add regression tests for the Firebase merge comparator and simultaneous job-status updates, ideally with mocked Firestore snapshots rather than live credentials.

## 12. Safety reminders

- Do not submit job applications.
- Do not access LinkedIn or Indeed automatically.
- Do not accept or invent work authorization, sponsorship, salary, demographic, criminal-history, disability or availability answers.
- Do not weaken application approval blockers.
- Do not put Firebase service-account credentials in the client or repository.
- Treat the user's CV and application history as sensitive personal data.
- Verify current Firebase Console instructions instead of relying on old menu names.
