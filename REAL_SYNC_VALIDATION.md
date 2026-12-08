# JobPilot real sync validation

- Live app: https://gmphub.github.io/jobpilot/
- Firebase project: https://console.firebase.google.com/project/jobpilot-14bc5
- Firestore rules page verified deployed rules for users/{uid}/workspace/{workspaceId}: https://console.firebase.google.com/project/jobpilot-14bc5/firestore/databases/-default-/security/rules
- Authenticated account observed in My Browser: <the owner’s Google account>
- Authenticated UID observed in Firebase Console: xjND75zaEMUIOCMZKmkhV3TrnJL2
- Workspace path observed: users/xjND75zaEMUIOCMZKmkhV3TrnJL2/workspace/main
- PR #24 sync transaction fixes: https://github.com/gmphub/jobpilot/pull/24, merged 244c506
- PR #25 docs: https://github.com/gmphub/jobpilot/pull/25, merged 1833fdf
- PR #26 Firestore ignoreUndefinedProperties: https://github.com/gmphub/jobpilot/pull/26, merged 09610f9; deploy workflow https://github.com/gmphub/jobpilot/actions/runs/48034400548
- PR #27 ignore pending Firestore snapshots: https://github.com/gmphub/jobpilot/pull/27, merged f4a1241; deploy workflow https://github.com/gmphub/jobpilot/actions/runs/48035589286
- PR #28 canonical workspace comparison: https://github.com/gmphub/jobpilot/pull/28, merged c54dc49; quality https://github.com/gmphub/jobpilot/actions/runs/48036360792; deploy https://github.com/gmphub/jobpilot/actions/runs/48036360658
- Authenticated result after c54dc49: status visibly changed from Saving to SYNCED.
- Reproduction of Dashboard Not relevant: confirmation dialog appeared, but card remained because Dashboard JobRow only dispatched mark-not-relevant event; listener existed only in Feed. Fix merged in PR #29: https://github.com/gmphub/jobpilot/pull/29, squash commit `cf6cf47`.

## Final deployed validation — 2026-12-08

PR #29 was squash-merged as commit `cf6cf47` (`fix(ui): wire dashboard not relevant action`). Both workflows for that commit completed successfully: Quality gates run `48037996752` and Deploy to GitHub Pages run `48037996841`.

In My Browser, already authenticated as `<the owner’s Google account>`, the published app initially showed 12 roles and `SYNCED`. On Dashboard, clicking the first job's `Not relevant` opened the expected confirmation. After confirming, the job disappeared, the feed count changed from 12 to 11, the sync indicator briefly showed `SAVING`, then returned to `SYNCED`. Reloading `https://gmphub.github.io/jobpilot/` preserved 11 roles and the same job remained absent, with `SYNCED` visible. This validates the real deployed Dashboard action and persistence through the authenticated Firebase workspace.


## Follow-up incident — 2026-12-08

The authenticated Dashboard reproduced the reported state: Senior Learning Solutions Partner at Skillsoft was still `new` while the user had already completed the external application. The assistant recorded that confirmed application through the existing approval-gated `Mark applied` action; the navigation count changed from 1 to 2 and the page showed `Applied`, with Firebase status temporarily `Saving…`.

The follow-up code fix adds `settingsUpdatedAt` to Settings and makes both local and Firebase merges prefer the newest preference mutation, preventing an older browser from reverting dark mode to light. The ATS tracker now listens to native form `submit` events in addition to button clicks and falls back to same-tab tracking if a browser blocks the tracking popup. Transient Firestore transaction contention is retried while the UI remains in `Saving`/`Connecting` instead of immediately exposing a misleading `Sync error`; actionable failures still surface as errors.


## Final follow-up deployment validation — 2026-12-08

PR #30 was merged as commit `143f0e0`: https://github.com/gmphub/jobpilot/pull/30. Quality gates run `48040527653` and Pages deploy run `48040527756` both completed successfully.

On the authenticated published app, the theme toggle changed the UI to dark mode and a full reload preserved dark mode. The sync indicator was `SYNCED` after the change and after reload. The Dashboard showed 4 open roles and 2 pipeline roles; the Pipeline page showed Senior Learning Solutions Partner under `APPLIED` with a 22/12/2026 follow-up. The live browser test therefore confirms the manual application correction, Firebase persistence, and deployed theme persistence.


## Source ingestion validation — 2026-12-08

The source audit confirmed two independent causes for the reported Jobicy-only result:

- GitHub Pages is a static host. The deployed `https://gmphub.github.io/jobpilot/api/health` and `/api/relay/*` paths return 404, so relay-dependent sources cannot work from the published PWA without a separate relay deployment.
- The application and scheduled scanner had narrower title gates than the documented target-title families. Roles such as `Senior Learning Solutions Partner`, `Europe Learning Partner`, `AI Enablement and Learning Specialist`, `Customer Education Program Manager`, `Training Specialist` and `Educational Consultant` could be discarded before scoring.

PR #34 (`https://github.com/gmphub/jobpilot/pull/34`) merged as commit `b9f6050` and adds a server-generated static feed at `/jobpilot/automation/jobs.json`, consumed by the published PWA as an additional source. It also aligns the app and scanner relevance gates and adds regressions. Quality gates passed in `48061683580`; Pages deploy passed in `48061862860`.

Live validation after deploy downloaded `https://gmphub.github.io/jobpilot/automation/jobs.json` successfully with HTTP 200. The feed contained 9 deduplicated roles: 7 from Jobicy and 2 from Remote OK, including the previously rejected Learning Solutions Partner, AI Enablement and Learning Specialist, Europe Learning Partner and Training Specialist families. This fixes the transport path for the scheduled feed and the title-gate loss; relay-only sources still require a separately deployed relay or a future server-side feed extension.
