# GMP JobPilot — Co-master Agent Handoff

**Updated:** 2026-12-30
**Repository:** `https://github.com/gmphub/jobpilot`
**Live app:** https://gmphub.github.io/jobpilot/
**Original handoff branch:** `main` (see `git log` — this file is updated in-place per handoff; the header commit is not bumped on every merge)
**Working tree at handoff creation:** clean

## Release follow-up, 30 December 2026

[PR #594](https://github.com/gmphub/jobpilot/pull/594) passed [main checks](https://github.com/gmphub/jobpilot/actions/runs/52692420465). Live verification surfaced a previous board detail URL and an outgoing URL for one eLearning Industry listing. The follow-up supports the hosted and local relay formats, groups the two IDs for display, and prevents rediscovery from overriding the original application state. Keep the saved jobs, grant start and dispatch locks intact. Verify the signed-in Dashboard and Feed after sync, then check [#467](https://github.com/gmphub/jobpilot/issues/467) for the latest publication evidence. An earlier listing is not a new opt-in. The first unattended receipt still needs independent production evidence.

## Automation readiness review, 30 December 2026

The release candidate for [#467](https://github.com/gmphub/jobpilot/issues/467) and [#331](https://github.com/gmphub/jobpilot/issues/331) starts from a26b853. Earlier dated notes describe historical states. Preserve existing grants and decisions. No employer action is part of verification. Keep the Rise interview deferred.

1. Check the full test suite, the five Firestore emulator suites and the separate cloud checks in [cloud/README.md](cloud/README.md). Check generated scanner parity and both workflow copies. Use the protected release path. The rules have no schema change in this revision.
2. Check Pages and the matching relay, then the private daily Worker, desk and dedicated runner bridge 1.0.1 as one coordinated release. Preserve active reservations and receipt files. A push to main can start production discovery and notifications. Use isolated fixtures for dispatch tests.
3. Compare the next scheduled artifact, merged snapshot and Pages generation. A schedule trigger can be late even when a run succeeds. Inspect overdue warnings, adapter errors and unresolved employer links separately. Verify installed PWA updates and authenticated browser synchronization before marking the visual checks complete.
4. For rollback, revert only the change through a reviewed PR. Restore matching compatible runner builds. Preserve feed history, private answers, existing consent, receipts and locks. Reconcile any uncertain outcome before retrying.

> **2026-12-16 — CV cloud integrity:** CV uploads now require R2 read-back and byte-for-byte comparison before a record is marked `cloud-verified`. CV records distinguish `cloud-verified`, `cloud-available` (legacy object with no local source/hash), `local-only`, and `cloud-error`; each eligible card offers Verify cloud / Retry cloud upload. SHA-256 metadata is stored with the CV record. Existing objects are not deleted or re-uploaded automatically. Live second-browser verification remains PENDING in `docs/visual-verification.md`.



> **2026-12-16 — manual import:** Explicit import of an excluded Superside role vanished; this change preserves earlier relevance feedback while allowing an explicit later import and preventing the import from re-filtering unrelated jobs. The selected runner now receives the approved profile location, LinkedIn and portfolio alongside existing contact fields; intercepted form tests passed. Automated and emulator tests passed; visual live verification pending. Superside has a prepared form and requires attachment / explicit owner answers.

> **2026-12-16 — sync size recovery:** Edge reported workspace too large. A local backup was exported; the cloud holds additional jobs, so none were deleted. The sync projection omits only recalculable scores for jobs explicitly excluded by feedback. Confirm live sync and reload before closing the board item.

> **2026-12-16 — PR #236:** Reconciled standing-answer implementations, retained legacy location restrictions, showed the actual runner mode, and added standing-answer tests to CI. Live supervised Apply verification is pending in `docs/visual-verification.md`; never submit without explicit authorization. Rise remains deferred.

> **2026-12-09 handoff — external review + platform work (Inkling, OpenCode session):**
> PRs #38, #44–#55 merged (PRs #39–#46 are Dependabot). Summary:
> - **Gist backup deleted** (token exposure; it was world-readable). Firebase is the only sync path.
> - **PII scrubbed** from tracked source/docs; portfolio links kept deliberately (owner's public brand).
> - **Branch protection on `main`**: PRs + `Typecheck, logic, persistence tests, and build` gate required, admins included, no force-push.
> - **Dependabot + CODEOWNERS** merged. Follow-up issues tracked in #44; see `docs/AUDIT-FOLLOWUP-2026-12-08.md` and `docs/source-audit-2026-12-08.md`.
> - **Sources**: dead feeds retired (Working Nomads, Jobspresso, Authentic Jobs removed from the source adapters and from persisted settings); We Work Remotely pulls the design feed; Remote Leaf re-implemented on its XML sitemaps via the relay (`https://jobpilot-relay.cyclicgmp.workers.dev`); Remotive's API ignores `search=` (pulls a fixed ~15-item window); customer-support roles are no longer treated as a relevance family, and Remote.co was retired (paid site).
> - **Firestore doc exceeded 1 MiB** → "SYNC ERROR: workspace too large" in every synced browser. Fixed by blanking per-job `description` in the Firebase payload only (local storage keeps full text; merge paths tolerate absent descriptions). Verified: badge flips back to **Synced**; write round-trips confirmed.
> - **Relay:** `worker/relay.mjs` deployed to Cloudflare Workers (`jobpilot-relay`); old `manus.space` relay is dead (HTTP 401). App fetches relay-dependent sources through it (`Settings → Source directory → Source relay URL`, synced via Firebase).
>   - **Himalayas currently 429s Cloudflare egress IPs** (works fine from residential IPs, verified via curl). Relay degrades to partial/empty instead of 502; revisit via Fly.io/Render if Himalayas matters (owner declined Fly so far — held pending their call).
> - **Service worker staleness:** the SPA serves old bundles until the SW updates; one or two reloads per browser after each deploy.
> - Commits authored in this session show `Gian Mario Pintus <gmpintus@g-MM.local>` (local git identity); PRs appear as `gmphub`. A bot identity is not yet configured.

> **2026-12-11 handoff — CV Studio cards, application upload/confirmation states, source retirement (Inkling, OpenCode session):**
> - **CV Studio library**: each CV now renders as its own card; the delete (bin) action stays inside that card at every width. PRs #118 (card per CV), #121 (actions inside the card), #122 (long labels wrap). Live-verified by DOM geometry at 900–1920 px.
> - **Application Assistant** (#7, PR #120): upload readiness is visible before approval (`N/M uploads confirmed`, `Ready to upload` / `Uploaded` with asset id); after the ATS send the draft moves to `submitted` and asks for the confirmation outcome (`Confirmation seen` → `confirmed`; `No confirmation` → `submission-uncertain`); `detectSubmissionConfirmation()` recognises common ATS confirmation text; `submission-uncertain` is never retried automatically (`retryAllowed()`), and the UI shows `Automatic retry disabled`.
> - **Sources**: Working Nomads, Jobspresso and Authentic Jobs removed from `src/lib/sources.ts`, defaults and persisted settings. Remote Leaf relay now reads the schema.org `JobPosting` JSON-LD of each matched job page (title, company, location, description, salary, posted date, employment type) instead of deriving the title from the URL slug, bounded to 36 pages per invocation (Workers subrequest limit) with the result cached 15 min.
> - **Docs**: this handoff and `read.txt` updated with the current gate list, protected-main workflow and the visual-verification rule.

## 2026-12-16 — Current repository state (GitHub review)

**Snapshot checked:** `main` at `b054bb3afaf57af57a371503191996c3577a8f57`. Fetch `origin/main` before acting; this is a dated snapshot.

### Merged and deployed
- **#247 — CV cloud integrity**, merged as `a9a68b4`: new uploads require authenticated R2 upload, read-back and byte-exact comparison before `cloud-verified`. Legacy cloud-reachable is not proof of byte identity. Do not delete or bulk re-upload existing CVs.
- **#245 — one-click runner launch:** Apply can launch the local Runner through `jobpilot-runner://`; owner-side macOS installer and supervised live test remain owner tasks.
- **#244 — standing-answer regression coverage:** merged.
- **#236 — standing-answer reconciliation and runner-mode visibility:** merged.
- Latest checked main CI `49839999616` and Pages deployment `49839999384` passed for `b054bb3`.

### Open PRs — not merged
- **#248 — Audit CV auto-run** (`fix/audit-cv-button-runs-audit`, `3d25fd3`): opens the ATS panel and runs the actual PDF audit automatically. CI `49811530377` passed; PR remains open.
- **#254 — per-CV PDF profile import** (`feat/cv-import`, `465ed95`): reads one- and two-column PDFs into separate structured profiles and offers owner-confirmed import. CI `49837039893` passed; PR remains open. Review parsed profile fields before confirming.
- **#255 — Apply evidence HTML cleanup** (`fix/apply-panel-html-and-filename`, `81ad107`): sanitises location evidence and avoids literal `undefined`. CI `49850722102` passed; PR remains open.
- **#246 — employer ATS destinations** (`fix/employer-application-url`, `f0c7c07`, draft): separates source listing `Job.url` from employer destination `Job.applyUrl`, preserves it through sync and passes it to the runner. Not merged; needs branch synchronization/conflict review.
- **#242 — explicitly approved Lever answers** (`feat/lever-approved-answers`, `837baa6`) and **#243 — employer form answers** (`feat/runner-form-answers`, `809b8da`) are OPEN and non-mergeable against the moving main in this snapshot. They overlap in runner/Apply files and must be reconciled together. #243 belongs to an external agent: never reset, force-push, rewrite or overwrite that branch. Remove hardcoded personal/demographic defaults from public code; voluntary demographic and unknown questions stay blank unless the owner explicitly supplies an answer for that application. Verify required CI before merging.

### CV selection and tailoring contract
- `src/lib/cvChoice.ts` recognises **Learning Architect** as a strong LXD signal. LXD is the preferred CV for Learning Architect roles; Instructional Design and Teacher CVs are selected when the posting strongly indicates those categories. `scripts/test-cv-choice.mts` includes the CodePath Learning Architect regression.
- `src/lib/tailoring.ts` and `src/lib/tailoredCv.ts` reorder existing skills/tools and prioritise evidence already in the selected structured profile. Never invent qualifications, tools, skills, achievements or eligibility answers.
- Required product workflow: select the correct CV; compare its own confirmed profile and actual PDF with the job; show matched evidence and truthful gaps; generate a separate ATS-safe PDF; audit that exact PDF; show changes for owner approval; pass the exact approved filename and bytes to the runner. Never overwrite the master or silently regenerate different content after approval.
- #254 is an important dependency for safe tailoring of Teacher and Instructional Design CVs because each PDF must have its own profile. Treat imports as proposals until the owner confirms the parsed data.

### Owner-side verification still pending
- Verify the three existing production R2 PDFs and download each in a second browser. “Cloud copy reachable; original bytes unavailable for comparison” is not byte-exact verification.
- After #248 deploys, confirm Audit CV starts automatically for each card.
- After #254 deploys, inspect each imported profile before confirming.
- Confirm the Runner URL scheme is installed on macOS and test supervised mode only; stop before final Submit.
- Never send a real application as a development test.

### Next sequence
1. Fetch latest main and inspect current PRs/checks.
2. Reconcile #248 and #254 carefully; both touch `AtsPanel.tsx`/`CVStudio.tsx`.
3. Review #255 and #246 on their own branches.
4. Reconcile #242/#243 in an isolated integration branch, preserving #243's external-agent branch unchanged.
5. Implement the pre-Apply tailored-CV review/approval workflow and ensure the exact approved PDF is sent.
6. Mark visual checks DONE only with date, verifier and observed evidence.

> **2026-12-16 — employer ATS destination integration:** Job-board discovery URL remains `Job.url`; owner-supplied employer destination is `Job.applyUrl`. Apply validates, tailors and launches against the employer URL while preserving the original listing. Original PR #246 remains untouched; this integration branch reconciles its feature against current main. Automated URL, persistence and sync tests are required. Live Jobicy → Greenhouse verification remains PENDING; runner stops before final Submit.

## 1. Mission and product contract

JobPilot is the owner's private job-search workspace. The target search is fully remote Learning Experience Design, Instructional Design, learning design, teaching-language, UX and related roles, operated from Italy/Europe. The app discovers, normalizes, scores and tracks jobs. Only the dedicated Select & submit action authorizes an automatic send for one posting. Never mass-apply.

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

### One-click Apply starts the runner from the web app (2026-12-16, PR C — implemented, pending owner install)
- What: clicking **Apply** in JobPilot (any browser, including GitHub Pages) now starts the local runner. Without the runner connected, the button hands `jobpilot-runner://apply?job=<id>` to the operating system instead of doing nothing; with it connected, the existing `window.jobPilotSend` path is unchanged.
- Runner side: `runner/jobpilot-apply-url.mts` parses the URL, attaches over CDP (opening the Edge window first when nothing listens), connects the desk bindings, opens the job's apply page, waits for `button[data-jobpilot-send]` (logging the page's own blocker text if it stays disabled), and makes ONE trusted Playwright click on it — the page's trusted-click guard (`event.isTrusted`, runner/selected.mts) is what authorizes the send, and a synthetic `el.click()` is never used. The process stays alive until the final receipt is recorded (the `[data-pending-send]` marker, or the receipt file when the desk tab is closed).
- macOS side: `runner/install-runner-app.command` (one-time, owner-run) creates `~/Applications/JobPilot Runner.app` — an osacompile applet claiming the `jobpilot-runner` scheme (bundle id `info.gmphub.jobpilot.runner`, registered via `lsregister`) that starts the runner for the delivered URL; `--uninstall` removes it. Runner output lands in `~/.cache/jobpilot-playwright/runner-app.log`. The installer was verified end-to-end in a sandbox home (fake repo + stub tsx): URL delivery, helper quoting and reinstall/uninstall all confirmed. The owner must run the installer once themselves — it was NOT run on this machine.
- App side: `src/lib/runnerLaunch.ts` (`launchRunner`, with the `__jobPilotRunnerLaunches` test hook that replaces the navigation so CI never leaves the page); `SubmitSelection.tsx` button now `disabled={!!reason}` (no longer requires the runner connection), routes to the launcher when `window.jobPilotSend` is missing, and the long "Not connected. Start the runner…" paragraph is one short line: "The runner opens in your Edge window."
- Tests/gates: `scripts/test-runner-launch.mts` (button enabled without the runner; untrusted click does nothing; trusted click records `jobpilot-runner://apply?job=test`), added to the browser smoke tests in `.github/workflows/quality-gates.yml`. All gates green locally: `tsc --noEmit`, `vite build`, `test-runner-launch.mts`, `test-selected.mts` (unchanged contract), and `JOBPILOT_LAUNCHER_DRY_RUN=1 runner/jobpilot-apply.command` still prints the dry-run lines.

### CV deletion tombstones (2026-12-11)
- Bug: deleted CVs reappeared on the next sync — CVs merged by `updatedAt`, no deletion marker, unlike jobs (`deletedJobIds`).
- Fix: `deletedCvIds` tombstones added to `AppState`, `useStore` (removeCv records the id; merge/import/migrate/persist-merge/partialize/resetAll all filter CVs by tombstone), `firebaseSync.mergeSyncPayload` (union + filter), and backup export. Old local tombstones survive snapshot merges; CVs deleted on any device stay deleted.
- Validated: typecheck + logic tests + sync-merge test extended with CV tombstone regression (`test-sync-merge.mts`).

### Cloud CV binaries in Cloudflare R2 (2026-12-10/11, merge commit 62d7904 — PR #102)
- Replaced Firebase Storage (requires Blaze billing = real card, breaks the free-app requirement) with Cloudflare R2 bucket `jobpilot-cvs` (location eeur) + Worker `jobpilot-cvs` (`worker/cv.mjs`, `wrangler.cv.toml`) serving `https://jobpilot-cvs.cyclicgmp.workers.dev`.
- The worker verifies Firebase ID tokens (RS256 via Google x509 certs) and keeps CVs private per user at keys `cvs/{uid}/{originalFilename}`. Routes: POST `/cv/upload`, GET `/cv/{uid}/{filename}`, DELETE same path, GET `/cvs` list. No CORS cookies; `Access-Control-Allow-Origin: *`.
- App side: `src/lib/cvCloud.ts` (WORKER URL + bearer-token fetch helper — token only sent to the worker URL), `src/lib/cvStorage.ts` rewritten (upload/download/delete against the worker), `firebase.ts` lost `getStorage`/`firebaseStorage`, `cvFolder.ts` download now attaches the token, CVStudio keeps `storageUrl` as a sync-capable source, `storageUrl` comment updated.
- Added `scripts/test-cv-worker.mts` (real RS256 signing + in-memory R2 stub + monkey-patched cert endpoint) and wired it into quality gates. All gates green; PR #102 merged (commit `62d7904`, merge of `dc9ca58`); Pages deployed. Live bundle contains the worker URL.
- Worker version ID `1b42c4fe-e576-460d-9728-cdebb08f80aa`.
- Remaining: live signed-in upload/download cross-browser verification — needs one user browser session (Firebase anonymous + email/password providers are disabled in project `jobpilot-14bc5`, so no token can be minted by the agent). Project board item: "[CV] Cloud CV binaries in Cloudflare R2 (token-verifying Worker)".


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

The historical per-user example is obsolete. Use the checked-in `firestore.rules` as the intended policy. Only the owner may access their own main workspace. Compare with the deployed rules before declaring production parity. Pages deployment does not publish Firebase rules.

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

- `src/main.tsx`: PWA registration, SPA redirect restore, application hash callback, one-time cleanup of legacy sync credentials.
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

Source availability (verified 2026-12-09, see `docs/source-audit-2026-12-08.md`):

- **Working**: Jobicy, Remotive (fixed-but-limited), Arbeitnow, Remote OK, We Work Remotely (design feed), Remote Leaf (via relay), TES, eLearning Industry, HigherEdJobs (via relay).
- **Relay required**: Himalayas (currently 429-throttled from Cloudflare egress — see handoff note), eLearning Industry, TES, Remote Leaf — all routed through `https://jobpilot-relay.cyclicgmp.workers.dev` via `Settings → Source directory → Source relay URL`.
- **Retired (removed from code and settings)**: Working Nomads (feed gone), Jobspresso (empty feed), Authentic Jobs (no relevant results). Foundever stays off.
- **CS multilingual roles**: customer-support titles are no longer accepted as a relevance family; the multilingual boards (Infojobs/Indeed/LinkedIn alerts) remain the source for those roles if wanted.

Defaults in `useStore.ts` reflect the above.

The project has a relay/server path and source adapters from earlier work. Public feeds must be normalized into the existing `Job` model, return per-source status and tolerate malformed/blocked responses. HigherEdJobs anti-bot gates and some specialist boards may remain unreliable. Do not pretend a source is live without a verified fetch.

Remote eligibility must continue to distinguish worldwide, region-limited, country-locked, onsite/hybrid and unknown roles. User-specific exclusions include Arabic language roles. Do not weaken filters merely to increase job counts.

## 7. Workspace privacy

The owner signs in with Google. The browser keeps a working copy, and Firestore stores the workspace projection described in README.md. Explicit CV uploads use authenticated R2 storage for original files. Connecting a folder does not copy original files to R2. Treat exported backups as private.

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
- The scheduled GitHub Action publishes `public/automation/jobs.json` to main every hour (auto-merge PR). It does NOT write into the Firebase workspace — jobs appear via the scan path on each browser, not by direct sync. Do not claim cross-browser job propagation happens without a scan or an import.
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

- Scheduled every hour UTC and manually dispatchable.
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

Status update (2026-12-09): the Firebase document-size failure (the main sync blocker) is fixed and verified — Firestore round-trips confirmed writing/reading a lean payload, and the badge clears once each browser picks up the new bundle.

Current next steps are in the latest dated handoff and TODO.md. The scheduled feed decision is recorded in #59.

## 12. Safety reminders

- Do not submit job applications.
- Do not access LinkedIn or Indeed automatically.
- Do not accept or invent work authorization, sponsorship, salary, demographic, criminal-history, disability or availability answers.
- Do not weaken application approval blockers.
- Do not put Firebase service-account credentials in the client or repository.
- Treat the user's CV and application history as sensitive personal data.
- Verify current Firebase Console instructions instead of relying on old menu names.

### PR #174 · Supervised application progress
Previously a manual Next click left no runner evidence. Supervised runs now log trusted and scripted clicks separately from observed stage changes. Interview detection pauses subsequent fills and Next attempts. These events are terminal-only and never count as submissions. Chromium fixtures cover a stalled click, same-page interview and navigation to review. Runner tests and typecheck passed. Live Rise verification is pending on a fresh run. Check the profile log, click Next once, then verify the interview pause before proceeding manually.

### 2026-12-13 · codex/runner-audit-fixes · PR #174
After progress instrumentation (0b55bbc), a pointer-only fixture reproduced a limitation of DOM click(). The runner now uses browser pointer input and checks for stable changes before refilling. The CLI test goes from profile to a simulated voice interview, then verifies there was only one autofill. Local checklist in read.txt passed. Keep the PR in progress. The original Rise click was manual and the exact cause there remains unverified. Next live check on a fresh session only, with the applicant available. Do not restart the deferred interview. Profile recovery and published restore verification are also pending.

### PR #174 · Settings recovery
Runner commit f0671c3 passed GitHub Actions run 49075000045. The isolated Settings test reproduced a missing second confirmation when selecting the same JSON backup after cancelling. Clearing the picker allows retry. The local browser test verifies cancellation, confirmed restore and persistence after reload without connecting to Firebase. It does not recover an overwritten cloud profile. Published and authenticated verification remains pending.

## 📌 Addendum — 2026-12-14 (LinkedIn importer built, branch `feat/linkedin-gmail-importer`)

Built on top of `feat/second-owner-account` (so it contains PR #184's commits; rebase onto main after #184 merges).
- `public/automation/linkedin-alerts.mjs` — Gmail (read-only) → parse LinkedIn alert emails → canonical URL dedupe → feed shape.
- `scan.mjs` calls it only when `GMAIL_CLIENT_ID/SECRET/REFRESH_TOKEN` are set; `job-scan.yml` passes the secrets.
- `scripts/test-linkedin-alerts.mts` (added to quality-gates) — synthetic fixtures + mocked Gmail. Parsers are UNVERIFIED against real emails.
- `scripts/gmail-refresh-token.mjs` — mints a gmail.readonly token with a Desktop client (PKCE). Replaces the `opencode auth login gws-default` dependency for CI.
- `docs/linkedin-alerts.md` — setup. Watch the 7-day refresh-token expiry while the OAuth app is in Testing.
- Remaining: user-side OAuth setup, real-email fixture, tune parser. Not run end-to-end against Google.

### 2026-12-13 · Recovery and supervised runner follow-up · PR #174
On codex/runner-audit-fixes, 7768a33 addresses a reproduced rollback when the backup clock predates the remote copy. Changed profile and preference records receive a new timestamp on confirmed restore. Identical records retain their clock. Settings now warns about sync. The isolated browser test uses two Chromium contexts with in-memory Firebase adapters. It exercises transaction merge, deleted-job filtering, ignored pending snapshots, confirmed recovery and reload. No production account was changed. Do not equate this evidence with live Firebase verification.

The deferred Rise session ended without a submission signal. Previous terminal output repeated Apply diagnostics without showing control status. Supervised runs now report Next availability and visible invalid counts on change. Disabled Next under a profile review heading can become actionable. Visible final controls stop advancement. Recheck the live route only when the applicant returns. Keep the draft open pending live verification.

Runner diagnostics commit 72b3104 passed local quality gates. GitHub run 49078239979 stopped at the Playwright OS dependency installation with HTTP 403 from the Microsoft Ubuntu 26.04 feed. The quality job now uses Ubuntu 24.04 with package signature checks unchanged. Branch refreshed with main snapshot 3d31bf4.

### 2026-12-13 · PR #174 · Interrupted synchronization
On codex/runner-audit-fixes, a reload inside the save debounce window reproduced a false Synced status. The persisted profile was newer than the server but the incoming merge left local state unchanged. Profile and preference clocks now trigger recovery, transactions skip equivalent writes, and the runner's browser fixture is separate from the Settings fixture. The Settings test covers two independent Chromium contexts with a simulated Firebase boundary, a reload before save, a preference-only change, one aborted transaction, retry, and no duplicate write after acknowledgement. Production account and published restore verification remain pending. The owner deferred Rise. Do not start the interview or submit applications.

### 2026-12-13 · Audit review · codex/audit-closure
- #10 remains the recurring handoff contract. Updated read.txt, README, CV Studio and Settings to describe owner sign-in, Firestore data and separate R2 uploads. Inspected local Edge component renders at 390 and 1280 pixels.
- #116 closed after reviewing the linked fixes, the successful scheduled scan, scorer parity, dependency audit and main checks. The production dependency audit returned no known vulnerabilities. The Pages meta policy cannot enforce frame-ancestors. Do not treat it as an HTTP header.
- #44 remains open for production rules verification and the owner decision about public history. MIT licensing, Router 7, scorer parity, notifications and CSP are in place. Commit 0d5e5be adds independent CV and draft precedence cases and restricts Firestore access to the owner's own main path. The original rules failed a path isolation assertion in the emulator. Updated rules passed owner, other-account, anonymous and alternate-workspace read/write cases. Run the separate emulator check in read.txt when changing rules.
- Local quality gates passed. PR #174 merged as 566e1db with main CI 49080786629 and Pages 49080786733. Browser access to the deployed app, Firebase console and alternate application was unavailable. The CLI has no authenticated Firebase account. Compare the deployed rules with firestore.rules before any separate rules deployment. No live data or applications changed. The Rise interview remains deferred.


### 2026-12-13 · Production policy and sync follow-up · codex/sync-emulator-handoff
Supersedes earlier pending deployment notes. PR #176 merged as 4435300. Main quality gates 49081751775 and Pages 49081751768 passed. The owner authorized a separate Firestore rules release. The production file matched the checked-in rules byte for byte on readback. The app deployment and rules release are independent.

Three isolated browser contexts using the real Firestore SDK with a local demo identity and emulator converged after concurrent profile and theme edits, reload, a reverse update and an applied-state change to a synthetic fixture. No external application or production workspace write was used. Run the separate emulator check in read.txt. Live signed-in verification remains blocked by site permissions. Keep Rise deferred.

Project 4 tracks #10 as an ongoing handoff contract. For #44 the owner chose to stay public and plan a coordinated history cleanup. A private baseline and cutover plan were prepared. Do not rewrite history, change protections or change visibility without explicit separate approval.

### 2026-12-13 · Runner Review navigation
The browser regression reproduced a background pagination click instead of Review. Navigation now stays within a single visible dialog and treats a standalone Review button separately from submission. A four-page local CLI fixture exercises contact autofill, résumé, questions and the review stop. Live authenticated runner verification remains separate. No submission or interview is part of this test.

### 2026-12-13 · Same-URL application pages
An authenticated six-page Easy Apply test stalled after Work experience because Education used the same route, headings and input types. A single visible dialog's page counter now contributes to the transition check. The regression failed before the patch and passed afterward. A local harness using the runner's fill script and navigation functions reached Review on page six and stopped without submission. Site-specific fields were handled by the harness. No applicant data or session files are included.

### 2026-12-14 · Single-job desktop submission
The owner requested automatic sending after explicit job selection. Only a trusted Select & submit click in the dedicated runner desk grants it. No previously saved or prepared job is selected. Rise stays deferred. Test against intercepted browser fixtures only. The new test exercises actual Application Assistant and Pipeline components, durable reservation, receipt handling, duplicate blocking, reload and unknown outcomes. Supported hosts still require a matching form and reliable confirmation. No live application was sent for development.

### 2026-12-15 · Visual-verification register · docs/visual-verification.md
Pending real-app checks are no longer scattered across PR descriptions and board comments. The register lists every user-visible merge that still owes an owner check, with the exact steps: the two-browser auto-draft round trip (#205/#213), one low-stakes "Apply" application on the Lennar posting (#203/#217), and LinkedIn visible in dashboard/feed/Automations/Settings (#219/#220). The rule sits at the top of the file and is enforced by `skills/visual-verify/SKILL.md`: CI, tests and typecheck are prerequisites, never proof, and nothing moves to DONE without a date, a verifier, and what was actually seen. Work the top table before merging further visible changes.

### 2026-12-15 · The 20-PR merge day: apply flow, digest, auto-draft guards, visibility, runner

Twenty PRs merged to `main` today. Every merge commit below was verified present on `origin/main` (`git cat-file -e`, ancestor check) before this section was written. Grouped by theme:

**Apply flow**

- #203 (`19b6c50`) — CV chosen from the posting itself, ATS-safe tailored PDF, supervised final click: the runner fills and reviews, the owner clicks Submit, and the job moves to Applied only on the employer's confirmation. The merge plan and the two limits (master-CV-only tailoring, LinkedIn keeps its saved resume) are in `docs/pr-203-merge-plan.md`.
- #217 (`23178a3`) — two #203 follow-ups: the master-CV guard no longer treats any active CV as the master (a library without a master sends the real unchanged PDF instead of a mislabelled tailored one), and closing the runner right after the final click is now reported `uncertain` with a reserved attempt, so it cannot become a duplicate application.

**Notifications**

- #204 (`a628b8d`) — the digest sends once a day against a stable snapshot instead of re-announcing the current feed, and the workflow survives step failures.
- #216 (`a4a9629`) — the token-expiry label step gets its `GH_TOKEN`; it was failing without one.

**Auto-draft**

- #205 (`3f3a43b`) — a machine draft can no longer overwrite a cover letter the owner wrote; drafts are capped per UTC day.
- #213 (`f5e0d5e`) — a short owner letter is no longer drafted over: a letter now counts as empty only when blank, or under 20 characters and an exact stub greeting, so a deliberate short letter survives.
- #222 (`f984d2c`) — runtime cross-browser proof (`scripts/test-cross-browser-autodraft.mts`): two independent store instances over one shared workspace, five merge scenarios, plus a negative control that patches the ownership rule out and requires scenario D to fail. A broken merge path now fails CI instead of waiting for the owner's manual two-browser check.

**CI / docs**

- #206 (`41c8be6`) — CV-choice, ATS-audit and tailored-CV tests wired into the quality gate.
- #215 (`4eb9085`) — gitignore temp/bak patterns; keeps the PR #203 merge plan.
- #218 (`4f01516`) — `.gitignore` ignores `node_modules` as a name, not just a directory.
- #221 (`ed7a2a2`) — `docs/visual-verification.md`: the register of visual checks still owed (see Pending below).
- #227 (`28217d8`, merged 17:38 UTC, after the batch above) — a 5-minute scan heartbeat (`.github/workflows/scan-heartbeat.yml`): GitHub silently skips scheduled runs on this quiet repo (measured today: 5 scheduled runs in 66 hours, worst gap 21h36m), so the heartbeat dispatches the Job scan whenever the published feed is older than 55 minutes. `docs/notifications.md` gained a "Scan heartbeat" section.

**Visibility**

- #219 (`36c72bf`) — LinkedIn gets its own source row in the dashboard; the feed source filter stops offering the dead "Scheduled feed" option.
- #220 (`2839709`) — the LinkedIn alert importer is visible in Automations and Settings.
- #226 (`dc0babd`) — a job the app hides now says why.

**Runner**

- #223 (`94a6f5f`) — Apply-page copy matches the supervised final click.
- #224 (`7b0baf1`) — the launcher no longer needs pnpm: it runs `tsx` from `node_modules`, falls back to `npx --no-install`, and checks for Node, `node_modules` and Edge before starting.
- #225 (`f078e7d`) — the human-wait timeout message is derived from the actual wait, and the runner stops stalling on LinkedIn resume-name matching.

**Housekeeping**

- #198 (`954bee4`) and #199 (`685829e`) — dependabot production and development dependency bumps.
- #214 (`c0e8ba5`) — scheduled feed snapshot (the hourly scan also auto-merged #200 and #202 this morning).

**Pending — not merged, not done**

- Owner visual checks, all PENDING in `docs/visual-verification.md`, with the exact steps there:
  - the two-browser auto-draft round trip (#205/#213);
  - one low-stakes "Apply" run on the Lennar posting (#203/#217);
  - LinkedIn visible in dashboard, feed source filter, Automations and Settings (#219/#220) — until the parser is verified against real alert emails.
- In flight as of this handoff — none merged, and no open PR as of writing:
  - the Apply-page declutter PR;
  - the runner's one-click CDP attach;
  - the #211 ATS-auditor fix (issue #211 open: the audit is gated behind a selected job and is blind to folder-synced CVs).

**Operational facts for a successor**

- The digest runs hourly at :15 UTC (cron `15 * * * *`, `.github/workflows/job-scan.yml`) and sends at most once a day. The once-a-day gate is the committed `public/automation/last-digest.json`: restored into `data/` at run start, written by `notify.mjs`, re-committed by the publish step. A manual "Run workflow" always sends (`--force`). Since #227 a 5-minute heartbeat (`.github/workflows/scan-heartbeat.yml`) also dispatches the scan whenever the published feed is older than 55 minutes, because GitHub skips the hourly schedule on a quiet repo — see `docs/notifications.md` §4.
- The Gmail importer token is a 7-day Testing-mode refresh token, minted 2026-12-14 (`GMAIL_TOKEN_MINTED_ON=2026-12-14`), so it expires 2026-12-21. The hourly scan watches token age and, from 2 days before expiry, raises the `token-expiry` issue and warns through the digest channels; `invalid_grant` flips it to expired. Re-mint per `docs/linkedin-alerts.md`, then update the variable.
- The runner needs its own throwaway browser profile at `~/.cache/jobpilot-playwright` (the default `--profile-dir`, `runner/README.md`); never point it at the owner's everyday profile.
- The local machine has no pnpm. #224 made the runner launchers work without it; for local gates use the `node_modules/.bin` binaries or `npx`, or install pnpm first.

### 2026-12-20 · P0 Apply-to-final-review (branch `fix/p0-apply-final-review`)
- Fixed stale runner launch test (`scripts/test-runner-launch.mts`) to assert current `data-runner-availability="ready"` UI while preserving trusted-click/top-level click-security checks.
- Hardened launcher CDP attachment (`runner/launcher.mts`, `runner/jobpilot-apply-url.mts`, `runner/selected.mts`): bounded endpoint check, explicit attach failure instead of same-profile fallback, `chooseDeskContext` picks the JobPilot context, bounded persistent launch with configured channel, bounded desk bindings and challenge waits, explicit progress logs/timeouts.
- Added verified employer HTTPS link registry/discovery (`src/lib/verifiedEmployerLinks.ts`), page-based ATS detection (`detectATSFromPage`), explicit runner availability results/reasons (`src/lib/runnerLaunch.ts`, `src/components/SubmitSelection.tsx`), and focused tests wired into CI, including intercepted `scripts/test-apply-e2e.mts` fixture through two-step Lever fill, tailored CV PDF attach, ready receipt, owner trusted click, one POST, confirmed receipt + Applied.
Local quality-gates batch passed (45 commands: typecheck, runner typecheck, logic/persistence batches, build, smoke, runner browser/CLI, settings recovery, selected, runner launch, desk auth, e2e). Exact log: `/private/var/folders/5n/kd6sfw7914q1xmdxp7rvqm000000gn/T/opencode/p0-quality-gates.log`.
- Committed locally on branch `fix/p0-apply-final-review` (no push/merge/deploy from this worktree); ledger `../jobpilot/.bridge/P0-APPLY-LEDGER.md` and Project #4 item `DI_lAHOClSJPs4Bu5m9zgMK1rw` updated.
- Limitations: independent reviewer unavailable (free usage limit); live deployed Edge/live-employer visual acceptance remains PENDING in `docs/visual-verification.md`. No real submission or live profile change. Next: owner live acceptance or open PR from this branch after review.

### 2026-12-17 · Employer URL receipt recovery
The receipt handler now compares the pending attempt and current application target with the receipt URL. Jobicy stays the source when a separate employer link is used. Repeated ready messages skip redundant writes. A missing receipt still requires checking the specific attempt before recovery. Never infer submission from a pending attempt.

### 2026-12-17 · Live supervised Veriff check
Apply opened the branded page after recovery. Edge briefly lost the pending element during workspace loading. The runner now waits for the same attempt, validates the Greenhouse embed against the Veriff posting and isolates the résumé input when a cover letter is also offered. Live check verified contact fields, city text, LinkedIn and the tailored PDF in Resume/CV. Country and employer questions still require review. No submission.

### 2026-12-17 · Veriff employer questions
The supervised runner now selects matching country and city options, uses the matching dialing prefix, and fills current location and sponsorship from the draft. Salary requires a saved answer to the exact employer question. Live check reached the final button with the résumé attached and salary blank. No submission. The existing public We Work Remotely design RSS endpoint returned valid XML with 48 items.

### WWR supervised applications
The runner keeps the WWR listing as the attempt URL and uses the resolved Greenhouse posting for employer identity and duplicate protection. WWR always stops before Submit. Desktop runner updates require runner/wwr.mts, runner/selected.mts and src/lib/posting.ts. The intercepted test covers a verification pause, resumption, autofill, résumé and zero submissions.
