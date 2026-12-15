---
name: visual-verify
description: Mandatory rule — a fix is not done until it is verified working in the running app, seen with your own eyes. Use for every user-facing change, every bug fix, and every claim of "fixed". Never report success from code review, tests passing, or CI green alone.
---

# Visual verification before success

**Rule: never declare done, fixed, or working from code, tests, or CI alone. Done = you opened the published app and SAW the expected behavior with your own eyes.**

## Workflow

1. Reproduce or observe the symptom in the running app first (the published URL, authenticated where relevant). If you cannot reach it, say so and stop — do not claim success.
2. Make the change. Build, typecheck, tests as usual — they are necessary, not sufficient.
3. Publish (PR + CI + Pages/hosting).
4. Open the published site in a browser. Hard-refresh (Cmd/Ctrl+Shift+R) or wait for the service worker to swap bundles. If the app is installed as a PWA, fully close and reopen it.
5. Perform the exact user action end to end (e.g. upload, click, save, reload, second browser/profile if the bug spans multiple contexts).
6. Confirm the visible result matches the intent — including absence of console errors on the critical path.
7. If it does not match: keep fixing and repeat from step 3. Never call it done early.
8. Report with evidence: URL, what you saw, what you clicked. "Should work" is not a result.

## Notes

- Different browsers/profiles have isolated storage; "works in my browser" proves nothing about another browser. Verify in each context that matters, or say which you could not test.
- Stale bundles are the #1 false-negative. Always verify which bundle the page runs (check the network tab / asset hash) after a deploy.
- If verification is impossible from the agent side (e.g. requires the user's own browser), hand the user an exact 3-step check and state plainly that verification is pending — never imply success.
- Applies on top of `cross-browser-app-audit` and `it-compiles ≠ it-works`: code review, tests and CI are prerequisites, never proof.

Every check that is still owed is registered in `docs/visual-verification.md` (Date | Change | What must be seen | Status | Notes). Add a row the day a user-visible change merges; a row moves to DONE only with the date, the verifier, and what was actually seen — this file is the rule, that register is the ledger.
