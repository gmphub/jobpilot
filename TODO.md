# GMP JobPilot — TODO

## 1. Local-first foundation and onboarding
- [x] App installs as a PWA on macOS and Android: web manifest, icons, offline service worker, responsive layout, light/dark theme.
- [x] First run opens guided onboarding that imports the user's CV (PDF text extraction or paste), extracts skills and target titles, sets remote/timezone preferences, and seeds the first search after owner sign-in.
- [x] Browser storage supports JSON export and restore. Google owner sign-in enables the workspace. Firestore sync omits original CV bytes. Direct uploads use a separate authenticated CV Worker.

## 2. Job feed aggregation and filters
- [x] Feed aggregates jobs from public APIs (Remotive, Jobicy, Arbeitnow) through one normalised model, with per-source status and graceful failure.
- [x] Filters cover keyword, source, remote scope, seniority, posting date and minimum score, tuned to Learning Experience Design and Instructional Design roles.
- [x] Every listing shows title, company, location/remote scope, salary if stated, source, posting date and a link to the original posting.

## 3. Transparent match scoring
- [x] Each job receives a 0–100 score built from CV keyword overlap, title match, remote-worldwide eligibility, Italy/Europe timezone fit, salary signal and recency.
- [x] Score breakdown lists each component's weight, contribution and a short explanation of why the job ranks where it does.
- [x] Roles that are not fully remote worldwide (country-locked, region-locked, hybrid, onsite) are flagged clearly and scored down.

## 4. Application pipeline
- [x] Kanban board with Saved, Tailoring, Applied, Interview, Offer and Rejected columns; drag-and-drop changes status.
- [x] Each application stores notes, contacts, follow-up date and a dated timeline of events.
- [x] Pipeline totals and next follow-ups are visible on the dashboard.

## 5. Job detail workspace
- [x] Detail page keeps the original description, parsed requirements, match breakdown, company research notes and attached documents in one place.
- [x] Actions: save/dismiss, move stage, open original posting, start tailoring, generate cover letter, prepare interview.

## 6. CV tailoring studio
- [x] Generates a role-specific professional summary and a re-ordered, re-emphasised bullet set from the master CV without inventing experience.
- [x] Shows a before/after comparison and the matched/missing keywords driving the changes.
- [x] Tailored CV can be edited, copied and printed/exported to PDF.

## 7. Cover letter generator
- [x] Drafts a 250–400 word letter from the CV and job description with selectable tone (direct, warm, formal).
- [x] Highlights gaps to address and suggests how to address them; output is editable and exportable.
- [x] No fabricated facts: only experience present in the master CV is used.

## 8. Interview preparation workspace
- [x] Role-specific question bank covering LXD/ID competencies, behavioural and remote-work questions.
- [x] STAR story prompts drawn from the user's own experience, with an editable story builder.
- [x] Questions to ask the employer and a printable interview script.

## 9. Automation hub and real-time monitoring
- [x] Manual "scan now" refreshes all enabled sources and reports new roles.
- [x] Optional scheduled monitoring through downloadable n8n workflow and GitHub Actions files, with digest preferences explained.
- [x] Copy-ready setup instructions; the app explains that unattended monitoring needs one of these runners because it is local-first.

## 10. Companion deliverables
- [x] Research and roadmap report covering the 2025–2026 job-search automation landscape, remote LXD/ID market, job boards, compliance and a 90-day plan, grounded in video and web sources.
- [x] Cover letter sample and job-interview script tailored to the user's CV.
- [x] Manus skills installed for job search, CV tailoring and monitoring.
- [x] Repository is maintained at `https://github.com/gmphub/jobpilot` with pull requests, CI quality gates and GitHub Pages deployment.

## Status

Items 1–10 are implemented and verified with the typecheck, logic, relevance-feedback, sync-merge and build gates. Firebase propagation still needs an authenticated three-browser smoke test after deployment; scheduled scans intentionally remain artifact-only and do not write to Firebase.

## 11. 2026-12-09 status (external audit pass + relay deployment)

- [x] Gist backup **deleted** (verified 404); Firebase is the only sync path.
- [x] PII removed from tracked source/docs; portfolio links kept deliberately (owner's public brand).
- [x] Branch protection on `main`: PR + quality gate required, admins included, no force-push.
- [x] Dependabot + CODEOWNERS added; PR #38 merged.
- [x] Source feeds fixed: We Work Remotely (customer-support + design), Remote Leaf (sitemap scraper), Remotive (fixed-but-limited), dead sources disabled with a migration forcing them off, customer-support relevance family added (EN/IT/PT). See `docs/source-audit-2026-12-08.md`.
- [x] Firestore document-too-large sync failure fixed (lean payload, merge-tolerant); verified live (PR #51).
- [x] Cloudflare relay deployed (`jobpilot-relay.cyclicgmp.workers.dev`); proxyUrl configurable in Settings → Source directory; relayed sources verified live (Remote.co, HigherEdJobs, eLearning Industry, TES, Remote Leaf).
- [x] Keep the scheduled feed for Himalayas as agreed in #59. No additional hosting.
- [x] Reconcile README, plan and handoff privacy wording with owner authentication and CV storage.
- [x] Exercise sync with simulated snapshots and three browser contexts on the local Firestore emulator.
- [x] Audit triage in #116 and #44 completed. Production Firestore rules matched the checked-in file on 13 December 2026.
- [x] Owner decision for #44: stay public and plan coordinated history cleanup. Execution requires separate approval.
- [x] Project 4 write access confirmed. PR #176 and #116 are Done.
- [ ] Verify the signed-in production app after browser access is granted. Do not use real applications for test writes.
- [ ] P0 Apply-to-final-review live acceptance: deployed Edge/live-employer check of availability states, same-window form fill, tailored CV attach, multi-step stop at Submit, and owner-click confirmation. Automated intercepted fixtures pass; see `docs/visual-verification.md` (PENDING).
- [ ] Follow the approved cutover process for #44 only after the owner authorizes a maintenance window and exact ref changes.


## 14. CV cloud integrity

- [x] Require a successful R2 upload followed by byte-exact read-back before marking a new CV cloud-verified.
- [x] Persist explicit cloud status, verification timestamp and SHA-256 metadata.
- [x] Show local-only/cloud-error/legacy-cloud states and provide per-CV retry/verify actions.
- [x] Add byte-integrity regression tests to CI.
- [ ] Owner verifies all existing CVs in CV Studio and confirms second-browser download.

## 15. Current implementation and remaining work — 2026-12-16

- [x] #245 merged: one-click Apply URL-scheme launch; owner-side macOS installer/live verification still pending.
- [x] #244 merged: standing-answer regression coverage.
- [x] #247 merged: new CV uploads require authenticated R2 read-back and byte-exact verification.
- [ ] #248: Audit CV auto-runs on opening; CI passed, merge/deploy and live visual confirmation pending.
- [ ] #254: parse each CV's own PDF (one- and two-column) into its own structured profile; CI passed, PR open, owner review required.
- [ ] #255: clean HTML from Apply location evidence and remove literal undefined display; CI passed, PR open.
- [ ] #246: preserve employer ATS destination separately from source listing and pass it to runner; draft/open, needs synchronization and validation.
- [ ] #242/#243: reconcile approved Lever answers and runner form answers together. Preserve #243 external-agent branch; remove hardcoded demographic defaults; leave voluntary/unknown questions blank.
- [ ] Build pre-Apply tailored-CV review: correct CV, truthful job comparison, separate ATS PDF, audit exact file, show differences/gaps, owner approval, exact approved bytes to runner.
- [ ] Verify all three existing production R2 CV objects and second-browser downloads. Do not bulk re-upload or delete.
- [ ] Owner verifies Audit CV, per-CV PDF import, Runner URL scheme and supervised stop-before-Submit flow.

## Employer ATS destination integration
- [x] Preserve source listing URL separately from owner-supplied employer ATS URL.
- [x] Validate supported HTTPS LinkedIn/Lever/Greenhouse/Ashby destinations.
- [x] Use employer URL for ATS detection, tailored PDF selection and runner navigation.
- [x] Preserve owner URL through source refresh and cross-browser sync.
- [ ] Owner verifies Jobicy → Greenhouse in production; runner stops before final Submit.
