# PR #203 merge plan (pr203 at 15fe47d)

Verified state: `gh pr view 203 --json mergeable,mergeStateStatus,statusCheckRollup`
returns `"mergeable":"MERGEABLE"`, `"mergeStateStatus":"CLEAN"`, with the single check
`Typecheck, logic, persistence tests, and build` (workflow `Quality gates`) at `SUCCESS`.

## What the merge changes for the owner

- Submission becomes supervised by default. The runner fills and checks the form, then highlights
  the final Submit button in green and brings the window to the front, and **never clicks it**. You
  review and click Submit yourself (runner/selected.mts:80, :263-264, :301-324; green outline at
  :318; front at :323; wait up to 30 minutes at :264/:324; "ready" receipt at :313).
- The UI follows that mode: the button reads "Prepare in Edge" and the copy states JobPilot stops
  before the final button (src/components/SubmitSelection.tsx:17, :121-123, :140).
- The job moves to Applied only after JobPilot detects the employer's confirmation message; a form
  you close sends nothing, locks nothing, and can be prepared again (runner/README.md:16).
- Automatic submission still exists but is off: it returns only with `JOBPILOT_AUTO_SUBMIT=1`
  (runner/README.md:23; default at runner/selected.mts:80).

## The two limits

1. Teacher and Instructional Design CVs keep their original PDFs. A tailored PDF is generated only
   from the master CV, or from a CV the owner confirmed holds its own matching content
   (src/lib/tailoredCv.ts:31-34; rationale at :10-12). The gate runs in the UI at
   src/components/SubmitSelection.tsx:21 (`canTailorPdf` inside the `tailored` condition).
2. LinkedIn Easy Apply reuses the resume already saved there. The tailored-PDF path excludes
   LinkedIn (src/components/SubmitSelection.tsx:20-21), and on LinkedIn the runner uploads a file
   only when the form explicitly shows "upload resume" (runner/selected.mts:181); otherwise it
   selects the saved resume by name (runner/selected.mts:219).

## Low-stakes test to run first

1. Double-click `runner/start-runner.cmd` (Windows) or run `pnpm run selected`; start-runner.cmd:1-6
   runs `pnpm run selected`, which is `tsx runner/selected.mts` (package.json:16). An Edge window
   with its own profile opens.
2. Sign in once inside that window, never your everyday profile (runner/README.md:11, :20).
3. Prepare one low-stakes real posting: click "Prepare in Edge"
   (src/components/SubmitSelection.tsx:140), review the green-highlighted form, click Submit
   yourself (runner/README.md:15). Run `pnpm exec tsx scripts/test-selected.mts` first: it
   intercepts browser requests in an isolated profile and sends no real application
   (runner/README.md:26).

## Pre-merge checklist

- [ ] `git fetch origin pull/203/head:pr203`
- [ ] `git rev-parse pr203` starts with `15fe47d`
- [ ] `gh pr view 203 --json mergeable,mergeStateStatus,statusCheckRollup` -> MERGEABLE / CLEAN
- [ ] `pnpm exec tsx scripts/test-selected.mts` and `pnpm exec tsx scripts/test-cv-choice.mts`
- [ ] Manual Apply-flow run done (see above): the final click is seen performed by the owner.
      AGENTS.md:18 and skills/visual-verify/SKILL.md:25 require this; no pending-verification
      register exists to sign, so record the outcome in HANDOFF.md.
- [ ] Merge: `gh pr merge 203 --merge`