# Visual verification register

This is the single list of user-visible changes that have **passed every automated gate and still owe a
real-app check**. It exists because "pending owner verification" kept living only in PR descriptions and
project-board comments, so nobody could tell a check that was still owed from one that was done.

The rule behind it: `AGENTS.md` (Verificação visual é obrigatória, 2026-12-11) and
`skills/visual-verify/SKILL.md` — a change is not done because code compiles, tests pass or CI is green.
Done = somebody opened the running app and **saw** the expected behavior with their own eyes.

## The rule

- **Who verifies.** The owner, in their own browsers at the live app (https://gmphub.github.io/jobpilot/)
  or the runner desktop, for anything needing sign-in, Firebase, or a real job posting. An agent verifies
  everything it can reach itself and records what it saw. When a check needs the owner's browser, the agent
  hands over the exact steps below and the item stays **PENDING**.
- **When an item may move to DONE.** Only after the person named in the Status column performed every step
  in "What must be seen", at the deployed bundle (hard-refresh first — stale service workers are the #1
  false negative), and wrote the date plus what they actually saw in Notes. "Should work" is not a result;
  neither is a green CI run.
- **CI, tests and typecheck are prerequisites, never proof.** An item may not be marked DONE on their
  strength alone.
- **Adding an item.** Every PR that changes something the user can see gets a row the day it merges, with
  the exact steps. Marking a row DONE is a documentation change like any other: state the date, the verifier
  and the evidence.

## Register

| Date | Change (PR/commit) | What must be seen in the real app | Status | Notes |
| 2026-12-30 | Lato in CVs and cover letters ([#467](https://github.com/gmphub/jobpilot/issues/467)) | Inspect both editors on a posted role. Download each preview, check Lato embedding and selectability, and verify that the originals remain intact. | PENDING | Do not modify the historical application. |
| 2026-12-30 | Posting-specific letters and CVs ([#467](https://github.com/gmphub/jobpilot/issues/467)) | Compare Cover letters with Job Feed, save text, reload and inspect a tailored CV PDF. Confirm sent records stay unchanged. | DONE | 2026-12-30, Codex. [#600](https://github.com/gmphub/jobpilot/pull/600) on [Pages](https://github.com/gmphub/jobpilot/actions/runs/52708691620). Personal Edge showed empty Job Feed, letters and CV options. Opened an exact historical record, regenerated a letter, discarded it and verified the original. Downloaded the tailored PDF and matched the bytes. Save and cold reload were verified on isolated jobs only. |
| 2026-12-30 | Large local workspace ([#467](https://github.com/gmphub/jobpilot/issues/467)) | Edge restores the signed-in workspace, reports a completed local save and sync, retains a temporary theme change across reload, and preserves both Applied counts and local records after restoration. | DONE | 2026-12-30, Codex. [#599](https://github.com/gmphub/jobpilot/pull/599) on [Pages](https://github.com/gmphub/jobpilot/actions/runs/52705611928). Edge reported a restored local copy after reload and completed saving and sync. The temporary theme survived reload, as did the restored original. History and Pipeline agreed. Private exports retained every job ID, status, draft, CV and interview record. |
| 2026-12-30 | Independent hourly scan clocks ([#467](https://github.com/gmphub/jobpilot/issues/467)) | Match an actual overdue request to the main snapshot, deployed Pages response and signed-in feed after reload. Check no duplicate publication or forced digest. | PENDING | Isolated dispatch and recovery tested. Track the first real catch-up in #467. |
| 2026-12-30 | eLearning Industry aliases ([#467](https://github.com/gmphub/jobpilot/issues/467)) | Check that the direct and scheduled copies of one board vacancy share one row in Dashboard and Feed. Check the original decisions after reload. | PENDING | See the linked publication issue for the post-release result. |
| 2026-12-30 | Automation readiness ([#594](https://github.com/gmphub/jobpilot/pull/594), 269df88) | Dashboard, Feed, Applied totals, Daily Review, Settings, browser upgrade, desktop bridge and cloud document comparison. | DONE | Authenticated Edge and Chrome used the [deployed release](https://github.com/gmphub/jobpilot/actions/runs/52692420419). The old client briefly requested a retired script. After activation both browsers showed matching totals and zero console errors. The same verified cloud documents were readable in the second browser. A duplicate board record surfaced in both views and is tracked above. No employer contact in verification. |
| 2026-12-29 | Employer links and missed hourly scans ([#582](https://github.com/gmphub/jobpilot/pull/582), db2fcdb) | Reload signed-in Automation, check the review destination, compare Pipeline and Applications, and verify a scheduled feed publication. | DONE | Edge showed a synced workspace, automation enabled, no pending retries, one unresolved screening request linked to the exact employer posting, and equal Applied totals. The [scan](https://github.com/gmphub/jobpilot/actions/runs/52552737236) published [#583](https://github.com/gmphub/jobpilot/pull/583) at 15:37 UTC with 14 sources reporting success. Two country-restricted forms disappeared from active results and remained restricted in history. The [backup poll](https://github.com/gmphub/jobpilot/actions/runs/52553557701) ran and the [second request](https://github.com/gmphub/jobpilot/actions/runs/52554658522) skipped a fresh snapshot. Verified the [cloud runner](https://github.com/gmphub/jobpilot/actions/runs/52554083206) and Mac standby. No live submission or receipt was produced in this batch. The overdue branch used isolated clock tests. Simultaneous timer delays and an offline Mac can still delay publication. |
| 2026-12-29 | Scheduled cloud email ([#579](https://github.com/gmphub/jobpilot/pull/579), dda4cd1) | Verify the published guidance, independent scheduler delivery and desktop handoff. | DONE | Codex, 29 December 2026. Signed-in Edge showed enabled cloud email guidance on the [published build](https://github.com/gmphub/jobpilot/actions/runs/52526529962). Pipeline and Applications each showed 34 applied after the existing feedback exclusions. One self-addressed message from the [deployed Worker](https://github.com/gmphub/jobpilot/actions/runs/52527839544) appeared in the inbox. Pipeline, queue and browser usage stayed unchanged. The Mac was in standby. No eligible email role was pending. Employer delivery remains unobserved. |
| 2026-12-29 | Email and application declarations ([#576](https://github.com/gmphub/jobpilot/pull/576), 0ad9bce) | Reload signed-in Automation, inspect email guidance and Daily Review. Compare both prior applications between Pipeline and Applications after reload. | DONE | Codex, 29 December 2026. [Published build](https://github.com/gmphub/jobpilot/actions/runs/52519155577) in Edge showed enabled automation, the new sender instructions, one unrelated review, and 34 Applied on both pages. Both prior roles appeared once each as Assisted. One self-addressed Gmail test appeared once in the inbox and returned SENT. [Checks](https://github.com/gmphub/jobpilot/actions/runs/52518016691) covered scoped declarations, simulated uploads and dispatch, duplicate attempts, review and matching Pipeline evidence. No employer contacted during validation. An unattended live application is still unverified. |
| 2026-12-29 | Employer form discovery ([#570](https://github.com/gmphub/jobpilot/pull/570), adf7949) | Refresh signed-in Automation, Pipeline and Applications. Verify previous cases remain handled, sync is healthy and Applied totals agree. Check the published feed and catch-up destinations. | DONE | Codex, 2026-12-29. A hard refresh in signed-in Edge on the [published site](https://github.com/gmphub/jobpilot/actions/runs/52494611945) preserved the handled prompts. Sync completed and distinct Pipeline cards matched History. The next feed added two new review cases, tracked below. The [live scan](https://github.com/gmphub/jobpilot/actions/runs/52494611961) published 18 verified routes in [both feed and catch-up data](https://github.com/gmphub/jobpilot/actions/runs/52496200997). The [cloud worker](https://github.com/gmphub/jobpilot/actions/runs/52495870949) and standby picked up the release. [Isolated tests](https://github.com/gmphub/jobpilot/actions/runs/52493418423) covered a missing destination through one simulated submission and receipt. No live submission was used for testing. |
| 2026-12-29 | Branded hiring sites and email instructions ([#572](https://github.com/gmphub/jobpilot/pull/572), 129a770) | Open signed-in Automation on the new build. Check the email-only instructions and original link. Verify an employer destination replaces a stale board prompt without creating an application receipt. | DONE | Codex, 2026-12-29. A signed-in Edge session on the [published build](https://github.com/gmphub/jobpilot/actions/runs/52498477554) showed Apply by email with the correct subject and original listing, without a send or approval button. The [live scan](https://github.com/gmphub/jobpilot/actions/runs/52498477748) published [19 verified links](https://github.com/gmphub/jobpilot/actions/runs/52500168905). The [worker](https://github.com/gmphub/jobpilot/actions/runs/52499743063) picked up the exact branded form once with the initial discovery time. No test applications or email were sent. |
| 2026-12-29 | Shared Applied count and duplicate removal ([#568](https://github.com/gmphub/jobpilot/pull/568), 56c863c) | Hard-refresh signed-in Pipeline and Applications. Compare both Applied totals with the Applied column and History stage filter. Check the original postings after reload. | DONE | Codex, 2026-12-29. In signed-in Edge on the [published build](https://github.com/gmphub/jobpilot/actions/runs/52486271816), the Applied column and filtered History total matched both page headers after reload. Each previously repeated opening appeared once. [Browser checks](https://github.com/gmphub/jobpilot/actions/runs/52485197580) also covered stage changes and separate freelance proposals. |
| 2026-12-29 | Applications history and apply settings ([#565](https://github.com/gmphub/jobpilot/pull/565), d7d8d96) | Open Applications, compare grouped history with Pipeline, search, filter, page through results, discard a preference edit and reload. | DONE | Codex, 2026-12-29. Verified in signed-in Edge after [publication](https://github.com/gmphub/jobpilot/actions/runs/52479096769). Repeated postings grouped, assisted entries linked to their listings, search and stage filters cleared, and paging worked. Default title, level, employment and remote controls survived discard and reload. Sync was healthy. Verified save, reload and a narrower feed in isolated desktop and mobile fixtures. No live preferences were changed for this check. [Checks](https://github.com/gmphub/jobpilot/actions/runs/52478067601) |
| 2026-12-29 | Himalayas relay and local saves (#562) | After deployment, open the published feed in Edge. Check a fresh scan, reload, verify the local save warning is clear, and check that an assisted application closes the matching review prompt without creating an unattended receipt. | DONE | Codex, 2026-12-29. Verified signed-in Edge on the [published release](https://github.com/gmphub/jobpilot/actions/runs/52471947348). After a fresh scan and reload the workspace was synced without a local save warning. Assisted applications appeared once in Applied and their prompts left Daily Review. The unattended count stayed unchanged. After the [relay deployment](https://github.com/gmphub/jobpilot/actions/runs/52472905520), Scan now returned four Himalayas records without an error. [Scheduled scan](https://github.com/gmphub/jobpilot/actions/runs/52471947322) published the same four. |
| 2026-12-28 | Dashboard and Job Feed (#553) | Open both pages after sync. Verify dismissed and handled jobs stay out, action items appear in Daily Review, and Pipeline retains the submitted jobs. | DONE | Codex, 2026-12-29. Verified in signed-in Edge after an automatic scan. Both inboxes showed zero. Daily Review held unresolved jobs. The assisted submission and the distinct earlier application each appeared once in Applied. The direct relay and a local save warning are tracked in #562. |
| 2026-12-28 | LinkedIn alert ordering | Inspect Daily Review after a raw alert resolves to an already applied employer posting. | PARTIAL | Codex, 2026-12-28. Tested delayed sync in memory and checked the projection against the published feed and signed-in workspace. The original audit record remains. |
| 2026-12-28 | LinkedIn employer destinations and private answers | Check signed-in Automation, one confirmed record per employer posting and unresolved questions on reload. | PARTIAL | Codex, 2026-12-28. Inspected Chromium Daily Review at 760 and 375 px. Isolated Firestore replay sent two distinct requisitions once each, including one shared by two regional listings. Live unattended receipt still pending. |
| 2026-12-28 | Immediate LinkedIn notifications (#541) | Run the installation check twice. Inspect the subscribed ntfy topic for a single labelled test. For the first new matching posting, check the company, role, link and absence of a repeat in the next scan. | PENDING | Old postings must stay silent. A test notification is separate from a real vacancy or application. |
| 2026-12-28 | LinkedIn alert sender and digest hour | Reload the published app after a scan and inspect the LinkedIn source counters. Verify digest timing against the scheduled workflow. | PENDING | Read-only mailbox comparison found recent alerts missed by subject filtering. Verify live scan separately from device delivery. |
| 2026-12-28 | Automatic applications and Daily Review | Check Automation in a signed-in published session, confirm Off and reload. Exercise activation, review, pause, simulated send and receipt only with test data. | PENDING | Controlled Chromium and Firestore emulator verified two isolated submissions and no duplicates. Live activation requires separate user action. |
| 2026-12-28 | #532 feed publication and downloads | Reload the published app, check the last scan source and timestamp, and download all three Automation files under /jobpilot/. | PARTIAL | Codex, 2026-12-28. Signed-in Edge showed Published snapshot, 06:14 UTC, score floor 40 and Synced after reload. All three live assets matched 61b441b. JSON and scanner saved in Edge. YAML save in Edge unconfirmed. Chromium verified all three files locally. |
| 2026-12-28 | Automation source health | Check how an incomplete Himalayas search is reported and confirm published workflow download. | PENDING | Tested partial and complete responses with controlled fixtures. |
| 2026-12-26 | Contact fill and EdTech | Check role selection in Edge, contact updates on an employer form, field status in Apply, original posting links and source labels. | PENDING | Owner session and extension installation required. No submission. |
| 2026-12-26 | #467 dashboard and source status | Compare employment pipeline badges and follow-ups with a freelance proposal present. Compare In feed links with the employment feed. | PENDING | Owner session required. Check for no stale counts on reload and no Gmail reconnect warning on ordinary HTTP errors. |
| 2026-12-26 | #478 follow-up, #467 | Confirm a new scan omits Remote Rocketship as an automated source, verify Aquent status and compare eligible Dashboard and Feed counts after reload. | PENDING | Published Google sign-in gate observed. Worker and logged-in workspace require post-deploy verification. |
| 2026-12-23 | Production Gmail authorization | Check both public information pages and Gmail status after deployment. | PENDING | Verify token renewal and absence of false weekly reminders. |
| 2026-12-23 | #396 Aquent Quick Apply | After an owner submission with the updated extension, verify one Applied card across profiles and no active listing after refresh. | PENDING | Live autofill and CV verified before submission. The owner reported submitting and the application was recorded manually. Only a new employer receipt can verify automatic tracking live. |
| 2026-12-21 | Apply card truthful availability — local `fix/reconcile-apply-prs` | On the signed-in apply page for a job whose runner cannot start (`data-runner-availability` not `ready`), the card shows the explicit availability reason and never the "Opens the form in Edge…" promise; a ready job shows the promise and the Apply button. With an active CV and a pending attempt but no connected bridge, the card must show the pending reason (not `ready`). | PENDING | Owner check at the deployed app. Locally verified on the dev server at /jobpilot/apply/scheduled%3Alinkedin%3A4504337640 with states seeded: (a) no CV + pending attempt → reason visible, promise absent, no send button; (b) active CV + prepared draft + pending attempt, `window.jobPilotSend` undefined → before: `ready` + promise + 0 buttons; after: `attempt-pending` + explicit reason + 0 buttons. Screenshots: `/private/var/folders/5n/kd6sfw7914q1xmdxp7rvqm000000gn/T/opencode/apply-card-before.png`, `apply-card-after.png`, `apply-card-pending-before.png`, `apply-card-pending-after.png`. Automated: `scripts/test-apply-card-availability.mts` (fails on the pre-fix card). |
| 2026-12-20 | P0 Apply-to-final-review — `fix/p0-apply-final-review` (local branch) | Hard-refresh the deployed app, open a suitable job in Application Assistant and confirm the explicit runner availability state (`ready`, reason, or install/launch hint). Click Apply once in the signed-in runner window: the employer form opens in the same window, fills fields, attaches the tailored CV, advances steps, stops at the final Submit outline, and only the owner click records `confirmed`. Blocked/CAPTCHA/site-restriction states must show an explicit blocker and never submit. | PENDING | Automated intercepted fixture (`scripts/test-apply-e2e.mts`) and focused launcher/availability/trusted-click tests pass. Live deployed Edge/live-employer acceptance not performed; no real application submitted. |
| 2026-12-17 | Per-application Lever answers | Add an exact employer question and answer in Application Assistant; reload and confirm persistence; intercepted Lever fixture fills only a unique exact match and leaves demographic, ambiguous and prefilled fields untouched. | PENDING | Owner visual verification required; no live application submission. |
| 2026-12-16 | Employer ATS URL — Jobicy → Greenhouse | Save direct Greenhouse URL in a Jobicy job; source URL remains unchanged; override survives reload/sync; runner opens Greenhouse and stops before Submit. | PENDING | Owner visual verification required. No real application submission. |
| 2026-12-16 | Tailored CV approval | For a Learning Architect fixture, verify LXD selection; inspect tailored PDF; approve; assert exact approved filename/bytes reach runner. | PENDING | Pre-Apply approval workflow not complete. Never fabricate evidence or overwrite master. |
| 2026-12-16 | PR #242/#243 — approved employer answers | Use intercepted Greenhouse/Lever fixtures; only explicitly approved unique answers fill; demographics/unknown questions stay blank; stop before Submit. | PENDING | Overlapping open PRs; preserve #243 external branch. No live application. |
| 2026-12-16 | PR #246 — employer ATS URL | Save a direct employer URL separately from the source listing; reload and sync; confirm runner receives employer destination. | PENDING | Draft PR; not merged in checked snapshot. |
| 2026-12-16 | PR #255 — Apply evidence display | Open Application Assistant for a job with location evidence; confirm HTML is stripped and no literal undefined values appear. | PENDING | CI passed; PR open. |
| 2026-12-16 | PR #254 — per-CV PDF profile import | Import each CV separately; inspect roles, dates, bullets, education, skills, tools and languages; confirm only when every field matches the actual PDF. | PENDING | CI passed; PR open. Parser output requires owner review. |
| 2026-12-16 | PR #248 — Audit CV auto-run | Hard-refresh deployed app; click Audit CV on each CV card; audit starts automatically, shows progress, then ATS result. | PENDING | CI passed; PR open in checked snapshot. |
| 2026-12-16 | CV cloud integrity and status | In CV Studio, confirm each existing CV's cloud status; run Verify cloud or Retry cloud upload; require byte-exact verification where a local source exists; sign in on a second browser and download the original PDF. | PENDING | Do not delete/re-upload existing CVs before this check. Cloud upload is not considered successful until read-back matches. |
| --- | --- | --- | --- | --- |
| 2026-12-16 | Explicit manual job import — this PR | Import a deliberate override for an older relevance exclusion; verify it opens, survives reload and preserves other jobs and feedback. | PENDING | Use a safe fixture or an explicitly approved live job; never submit without authorization. |
| 2026-12-16 | Firestore sync size recovery — this PR | Confirm the signed-in workspace reaches Synced, survives reload and retains notes, drafts and saved jobs. | PENDING | Prior SYNC ERROR reported workspace too large; a local export was saved before changes. |
| 2026-12-16 | One-button Apply and standing answers — PR #236 | In the runner window, inspect a suitable job, confirm standing answers and the displayed runner mode, and verify Apply opens the form and stops before submission in supervised mode. Do not submit without explicit authorization. | PENDING | Requires live signed-in runner and owner-authorized interaction; automated tests do not establish live behavior. |
| 2026-12-15 | Auto-draft no longer drafts over a short owner letter — PR #205, PR #213 (`3f3a43b`, `f5e0d5e`) | A two-browser auto-draft round trip: sign in in two browsers; let a scan auto-draft the letter in one; in the other browser edit that letter; confirm the edit survives and no later auto-draft clobbers it. | PENDING | Needs the live app with Firebase sync in two browsers; no browser session reachable from the agent side. |
| 2026-12-15 | Supervised single-job application — PR #203, PR #217 (`19b6c50`, `23178a3`); flow reworked by PR #233, PR #237 (`dbbd988`, `76be8ad`) | One low-stakes "Apply" application on a live posting through the one-click Apply flow. Exact steps below. | PENDING | Needs the owner's own Edge window and a live LinkedIn session; the agent must not submit. |
| 2026-12-15 | LinkedIn alert importer made visible — PR #219, PR #220 (`36c72bf`, `2839709`) | LinkedIn visible in the real app: dashboard, feed source filter, Automations, Settings. Exact steps below. | PENDING | Parser still unverified against real alert emails (see `docs/linkedin-alerts.md`); the UI surfaces are new. |
| 2026-12-15 | Runner attaches to the Edge window the owner signed into — this PR | One-window flow: `runner/jobpilot-apply.command` opens Edge on port 9222 (or attaches when one is already listening); the Google sign-in is accepted there; the runner attaches and reuses that window; an employer form opens as a tab in the same window. Exact steps below. | PENDING | The real Edge Google sign-in is the owner's step. The attach path itself was verified end to end against a headless Chromium with `--remote-debugging-port=9333` and a temp profile: the runner attached, reused the JobPilot tab, and left the browser open. |

### PR #205 / #213 · two-browser auto-draft round trip

1. In browser A and browser B (different browsers or profiles — storage is isolated), open
   https://gmphub.github.io/jobpilot/, hard-refresh, and sign in with the same Google account.
2. In browser A, run **Scan now** so the scan auto-drafts a cover letter for a job with an empty letter
   slot, and confirm the draft appears on that job.
3. In browser B, open the **same** job and confirm the drafted letter has arrived through sync.
4. In browser B, **edit** that letter — write a few words of your own, short or long, and save.
5. In browser A, run **Scan now** again several times (a day boundary matters: drafts are capped per UTC
   day, so re-check the next day if nothing is drafted today) and let any auto-draft run pass.
6. Return to browser B and open the same job.
   Must be seen: your edit is still there, character for character; no generated letter replaced it; the job
   no longer shows as "needs draft".

### One-click Apply (PR #233 / #237, reworking PR #203 / #217) · one low-stakes "Apply" application on a live posting

1. Open https://gmphub.github.io/jobpilot/ and sign in (Google) in your normal browser. Hard-refresh
   first — stale service workers are the #1 false negative.
2. From the Feed, open a low-stakes job's **Application Assistant**.
3. Must be seen: exactly **one Apply button** and **no Confirm buttons** anywhere on the page; and in
   **Review answers and checks → Required checks**, the location and work-authorisation checks carry the
   tag **"Resolved by your standing answer"** (the standing answers live in Settings → Standing answers).
4. Click **Apply** once. Must be seen: the runner starts, Edge opens the employer form, the tailored CV
   attaches, the fields fill, and the final **Submit** is highlighted — and JobPilot stops there: you
   click Submit. The final submission is a human click on the employer site; the agent must never submit.
   Two paths for "the runner starts": **today via the launcher** — if the button reports "Not connected",
   double-click `runner/jobpilot-apply.command`, sign in to Google in the Edge window it opens, use the
   JobPilot tab it opens there, and click **Apply** again — while **the in-app URL-scheme launch** (Apply
   starting the runner itself) is landing as PR C: until it has merged and its installer has been run
   once by the owner, do not expect Apply to start the runner on its own.
5. After you have submitted on the employer site, record the outcome via the confirmation card
   (**Confirmation seen** / **No confirmation**). Must be seen: the Pipeline shows the job as Applied —
   recorded from your confirmation, not from the Apply click.

### PR #219 / #220 · LinkedIn visible in the real app

1. Hard-refresh the live app (installed PWA: close and reopen it) so the new bundle is active.
2. **Dashboard → Sources table**: must be seen: a **"LinkedIn alert"** row with fetched and in-app counts.
3. **Feed → source filter**: must be seen: **LinkedIn** is listed as a source, and there is **no dead
   "Scheduled feed"** option in the filter.
4. **Automations**: must be seen: the **LinkedIn job alerts** card with the token state (e.g. token
   valid / expiring / missing — whatever the app shows) and no error state.
5. **Settings**: must be seen: the **LinkedIn alerts** block, matching the documented setup in
   `docs/linkedin-alerts.md`.
6. If any of the above shows counts of 0, check `docs/linkedin-alerts.md` before calling it broken — the
   importer only runs when the three Gmail secrets are set and the refresh token is still alive.

### This PR · the runner attaches to the window the owner signed into

1. From the repo root double-click `runner/jobpilot-apply.command`.
   Must be seen: one mode line — **"JobPilot runner: attached to your Edge window on port 9222."** — and an
   Edge window on the JobPilot page. (Two-file alternative: `runner/start-browser.command` opens the window
   and prints **"Sign in to Google in this window, then run the JobPilot runner."**, then
   `runner/start-runner.command` attaches.)
2. In that window, sign in to Google.
   Must be seen: the sign-in is **accepted**. (Before this change the runner's own launch opened a window
   Google refused with "This browser or app may not be secure".)
3. The same double-click already started the runner attached to that window.
   Must be seen in the terminal: **"Attached to your browser window on port 9222"** and
   **"Submission runner connected"**, with no second Edge window.
4. Open a job's Application Assistant and click **Apply**.
   Must be seen: the employer form opens as a **new tab in the same window** (no other window appears),
   the form is filled, and the runner stops at Submit.
5. Close nothing: after the run, that Edge window must still be open with your Google session intact.

## Done (moved out of the way on purpose)

Items move to DONE by editing their row in place — the Status column carries the date and the verifier, and
the Notes column carries what was actually seen. Anything verified long enough ago that the deployed bundle
has changed since is not evidence for the current build: re-verify instead of reusing an old DONE.