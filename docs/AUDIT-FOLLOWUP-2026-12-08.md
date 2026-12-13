# Audit follow-up — 2026-12-08 (external review agent)

Prepared by the external review agent that audited the repo on 2026-12-07/08.
Coordinates with `AGENTS.md` (shared rules) and the GitHub Project board; update the board entries instead of duplicating status here.

## Completed (this pass)

- **GitHub Gist backup removed.** The legacy Gist backup (`jobpilot-backup.json`) was world-readable on 2026-12-08 (raw URL, page and API all returned 200 to anonymous callers) and contained the owner's personal data (name, contact details, CV contents). It was deleted via the GitHub API on 2026-12-08. Any temporary pre-delete snapshot must remain outside the repository, must not be committed, and should be deleted once verification is complete. Gist-based sync was already retired by the Firebase migration (`057f5e7`), so nothing else breaks. Legacy `github-gist-*` keys are auto-removed from browsers on load.
- **PII scrub in tracked source.** Direct identifiers removed from `src/store/useStore.ts` (default profile: name/email/phone/location/linkedin), `Dashboard.tsx` (hardcoded city), `Automation.tsx` (digest email), `coverLetter.ts` (hardcoded city), `README.md`, `plan.md`, `read.txt`, `HANDOFF.md`, `REAL_SYNC_VALIDATION.md`, `docs/application-assistant-spec.md`. Portfolio links (professorparticular.info / fluencia.it) intentionally kept — they are the owner's public professional sites. The default profile now seeds generic placeholders; existing user data is untouched (persisted in browser/Firebase).
- **Full history backup:** `~/Desktop/jobpilot-backup-2026-12-08/jobpilot-full-history.bundle` (git bundle, all refs).
- **Branch protection / quality gates** and **Dependabot + CODEOWNERS**: see the PR that carries this file; the status-check context required is `Typecheck, logic tests, and build`.

Note: git history still contains the scrubbed PII (it is in old commits). Rewriting history was deliberately **not** done without owner approval: it rewrites every commit SHA, breaks every clone/fork, and conflicts with concurrent agents. Options for the owner:
1. Accept history exposure (data stays public but is low-value: contact details + the same career text already public on LinkedIn), or
2. Make the repo private (loses free GitHub Pages — hosting would move to Firebase Hosting or Cloudflare Pages, which are free and private-repo friendly and already fit the Firebase setup), or
3. Approve a scripted history rewrite (filter-repo) + force-push, coordinated while all agents/clones are paused.

## Verified end-to-end (2026-12-08)

- Repo builds, `scripts/test-logic.mts` and `test-relevance-feedback.mts` pass.
- Deployed app confirmed on Firebase (Firestore `users/{uid}/workspace/main`, real-time `onSnapshot`); Gist code is gone from the bundle.
- Local checkout after `git pull` is clean; local `dist/` is stale (gitignored) — rebuild before any local serving.

## Historical open items at the time of the audit

1. **Make the repo private or scrub history** (see above; blocks "done" for the PII finding).
2. **License**: repo has none. Owner must choose (MIT recommended for a public portfolio piece, or proprietary + private).
3. **Branch protection**: enable in Settings → Branches (or via `gh api`) requiring PRs + the `Typecheck, logic tests, and build` check, `enforce_admins: true`. Decision pending; listed for the board.
4. **Divergent scorers**: `public/automation/scan.mjs` (Action digest) and `src/lib/scoring.ts` (app) implement different scoring. Consolidate so digest and app agree, or explicitly document the divergence.
5. **Dead settings**: `dailyScanEnabled`, `dailyScanTime`, `notifyOnNewJobs` are unused — the UI claims a daily unattended scan that never runs. Either implement (Action + PWA notification) or remove the UI.
6. **Unit tests for the workspace merge/sync logic** (`mergeRemoteState`, tombstones, CV/draft precedence) — the `test-logic.mts` harness exists; add cases there.
7. **react-router-dom 6 → 7** (`GHSA-7m2v-44vx-v55w`, high) — needs a v6→v7 migration pass; `pnpm audit` also reports 3 moderate transitives.
8. **CSP meta tag** in `index.html` — deferred: a wrong policy breaks the feed/Firebase; needs a pass with `vite build` + browser verification. `frame-ancestors 'none'` alone is safe to add.
9. **Firestore rules** are in-repo and correct-looking (per-user `users/{uid}/workspace/main` only) but must match what is deployed in the Firebase console — verify via console or `firebase deploy --only firestore:rules`.
10. **Gist deletion is not reversible.** Any temporary pre-delete snapshot outside the repository should be deleted once the owner has completed verification; no backup belongs in source control.

## 2026-12-09 addendum — post-merge verification

PRs merged: #38 (PII scrub + branch protection base), #44–#55 (audit follow-ups, source revive, relay).

- **Firestore workspace-too-large fix verified in the live app** (badge → Synced; round-trip write confirmed after cache clear).
- **Relay live**: `jobpilot-relay.cyclicgmp.workers.dev`; relayed sources verified from inside the live app (Remote.co, HigherEdJobs, eLearning Industry, TES, Remote Leaf 200 → 65 relevant). Himalayas throttled from CF egress; partial/empty is the current state, documented.
- **Sync resilience**: lean payload (~330 KB) under the documented Firestore 1 MiB doc limit; local keeps full descriptions.
- **Not done / needs owner**: repo visibility decision (public + scrubbed PII vs private + alternate hosting), license, react-router v7 upgrade, divergence between `scan.mjs` scoring and the app's, dead daily-scan settings, CSP meta, board items #4–#9 in the original audit (scorer divergence, tests, docs).
- **Agent attribution**: local commits carry `Gian Mario Pintus <gmpintus@g-MM.local>`; PRs/UI show `gmphub`. A bot identity is not yet configured.

**Backup note:** Any temporary pre-delete snapshot contains personal data and must be deleted by the owner once verification is complete; no snapshot path or contents are tracked here. Local `dist/` is stale; rebuild before local serving.


## 13 December 2026 review

See #116, #44 and HANDOFF.md for current status. MIT licensing, branch protection, scorer parity, Router 7, synchronization tests and owner-only production Firestore rules are in place. The owner chose to retain public visibility and plan coordinated history cleanup. No rewrite is authorized. Keep the affected-object inventory and replacement data private.
