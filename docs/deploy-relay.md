# Deploying the relay (makes Himalayas / eLearning Industry / HigherEdJobs work in-browser)

GitHub Pages is static, so `/api/relay/*` does not exist there and those three sources
(and TES, Remote.co) return 404. The app uses the deployed JobPilot Cloudflare relay automatically when `proxyUrl` is blank. The setting remains available to override it with another deployment.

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

1. The live app defaults to `https://jobpilot-relay.cyclicgmp.workers.dev` when the field is blank.
2. To use another deployment, sign in → Settings → **Source directory** → **Source relay URL** and enter its base URL. The override syncs to every signed-in browser via Firebase.
3. Click **Scan sources** and check the per-source health rows. Himalayas may still be rate-limited from Cloudflare egress; the other relay-backed sources should report their own status. A failed relay source does not block the rest of the scan.
