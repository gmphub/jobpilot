# JobPilot development chronology

Chronological record of how the workspace was built, from the first scaffold to the current
application runner. Dates are UTC days; one entry per phase, not per commit (see `git log` for that).

## 2026-12-04 → 12-06 · Foundation

- Initial scaffold of GMP JobPilot: React + TypeScript + Vite, local-first store (Zustand), Swiss/editorial UI.
- Aggregated job feed with normalisation, remote-scope detection, explainable scoring against the master CV.
- Application fields and apply actions, persisted scans, salary extraction, seniority filters, mobile navigation.
- Source expansion and per-source reporting; Foundever feed; source directory with access guidance.
- Starter example roles removed; only real listings.

## 2026-12-07 · Published and multi-agent workflow

- GitHub Pages deployment and first live scans across browsers.
- Source-reliability fixes and eligibility refinements; sync bugs between browsers addressed.
- Pull-request workflow established (PRs #13–#15 era): quality gates, review, merge.

## 2026-12-08 · Audit, privacy and hardening

- External audit of the public repo: PII scrub, gist backup removed, branch protection on `main`, MIT license,
  Dependabot + CODEOWNERS, persistence migration/import-export fixtures.
- Application-assistant groundwork: validated rules and asset configuration, duplicate/eligibility checks,
  evidence timeline and upload records.
- Audit follow-up tracked in #44; source audit in `docs/source-audit-2026-12-08.md`.

## 2026-12-09 · Automation, relay and application assistant

- Scheduled GitHub Action scan, digest and ntfy notification; relay research and Cloudflare Worker relay.
- Firebase Google sign-in + Firestore sync as the single cross-browser backend; backup/import hardening.
- Application assistant contract: rules, CV/cover-letter assets, checks, blockers, approval gate.
- More sources, per-source errors; decision to keep the scheduled Action (then 6-hourly) instead of a paid relay host.

## 2026-12-10 · CV storage and CV Studio

- CV binaries first to Firebase Storage, then migrated to Cloudflare R2 behind a token-verifying Worker
  (`worker/cv.mjs`, `wrangler.cv.toml`) for cross-browser sync.
- CV Studio: upload, delete button, master-CV selection, default tab, original-PDF save/download fixes.
- Google sign-in gate and owner-only Firestore rules.

## 2026-12-11 · Applications, CV Studio UI, sources and parity (biggest day)

- Owner-account gate, Firestore long-polling sync fix, mandatory `visual-verify` skill.
- CV original-PDF save fixed from real uploaded bytes (#110); placeholder CV id resolved to the real master (#112).
- ATS-aware autofill bookmarklet (#113/#114/#115): field mapping, CV attach, review banner, never submits.
- CV Studio library redesigned into one card per CV (#118) and overflow fixed at all widths (#121/#122).
- Application upload readiness + submission confirmation states (#7, #120), with `submission-uncertain`.
- Digest scorer made identical to the app scorer (#123); CV-worker CORS + CSP hardening (#125).
- Remote Leaf pages enriched via JSON-LD/HTML; dead feeds retired (#124, #60, #61).
- Remote.co retired and customer-support relevance family removed (#127, #128).
- Feed: select-all + bulk "Not relevant" (#131); clicked job stays in view (#132).
- Brand subtitle keeps its written case (#133); scheduled scan moved to hourly (#130).
- Quality gates require the full test set; a WIP mix-up was reverted (#135) and the ATS report dedupe landed (#136).

## 2026-12-12 · Desktop application runner

- Local Playwright runner (`runner/apply.mts`, #137): opens an ATS page in the user's own browser profile,
  injects the autofill program, attaches the CV, reports filled/missing and stops before Submit.
- Verified end-to-end on a real Greenhouse form (headless); unit checks wired into quality gates.

## 2026-12-15 · Supervised apply flow, daily digest, auto-draft guards, visibility, runner

- Apply flow (#203, #217): CV chosen from the posting, ATS-safe tailored PDF behind a real master-CV requirement,
  supervised final click; the job moves to Applied only on the employer's confirmation.
- Notifications (#204, #216): the digest sends once a day against a stable snapshot, the workflow survives step
  failures, and the token-expiry label step gets its GH_TOKEN.
- Auto-draft (#205, #213, #222): machine drafts never overwrite owner letters, any length; a runtime two-browser
  test with a negative control now fails CI if the ownership rule breaks.
- CI and docs (#206, #215, #218, #221): CV-choice/ATS/tailored tests wired into the quality gate, gitignore
  hygiene, and a register of the visual checks still owed (`docs/visual-verification.md`).
- Scan reliability (#227, later the same day): GitHub silently skips the hourly schedule on a quiet repo, so a
  5-minute heartbeat dispatches the scan whenever the published feed is older than 55 minutes.
- Visibility (#219, #220, #226): LinkedIn gets its own source row and importer surfaces in Automations/Settings;
  a job the app hides says why.
- Runner (#223, #224, #225): Apply-page copy matches the supervised click, the launcher no longer needs pnpm,
  and the human-wait message and LinkedIn resume matching are fixed.
- Housekeeping (#198/#199, #214): dependabot bumps and scheduled feed snapshots.
- The 12-13/12-14 work (runner audit fixes, the sync handoff, the LinkedIn importer and the first digest, #197)
  is recorded in `HANDOFF.md`; this chronology previously stopped at 12-12.

## What remains (tracked on the project board)

- Browser/accessibility/print/PWA smoke coverage (#8, and #9 until it exists).
- Remaining repo-audit hygiene (#116): full CSP pass, dependency advisories, housekeeping.
- Agent handoff maintenance (#10) and audit follow-ups (#44).
- Runner next slices: cross-origin iframes, radio/select groups, multi-step navigation; the final
  Submit is always the owner's click, never automated.
