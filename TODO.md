# GMP JobPilot — TODO

## 1. Local-first foundation and onboarding
- [x] App installs as a PWA on macOS and Android: web manifest, icons, offline service worker, responsive layout, light/dark theme.
- [x] First run opens guided onboarding that imports the user's CV (PDF text extraction or paste), extracts skills and target titles, sets remote/timezone preferences, and seeds the first search without requiring an account.
- [x] All workspace data persists locally and can be exported/imported as a single JSON file; privacy panel states that no data leaves the device unless exported.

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
- [ ] Repository pushed to the user's GitHub account. Blocked: GitHub connector not enabled in this session; the Manus project checkpoint is pushed to origin/main.

## Status

Items 1–9 are implemented and verified with `pnpm build`, `pnpm exec tsc --noEmit` and `pnpm exec tsx scripts/test-logic.mts`. The research report, cover-letter sample, interview script and three Manus skills are delivered outside the repository. The GitHub push is the only open item.
