# JobPilot handoff - 2026-12-21 Apply card truthful availability

## What changed
The Apply card (`src/components/SubmitSelection.tsx`) now follows one truthful-availability
rule, expressed once in `applyCardOffer()` (`src/lib/runnerLaunch.ts`):

- Only a `ready` availability state may show the promise ("Opens the form in Edge, fills it and
  stops before Submit — you review and click Submit yourself") and the connected/launch hints.
- Every non-ready state shows the explicit `availability.detail` (e.g. `missing-employer-url`,
  `missing-cv`, `selection-blocked`, `unsupported-context`) as a `role="status"` notice with
  `data-runner-availability`, on every card state - including a pending send attempt.
- A pending attempt's stored message starts as the Apply promise, so it is not rendered while
  availability is non-ready. Outcome messages (blocked/uncertain/confirmed) still render.
- The send/launch button keeps `data-jobpilot-send`; the preparation button for a `find-link`
  state (open the original listing) no longer carries that attribute and no longer launches
  the runner for an unsupported destination.
- Owner-only Submit wording is unchanged.

## Why
Visually confirmed bug in the real workspace: `/jobpilot/apply/scheduled%3Alinkedin%3A4504337640`
rendered the promise with no Apply button and no reason anywhere (`sendButton null`, `notices []`).
A card must not promise a run it cannot offer.

## Files changed
- `src/components/SubmitSelection.tsx`
- `src/lib/runnerLaunch.ts`
- `scripts/test-runner-availability.mts` (applyCardOffer assertions)
- `scripts/test-apply-card-availability.mts` (new browser test: blocked vs ready card)
- `.github/workflows/quality-gates.yml` (runs the new browser test)
- `docs/visual-verification.md` (register row, PENDING owner check)
- `.handoff/LATEST.md`

## Tests run (exact exits)
| Command | Exit |
| --- | --- |
| `pnpm --config.verify-deps-before-run=false typecheck` | 0 |
| `pnpm exec tsx scripts/test-runner-availability.mts` | 0 |
| `pnpm exec tsx scripts/test-apply-card-availability.mts` (new) | 0 |
| `pnpm exec tsx scripts/test-tailored-review-ui.mts` | 0 |
| `pnpm exec tsx scripts/test-logic.mts` | 0 |
| `pnpm exec tsx scripts/test-runner-launch.mts` | 0 |
| `pnpm exec tsx scripts/test-selected.mts` | 0 |

Sensitivity proof: the new UI test exits 1 against the pre-fix card
(`AssertionError: the explicit availability reason is shown`).

## Visual check (same localhost URL, dev server on :5199)
Seeded the confirmed state (applyUrl null, LinkedIn job view URL, pending attempt whose message is
the promise, no active CV) and stubbed only the Firebase sign-in module.

Visible text BEFORE (exit 1, reason absent):
`Opens the form in Edge, fills it and stops before Submit - you review and click Submit yourself.`
Screenshot: `/private/var/folders/5n/kd6sfw7914q1xmdxp7rvqm000000gn/T/opencode/apply-card-before.png`

Visible text AFTER (exit 0, `data-runner-availability=missing-cv`, 0 send buttons):
`An active PDF CV is required before the runner can start.`
Screenshot: `/private/var/folders/5n/kd6sfw7914q1xmdxp7rvqm000000gn/T/opencode/apply-card-after.png`

## Data / privacy
No persistence shape change. No credentials or real application data in fixtures.

## Known limitations / risks
- The real workspace (signed-in owner data) was not reachable from this subagent; the local check
  seeded the confirmed state. The register row stays PENDING for the owner's deployed-app check.
- GitHub Project 4 update is left to the orchestrating session (this worktree is local-only).

## Branch / next action
Branch `fix/reconcile-apply-prs` in `../jobpilot-reconcile-294-302`; commit "fix(apply): show the
availability reason instead of the promise when Apply cannot start" (see `git log -1`). Nothing was
pushed or deployed. Next: fold into the reconciliation PR and ask the owner to verify the same URL.
