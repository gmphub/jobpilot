# Job source audit — 2026-12-08

Prepared by the external review agent. Scope: why the live feed showed only Jobicy results; independent verification of every source in `src/lib/sources.ts`; plus the OpenCode/Gemini source review. Method: server-side fetch + parse of every endpoint, compared against the app's client-side path (CORS + `isRelevantTitle` + scoring). Snapshot in time — numbers drift.

## TL;DR

Only Jobicy works from the browser because every other source is either (a) not CORS-enabled (blocked in the browser, would work via a server relay), (b) an endpoint that died or moved (Working Nomads RSS → SPA, Remote Leaf `/jobs/feed` → 301 HTML, Jobspresso → empty feed), or (c) a relay dependency that returns 404 on the static site (`/api/relay/*`). On top of that, even a perfect feed of customer-support roles would have been filtered out by the LXD-only relevance gates — now fixed.

## Verified endpoints (server-side, 2026-12-08)

| Source | Browser fetch | Server fetch | Result |
|---|---|---|---|
| Jobicy | ✅ works | ✅ works | LXD roles exist; `tag=italian`→9 hits, `tag=portuguese`→20 (loose matches) |
| Remotive | ✅ 200 but API ignores `search=`/`category=` — identical 261 KB payload (~15 items) for every query | ✅ | **0 LXD** in current window (mostly US customer-service + a couple US-remote) |
| Arbeitnow | ✅ CORS `*` | ✅ 300 items/page | Mostly Germany/Eu, many onsite/German-language; ~1 weak LXD hit; Italy/EU-remote subset small |
| Remote OK | ✅ CORS `*` | ✅ ~100 items (legal notice first) | US-heavy; 1 marginal LXD ("Project Manager, Curriculum Adoption — US Only") → Italy-filtered |
| WWR — design feed (used) | ❌ CORS-blocked | ✅ 52 items, 0 LXD | Wrong category for the brief |
| WWR — customer-support feed (**now also fetched**) | ❌ CORS-blocked | ✅ **186 items live** (Dropbox, GitLab, Datadog…) | Strong CS supply; remote roles with EN requirement |
| Working Nomads | ❌ blocked | ❌ `/jobs/rss` → 301 → 200 HTML SPA; `/api/jobs` → 403 | dead endpoint; source disabled |
| Jobspresso | ❌ blocked | ✅ 200 but **0 items** | empty channel; source disabled |
| Authentic Jobs | ❌ blocked | ✅ 30 items, design/web roles | 0 LXD / 0 CS — disabled |
| Remote Leaf | ❌ blocked | `/jobs/feed` → 301 HTML; sitemap XML works | Now scraped from `sitemap-jobs-{worldwide,europe}.xml` (URL-slug titles). Real remote CS roles present |
| Himalayas | ❌ no CORS → relay only | ✅ | 124,987 indexed jobs; relevance-ordered pages; e.g. "Learning Designer", "Technical Lead Learning Experience Designer" today. Needs relay |
| eLearning Industry | ❌ no CORS → relay only | ✅ (with the relay's exact query — verified: "Learning Solution Architect", SweetRush) | Works; needs relay |
| HigherEdJobs | ❌ relay only | ✅ (Incapsula-protected; intermittent) | "Faculty – Instructional Design" found; needs relay |
| TES | relay only | untested live | sitemap scraper exists in `server/index.cjs` |
| Remote.co | relay only | ⏱ >25 s timeout | poor; relay scrapes it if it responds |
| Foundever (disabled by default) | ❌ CORS | ✅ 10 items, CS-heavy (US, EN) | Customer-service-friendly |

Key checks performed: Remotive param-invariance (byte-identical payload for 3 different queries, including `category=`), CORS headers (`ACAO: *` only on Jobicy/Remotive/Arbeitnow/RemoteOK), WWR dual-feed counts, Jobspresso `<item>` count = 0, Remote Leaf 301 chain and sitemap structure, relay endpoints 404 on GitHub Pages (`/api/relay/*` does not exist there).

## Customer-support multilingual (IT/EN, IT/PT, EN/PT)

- **No integrated feed carries Italy-located-language CS roles in volume.** The closest fit is Jobicy (`tag=italian` / `tag=portuguese` — some Italian-designated roles) and worldwide/EMEA remote CS roles with EN requirement (WWR CS feed, Remote Leaf, Jobicy).
- The true market for it/en and it/pt CS roles (Infojobs.it, Indeed.it, Subito, LinkedIn) is **not in any implemented source**; those boards block scraping. Use saved searches/alerts there instead.
- The app's relevance gates previously rejected **all** customer-support roles (`isRelevantTitle` required learning-family terms). Now fixed (see below).

## Changes in this PR

1. `isRelevantTitle` (src/lib/sources.ts) — second relevance family: customer-facing support/success/service/care roles (EN/IT/PT patterns). CS jobs now survive the relevance gate; they still need to pass Italy-remote eligibility and the 40-point score floor, so they appear below LXD roles, which is correct ranking behaviour.
2. `titleMatchScore` (src/lib/scoring.ts) — CS titles score 0.35 (transferable service skills) instead of 0.2.
3. WWR source fetches **both** `remote-customer-support-jobs` and `remote-design-jobs` RSS feeds (one failing no longer kills the other).
4. Remote Leaf rewritten to sitemap-slug scraping (`sitemap-jobs-worldwide.xml` + `…-europe.xml`), title derived from URL slug, "Anywhere" roles only; ~pre-filtered to interesting families.
5. Remotive fetch simplified to a single unfiltered request (its query params are inert).
6. Dead/empty sources disabled by default + migrated off for existing installs (`Working Nomads`, `Jobspresso`, `Authentic Jobs`). Re-enable in Settings if wanted.
7. Tests: `scripts/test-logic.mts` now asserts CS titles pass the relevance gate and a worldwide CS fixture scores ≥ 30; LXD assertions unchanged.

## Still open (needs decisions/hosting, not this PR)

- **Relay deployment**: `server/index.cjs` serves `/api/relay/*` (Himalayas, eLearning Industry, HigherEdJobs, TES, Remote.co). The old host (`jobpilot-uks6zzfp.manus.space`) returns 401 — dead. Deploy `server/index.cjs` as a Fly.io/Render/Cloudflare Worker (Dockerfile exists) or set `proxyUrl` in Settings to any such deployment. Optional: point `proxyUrl` at Vercel/Netlify function equivalents — same contract (`GET /api/relay/<name>?terms=…`).
- **IT/PT CS roles**: needs Infojobs/Indeed alerts or a dedicated scraper; not feasible from the public RSS/API layer.
- **Scoring divergence** between `public/automation/scan.mjs` (CI digest) and the app remains; this PR intentionally did not touch the CI scorer.
- Digest email (`job-scan.yml`) stays LXD-only by design.
- The app can surface CS roles only after the user opens the feed with a fresh scan; the 40-point floor will still hide many CS roles (they carry no LXD keywords) — that is intentional until a dedicated CS mode exists.
- Firebase hosting for the PWA is optional now; note that `proxyUrl` must be reachable from browsers, i.e. HTTPS with `Access-Control-Allow-Origin: *` (the relay already sends this).

## Privacy note for the next agent

The Gist backup was deleted 2026-12-08 (owner request). Firebase (`users/{uid}/workspace/main`) is the only sync path. Do not reintroduce Gist sync without owner approval.
