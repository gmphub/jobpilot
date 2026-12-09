# Deploying the relay (makes Himalayas / eLearning Industry / HigherEdJobs work in-browser)

GitHub Pages is static, so `/api/relay/*` does not exist there and those three sources
(and TES, Remote.co) return 404. The app already supports a `proxyUrl` setting that
points the same fetches at any deployment of the relay.

## Recommended: Cloudflare Worker (free, no card required)

`worker/relay.mjs` is the relay ported to a Cloudflare Worker. The free plan covers
100k requests/day — the app makes a handful of calls per scan, so it will never
approach the limit.

```bash
pnpm dlx wrangler login    # opens the browser once to approve the Cloudflare account
pnpm dlx wrangler deploy   # deploys worker/relay.mjs → prints the workers.dev URL
```

Then check: `curl https://jobpilot-relay.<your-subdomain>.workers.dev/api/health`
→ `{"ok":true,"service":"gmp-jobpilot-relay",...}`

The Worker is stateless (in-memory cache only), holds no secrets, and proxies public
job-board endpoints with a descriptive User-Agent. `wrangler.toml` sets the worker name;
edit `name` if `jobpilot-relay` is taken.

## Alternative: Fly.io / Render

`fly.toml` and `render.yaml` deploy the Node relay (`server/index.cjs` + static SPA +
`/api/relay/*`) via the existing `Dockerfile`. Kept as fallback; the owner prefers
Cloudflare. Deploy options documented in git history of this file.

## Wire it into the app

1. Sign in on the live site → Settings → **Source directory** → **Source relay URL** —
   paste the relay URL (e.g. `https://jobpilot-relay.<subdomain>.workers.dev`).
   The value syncs to every signed-in browser via Firebase.
2. Click **Scan now** and check the source rows — Himalayas / eLearning Industry /
   HigherEdJobs should now show non-zero counts.
3. Leave the relay URL set permanently; without it those sources yield 0 again.
   If it points at a dead host, those sources fail fast (HTTP 502) and the rest of the
   scan is unaffected.
