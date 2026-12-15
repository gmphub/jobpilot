# Notifications and auto-drafting

## 1. Daily digest of NEW matches (CI, `public/automation/notify.mjs`)
- Runs after every hourly scan but sends **once a day** (default 07 UTC; `DIGEST_HOUR_UTC`).
  The hour gate is ">= the hour, and not already sent today", so a run GitHub delays past the hour still sends exactly once. Expect it around 07:15 UTC (cron is `15 * * * *`).
- Lists only jobs that are **new versus the exact snapshot the previous digest used** (`public/automation/last-digest-jobs.json`, committed with the feed) and score at least `NOTIFY_MIN_SCORE` (default 60).
  Nothing new = nothing sent. Only a **manual** "Run workflow" with `force_digest=true`
  (the input's default) forces the digest (`--force`); a scheduled run — which carries no
  inputs at all — and the heartbeat's dispatch (`-f force_digest=false`, see §4) never do,
  so an already-sent daily digest is never re-sent.
- Applies an Italy-eligibility gate that is never looser than the app's own rule (enforced by `scripts/test-notify.mts`).
  LinkedIn alert jobs have no description, so they only count when their location says worldwide / Europe / Italy **and** the remote check passes.
- Channels (any, all optional): **Telegram**, **ntfy**, and an SMTP email (the email only carries the daily digest).

### Telegram setup (2 minutes)
1. In Telegram, talk to **@BotFather** → `/newbot` → copy the bot token.
2. Send any message to your new bot, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy `chat.id`.
3. `gh secret set TELEGRAM_BOT_TOKEN` and `gh secret set TELEGRAM_CHAT_ID` (paste when prompted; never in chat or files).

### ntfy (no account)
`gh secret set NTFY_TOPIC` with a **long random** topic (topics are not authenticated: anyone who knows it can read it). Subscribe in the ntfy app on phone or browser.

### Optional email digest (Gmail app password)
Set all three, or the email step silently stays off (and warns in the log when only some are set):
`gh secret set SMTP_USER`, `gh secret set SMTP_PASSWORD` (a Gmail app password, not your login), and `gh secret set DIGEST_EMAIL`
(the recipient; defaults to `SMTP_USER`).

### Optional variables (`gh variable set NAME --body VALUE`)
| Variable | Default | Meaning |
| --- | --- | --- |
| `NOTIFY_MIN_SCORE` | 60 | Minimum score to announce |
| `DIGEST_HOUR_UTC` | 7 | UTC hour from which the digest may go out (0–23) |
| `GMAIL_TOKEN_MINTED_ON` | – | `YYYY-MM-DD` the Gmail refresh token was minted; enables expiry reminders |

### Outputs, state and CI wiring
- **Files the script writes:** `data/notify.md` (the digest body the email step sends), `data/alert.json` (read by the token-expiry issue step), `data/last-digest.json` (the UTC day a digest went out) and `data/last-digest-jobs.json` (the exact snapshot next day's digest diffs against). The workflow commits the last two with the feed, which is why `Notify` runs *before* `Publish scheduled feed via PR`.
- **Step outputs:** `digest_due` (gates the email step) and `token_level` (`ok` / `warn` / `expired` / `unknown`; gates the `token-expiry` issue).
- The digest lists at most 10 jobs and adds "+N more in the app".
- A previous snapshot that exists but cannot be parsed **skips** the digest instead of re-announcing the current matches as if they were new.

## 2. LinkedIn Gmail token expiry
While the Google OAuth app is in *Testing*, refresh tokens last 7 days.
- Set `GMAIL_TOKEN_MINTED_ON` every time you re-mint: `gh variable set GMAIL_TOKEN_MINTED_ON --body "$(date +%F)"`.
- **2 days before expiry** you get a Telegram/ntfy message and a GitHub issue labelled `token-expiry` (GitHub emails you).
- If Google rejects the token (`invalid_grant`) the alert becomes **expired** (high priority).
- Any other LinkedIn importer failure (Gmail API error, quota, parser bug) is reported as a source problem, so a dead importer is never silent.
- The issue closes itself on the first scan that sees a healthy token. Alerts go out once a day, not hourly.
- If the OAuth app is ever moved to *Production*, the 7-day clock no longer applies: a token Google still accepts past that date is reported healthy instead of warned about forever.
- Re-mint: `node scripts/gmail-refresh-token.mjs` → `gh secret set GMAIL_REFRESH_TOKEN` → set the variable above.

## 3. Auto-drafted cover letters (in the app)
After every scan the app writes a **first-draft cover letter** for strong matches, so it is ready when you open the job.
- Only jobs scoring ≥ 70 (Settings → "Auto-draft cover letters"), still `new`/`saved`.
- Only jobs with a **real description**. LinkedIn alert jobs have none, so they are skipped until you open them.
- **Never overwrites** a letter you wrote or edited, never changes the pipeline status, never submits anything.
  The timeline shows "Cover letter auto-drafted (review before use)". Max 5 per UTC day, across every browser.
- Runs in your browser with your profile (your CV/profile data never goes to CI).

## 4. Scan heartbeat (`.github/workflows/scan-heartbeat.yml`)
GitHub silently skips scheduled workflows on a quiet repo. Measured 2026-12-15 on this repo:
only 5 scheduled runs in 66 hours, worst gap 21 h 36 m — the hourly `15 * * * *` "Job scan"
cron alone no longer guarantees a fresh feed.
- A **5-minute heartbeat** (`*/5 * * * *`, plus `workflow_dispatch` so you can test it now)
  checks `public/automation/jobs.json` on `main`: if `generatedAt` is within the last
  **55 minutes** it exits ("feed fresh, nothing to do"); otherwise it dispatches the
  **Job scan** workflow (`gh workflow run "Job scan" --ref main -f force_digest=false`).
- An unreadable, unparseable, missing or future-dated feed counts as **stale**, so a broken
  feed is never silent; a failed dispatch fails the heartbeat run so the breakage is visible.
- It skips while a Job scan run is already in progress or queued: the scan's own concurrency
  uses `cancel-in-progress: true`, so dispatching into a running scan would cancel it every
  5 minutes and the feed would never finish updating.
- A **manual** "Run workflow" on the Job scan still forces the digest (`--force`) by
  default — its `force_digest` input defaults to `true`, exactly as before. The heartbeat
  guards itself with `-f force_digest=false`: `gh workflow run` makes every dispatch look
  like `workflow_dispatch` to the scan, so without that flag a heartbeat dispatch after
  the day's first digest would re-send it every ~55 minutes. Scheduled runs have no
  inputs and never force either.

## Note on `docs/patches/workflows-notify-and-autodraft.patch`
That patch was the temporary CI wiring (it needed a token with the `workflow` scope).
It is **already applied and merged** — `git apply` now fails, so the file is kept only as history. Edit the workflows directly.
