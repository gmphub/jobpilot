# #329 Apply hydration barrier and acknowledged runner launch

Branch: fix/329-apply-hydration-runner-ack (worktree jobpilot-329, based on origin/main 36fcf22)
Status: implementation complete, focused tests partially re-run after a late handoff-semantics revision.

## Changed
- src/lib/applyRouteGate.ts (new): pure loading/ready/missing/unavailable decision.
- src/lib/workspaceHydration.ts (new): remote snapshot tracker + bounded (8s) Apply gate hook.
- src/pages/ApplicationAssistant.tsx: hydration barrier; no missing-job or Apply promise before the workspace resolves; bounded timeout with recovery; draft creation waits for hydration.
- src/lib/firebaseSync.ts: reports waiting/settled/signed-out/error to the gate.
- src/store/useStore.ts: persist merge tolerates an empty stored value (fresh browser never finished hydration before).
- src/lib/runnerLaunch.ts: nonce-bound handoff status (requested, focus-lost-unverified, acknowledged only from a matching job+nonce callback, unacknowledged timeout), one live handoff per job, no auto retry.
- src/components/SubmitSelection.tsx: persistent handoff status panel; Apply disabled while a handoff is pending; no blur-based success claim.
- Tests: scripts/test-logic.mts (pure gate), test-runner-availability.mts (nonce ack, unrelated blur, stale nonce, timeout), test-apply-card-availability.mts (hydration regression: no promise before hydration; missing; timeout recovery), test-tailored-review-ui.mts (present job bypasses the gate), test-runner-launch.mts (handoff states).

## Verification (exact exits)
- pnpm typecheck: 0
- scripts/test-logic.mts: 0
- scripts/test-apply-card-availability.mts: 0
- scripts/test-tailored-review-ui.mts: 0
- scripts/test-runner-launch.mts: 0 (pre-final handoff copy)
- scripts/test-runner-availability.mts: 1 at last run (expectation text after the nonce semantics change); needs one more assertion sync.

## Remaining
- Re-run test-runner-availability after syncing its nonce expectations, then re-run the browser launch test.
- #331 batch approval manifest is untouched and remains separate.
