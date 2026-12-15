# Relay options — serving /api/relay from outside Cloudflare

Prepared 2026-12-09. Context: the relay proxies CORS-blocked LXD job sources (Himalayas, eLearning Industry — verified live and correct, HigherEdJobs). The Cloudflare Workers deployment (`jobpilot-relay.cyclicgmp.workers.dev`) works for everything except **Himalayas, which 429-rate-limits Cloudflare egress IPs** (verified repeatedly and reproduced 3× on 2026-12-08). Himalayas answers fine from ordinary residential/ISP egress (tested from this machine repeatedly, HTTP 200).

All options below are free (no credit card or card-with-no-charges), unless marked †.

## Recommended first: keep doing this (¥0, nothing to migrate)
**Pre-fetch Himalayas inside the scheduled Action and commit it into the same `automation/jobs.json` feed.**
The Action runs every hour on GitHub's runners and already fetches Remotive/Jobicy/Arbeitnow/WWR/etc. server-side. Adding a Himalayas step (same parsing logic, `q=` + `worldwide=true`) makes LXD jobs arrive every hour with **zero relay at all** and no hosting decision. Downside: 6-hour freshness and no on-demand fetch from the browser relay button. This is the pragmatic default — and it consumes no Himalayas budget concerns because requests are infrequent and paced.

## Option 1 — Deno Deploy (recommended if you want a live relay back)
- Free tier: 1M requests/month, 100k... (≈100k/day effective), no card.
- The worker is nearly drop-in: Deno Deploy runs TypeScript/JS ES modules with `fetch`; `worker/relay.mjs` would run nearly unchanged (Web Standard APIs only).
- Egress IPs are Deno's (likely fine with Himalayas; unverified — one test cURL from a Deno Deploy playground settles it).
- Deploy: push a small `relay.ts` + `deno.json`; connect repo → auto-deploy on push.

## Option 2 — Oracle Cloud Always Free
- 4 ARM cores (Ampere A1) + 24 GB RAM, forever free, no time limit; card only for identity verification (not charged).
- Run `server/index.cjs` as a systemd service behind Caddy (auto-HTTPS) or a tiny Go/Caddy static.
- Most headroom, most setup (~30–45 min the first time).Best if you want a permanent always-on personal relay and don't mind one VM.

## Option 3 — Google Cloud Run (free tier, €0/mo for our volume)
- 2M requests/month free, 360K GB-seconds; container deploy of the existing Dockerfile (no code changes — `server/index.cjs` serves SPA + relay).
- Egress from Google IPs; Himalayas-from-Google-IP untested. One `gcloud run deploy` test call settles it.
- Same account family as Firebase — one Google account, no new org.

## Option 4 — Render (free web service)
- 750 hrs/month free, spins down after idle (~30–60 s cold start for first request after sleep).
- Zero code changes (Dockerfile as-is). Cold starts tolerable (app timeout is 20 s) but noticeable between scans.
- No card required.

## Option 5 — Fly.io
- No longer meaningfully free for new accounts (was historically free allowance; now needs card + small charges). **Not recommended now.**

## Not recommended / dead ends
- **GitHub Codespaces** — not always-on; for interactive use only.
- **Railway/Render paid tiers** — paid by design.
- **Cloudflare Workers (current)** — keep it! It works for eLearning Industry, HigherEdJobs, TES, Remote.co; only Himalayas is throttled there. No reason to move those.
- **Another Cloudflare project / account** — same shared egress IPs; won't fix 429.

## Decision points
1. Do you want Himalayas in the *daily scheduled* digest only, or also in the *live "Scan now"* button? The former needs no new infrastructure (pre-fetch in Action). The latter needs a relay outside Cloudflare egress (Options 1–4).
2. Even with a working relay, Himalayas call volume stays tiny (~5 calls/scan); any of Options 1–4 works.
3. My recommendation: do the zero-cost pre-fetch (recommended first) AND keep the Cloudflare worker for the other sources. Only add Options 1–4 if you later want Himalayas in live scans.

## Firebase "out of space" question
The 2026-12-09 "SYNC ERROR: workspace too large" was the **1 MiB Firestore document limit**, not account storage — and it is fixed (lean sync payload; verified Synced). Firestore's free tier gives ~1 GiB storage; the workspace is ~330 KB. No new account needed. If you ever want to confirm: Firebase console → Firestore → Usage shows storage vs quota; also Functions/hosting unchanged. Creating a second project would split your data and buy nothing — recommend against.
