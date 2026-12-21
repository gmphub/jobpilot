# JobPilot handoff - 2026-12-21 Apply card ready requires a launch path

## What changed
`runnerAvailability()` (`src/lib/runnerLaunch.ts`) now receives the stored send attempt status
from the Apply card and only reports `ready` without the connected bridge when the OS scheme
button can actually be offered:

- `window.jobPilotSend` connected -> `ready` (`send`), unchanged.
- Not connected and no attempt (or a `blocked` attempt) -> `ready` (`launch`), the
  `jobpilot-runner://` button is rendered, unchanged.
- Not connected and a `pending` attempt -> `attempt-pending`, non-ready, explicit detail
  "A run for this application is already pending and the runner is not connected in this
  window. Wait for its receipt before starting another."
- Not connected and an `uncertain` attempt -> `submission-uncertain`, non-ready, explicit detail.
- Not connected and a `confirmed` attempt -> `selection-blocked`, non-ready.

The card (`src/components/SubmitSelection.tsx`) passes `attempt: attempt?.status`. Because
`applyCardOffer()` only shows the promise for a ready state, the pending attempt's stored Apply
promise is no longer rendered when no button exists; the explicit reason replaces it.

## Why
Measured live on `/jobpilot/apply/scheduled%3Alinkedin%3A4504337640` (in-app browser, signed-in
workspace): `data-runner-availability="ready"`, zero buttons in the selected-application card,
`window.jobPilotSend === undefined`. The previous fix only covered the no-CV state, so an active
CV plus a pending attempt still reported ready from the OS scheme path even though the card
renders no launch button while an attempt is pending.

## Files changed
- `src/lib/runnerLaunch.ts`
- `src/components/SubmitSelection.tsx`
- `scripts/test-runner-availability.mts`
- `scripts/test-apply-card-availability.mts` (new pending scenario)
- `docs/visual-verification.md` (register row notes)
- `.handoff/LATEST.md`

## Tests run (exact exits)
| Command | Exit |
| --- | --- |
| `pnpm --config.verify-deps-before-run=false typecheck` | 0 |
| `pnpm exec tsx scripts/test-runner-availability.mts` | 0 |
| `pnpm exec tsx scripts/test-apply-card-availability.mts` | 0 |
| `pnpm exec tsx scripts/test-tailored-review-ui.mts` | 0 |
| `pnpm exec tsx scripts/test-logic.mts` | 0 |
| `pnpm exec tsx scripts/test-runner-launch.mts` (extra, launch path unchanged) | 0 |

## Visual check (same localhost URL, dev server on :5199)
The signed-in workspace was not reachable from this subagent (the in-app browser session showed
the sign-in gate, and its tab was unhealthy), so - as in the previous handoff - the state was
seeded into localStorage and only the Firebase sign-in module was stubbed. The page is the real
dev-server app at the same URL.

Seeded: active PDF CV, `ready-for-approval` draft with name/email answers, pending attempt whose
stored message is the Apply promise, LinkedIn target URL, `window.jobPilotSend` undefined.

BEFORE (source fix stashed): `data-runner-availability=ready`, `buttons=0`,
`window.jobPilotSend=undefined`; visible:
`Opens the form in Edge, fills it and stops before Submit - you review and click Submit yourself.`
Screenshot: `/private/var/folders/5n/kd6sfw7914q1xmdxp7rvqm000000gn/T/opencode/apply-card-pending-before.png`

AFTER: `data-runner-availability=attempt-pending`, `buttons=0`; visible:
`A run for this application is already pending and the runner is not connected in this window. Wait for its receipt before starting another.`
Screenshot: `/private/var/folders/5n/kd6sfw7914q1xmdxp7rvqm000000gn/T/opencode/apply-card-pending-after.png`

## Data / privacy
No persistence shape change. Fixtures use synthetic data; no credentials or real application data.

## Known limitations
- The real signed-in workspace could not be opened from this subagent; the owner check at the
  deployed app remains PENDING in `docs/visual-verification.md`.
- GitHub Project 4 update is left to the orchestrating session (this worktree is local-only).

## Branch / next action
Branch `fix/reconcile-apply-prs` in `../jobpilot-reconcile-294-302`, local commit only (Inkling
identity), never pushed. Next: fold into the reconciliation PR and ask the owner to re-check the
same URL.
