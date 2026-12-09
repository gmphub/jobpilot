# Deploying the relay (makes Himalayas / eLearning Industry / HigherEdJobs work in-browser)

GitHub Pages is static, so `/api/relay/*` does not exist there and those three sources
(and TES, Remote.co) return 404. The app already supports a `proxyUrl` setting that
points the same fetches at any deployment of `server/index.cjs`. Two free paths:

## Option A — Fly.io

1. Sign up at fly.io and install the CLI (`brew install flyctl`).
2. `flyctl auth login` (approve in the browser).
3. From the repo root: `flyctl deploy` — uses `fly.toml` and the existing `Dockerfile`.
   If the app name `jobpilot-relay-gmphub` is taken, run `flyctl launch --no-deploy` once and accept/adjust the name.
4. Note the URL, e.g. `https://jobpilot-relay-gmphub.fly.dev`.
5. Check: `curl https://<name>.fly.dev/api/health` → `{"ok":true,...}`

## Option B — Render (free web service)

1. Sign up at render.com → New → Blueprint → select this repo (uses `render.yaml`).
2. Note the URL once the deploy finishes (free web services cold-start after ~15 min idle;
   first relay call after idle may take ~30–60 s — annoying but harmless).

## Wire it into the app

1. In any synced browser: Settings → Jobs → **Proxy URL** (or wherever the `proxyUrl`
   field lives) → paste the relay URL → save. The value syncs to every browser via Firebase.
2. Click **Scan now** and check the source rows — Himalayas / eLearning Industry /
   HigherEdJobs should now show non-zero counts.
3. Leave `proxyUrl` set permanently; without it those sources silently yield 0 again.

## Notes

- The relay holds **no secrets and no user data**: it proxies public job board responses
  and forwards search terms as query params. It does store response caches in memory
  (per-process, short TTL) — nothing personal crosses it.
- The fly.toml uses `auto_stop_machines` with `min_machines_running = 0`, i.e. it scales
  to zero between scans — expect ~5–15 s cold starts on Fly too.
- The old `https://jobpilot-uks6zzfp.manus.space` relay is dead (HTTP 401) and should
  not be referenced anywhere.
