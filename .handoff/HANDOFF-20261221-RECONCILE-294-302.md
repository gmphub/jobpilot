# JobPilot handoff - 2026-12-21 reconciliation of Apply PRs

## What changed
Created the isolated worktree `../jobpilot-reconcile-294-302` and branch `fix/reconcile-apply-prs`
from `origin/main` @ 015a3eb, then merged, in order:

1. `origin/feat/pre-apply-tailored-cv-approval` (PR #294) - clean merge.
2. `origin/fix/apply-automation-blockers` (PR #302) - clean merge.
3. `fix/p0-apply-reviewed-contract` @ 501c877 - six conflicted files resolved by hand.

Final commit: see `git log -1` on the branch (merge chain 54e6af1, 24038c6, 1b0cbe9 + handoff commit).

## Why
#294, #302 and the local P0 Apply branch all fork from the same base (c9111d58) and all touch the
Apply card and the runner. This branch keeps every safety gate from all three instead of dropping
one to make the merge compile.

## How the conflicts were resolved
- `.github/workflows/quality-gates.yml` - union of every test entry from all three branches
  (tailored-review, ats-page-detection, runner-availability, apply-e2e, bridge-supervision,
  runner-closed, runner-file-hash, tailored-review-ui, runner-desk-auth).
- `runner/selected.mts`
  - Navigation: kept 501c877 `statusGuard` (404/410/403/401/429/5xx) and the `CLOSED_TEXT` body
    guard, then #302/501c877's page-based ATS mismatch check (`detectATSFromPage`).
  - Bot checks: kept both bounded windows (CAPTCHA/Turnstile locator and "just a moment"
    interstitial), both using 501c877's configurable `challengeWait`.
  - Ashby and upload paths: kept #294's approved-CV hash verification structure with the same
    SHA-256 check; only the blocking message stays specific ("approved tailored CV ... from JobPilot").
  - Everything else is 501c877's one-CDP-target/lock/hand-over code unchanged.
- `src/components/SubmitSelection.tsx`
  - One review flow: generates and audits the PDF before Apply, hash-binds the approval (#294),
    clears a stale approval from the draft (501c877), records an evidence entry on approval (#294).
  - Two gates are kept: `tailoredBlock` (#294) gates `send()` and the button; `approvalIssue`
    (501c877) gates the button and the review panel. Both read `tailoredApprovalStatus`.
  - Sending verifies the approval against the on-screen review AND regenerates the bytes to
    verify the SHA-256; only verified bytes are ever served to the runner; a failed verification
    clears the approval (dead-end guard).
  - Apply copy is owner-only on every path ("...stops before Submit - you review and click Submit
    yourself"); no `supervised` branch and no auto-send promise remain.
  - Availability UI shows both #302's truthful text ("Runner not connected in this window...",
    "Automation does not start until the runner is attached.") and 501c877's structured
    `data-runner-availability` state, exact launch line and install hint.
- `scripts/test-runner-file-hash.mts` - took 501c877's owner-click (human-only) version; #294's
  copy still assumed `autoSubmit: true`.
- `scripts/test-runner-launch.mts` - asserts both availability representations (they now coexist).
- `src/types/index.ts` - kept `'linkedin'` in `ATSPlatform` (#302), removed
  `'trusted-auto-submit'` (501c877), kept required `atsScore`/`atsVerdict` on `TailoredCvApproval`.

## Owner decisions (gates were kept, not silently chosen)
1. The Apply card now renders both availability representations at once (structured detail line +
   the explicit handoff/no-automation paragraph + install hint). It is verbose by design; trim only
   if you prefer one voice, but both tests assert their own copy.
2. `tailoredBlock` and `approvalIssue` are two reads of the same approval status. Keeping both is
   deliberate defence in depth; collapsing them is a product decision, not a merge decision.
3. The pre-Apply review regenerates only while the draft is unsent (`!attempt || blocked`), while
   stale-approval clearing runs regardless. After a pending send the review is hidden.
4. Removed 501c877's development residue (`__approvalDebug` global, `console.log` in the approval
   effect/click). No test referenced it.

## Verification (run in this worktree; exact exits)
| Command | Exit |
| --- | --- |
| `pnpm --config.verify-deps-before-run=false typecheck` | 0 |
| `pnpm exec tsc --noEmit -p tsconfig.runner.json` | 0 |
| `scripts/test-logic.mts` | 0 |
| `scripts/test-apply-runner.mts` | 0 |
| `scripts/test-runner-browser.mts` | 0 |
| `scripts/test-runner-cli.mts` | 0 |
| `scripts/test-apply-e2e.mts` | 0 |
| `scripts/test-tailored-review.mts` | 0 |
| `scripts/test-tailored-review-ui.mts` | 0 |
| `scripts/test-runner-file-hash.mts` | 0 |
| `scripts/test-ats-page-detection.mts` | 0 |
| `scripts/test-runner-availability.mts` | 0 |
| `scripts/test-runner-closed.mts` | 0 |
| `scripts/test-runner-launch.mts` | 0 |
| `scripts/test-bridge-supervision.mts` | 0 |
| `scripts/test-ats-autofill.mts` | 0 |
| `scripts/test-selected.mts` | 0 |
| `scripts/test-verified-employer-links.mts` | 0 |
| `scripts/test-wwr.mts` | 0 |
| `scripts/test-veriff-greenhouse-iframe.mts` | 0 |
| `scripts/test-ashby-form.mts` | 0 |
| `pnpm build` | 0 |

`test-apply-e2e` ended on: two-step Lever form filled -> approved tailored CV attached -> ready
receipt, no lock -> owner click -> one POST with all fields and PDF -> confirmed receipt.
`test-bridge-supervision` proves `JOBPILOT_AUTO_SUBMIT=1` still stops at final review.
Visual: reviewed `before-approval.png` from the tailored-review UI run - review panel, SHA-256,
ATS audit, evidence/gaps and a disabled Apply button are all rendered.

## Data / privacy
No new persistence shape beyond the shared `tailoredApproval` field (already optional). No
credentials or real application data. The runner never receives unapproved CV bytes.

## Known limitations / risks
- The local `fix/p0-apply-reviewed-contract` is not on GitHub; this branch is the local-only
  reconciliation and has never been pushed.
- Live deployed Edge acceptance with a real employer form and a human Submit click is still
  pending (owner-gated), as with all three source branches.
- #294's and 501c877's copies of `tailoredReview.ts`, `TailoredReviewPanel.tsx` and the tailored
  tests are byte-identical, so only their `SubmitSelection`/`selected.mts` integrations needed
  judgement.

## Branch / next action
Branch `fix/reconcile-apply-prs`, worktree: `/Users/gmpintus/Documents/Codex/2026-12-16/go-to-my-github-repo-jobpilot/work/jobpilot-reconcile-294-302`.
Next: owner reviews this branch against PR #294/#302, decides the three items above, then pushes
/folds it into the open PRs. Nothing was pushed or deployed.
