# Notifications and auto-drafting

## 1. Daily digest of NEW matches (CI, `public/automation/notify.mjs`)
- Runs after every hourly scan but sends **once a day** (default 07:00 UTC; `DIGEST_HOUR_UTC`).
- Lists only jobs that are **new versus the published feed from ~24h ago** and score at least `NOTIFY_MIN_SCORE` (default 60).
  Nothing new = nothing sent. A manual "Run workflow" always sends (`--force`).
- Applies an Italy-eligibility gate that is never looser than the app's own rule (enforced by `scripts/test-notify.mts`).
  LinkedIn alert jobs have no description, so they only count when their location says worldwide / Europe / Italy **and** the remote check passes.
- Channels (any, all optional): **Telegram** and/or **ntfy**; an SMTP email still works and now only sends the daily digest.

### Telegram setup (2 minutes)
1. In Telegram, talk to **@BotFather** → `/newbot` → copy the bot token.
2. Send any message to your new bot, then open `https://api.telegram.org/bot<TOKEN>/getUpdates` and copy `chat.id`.
3. `gh secret set TELEGRAM_BOT_TOKEN` and `gh secret set TELEGRAM_CHAT_ID` (paste when prompted; never in chat or files).

### ntfy (no account)
`gh secret set NTFY_TOPIC` with a **long random** topic (topics are not authenticated: anyone who knows it can read it). Subscribe in the ntfy app.

### Optional variables (`gh variable set NAME --body VALUE`)
| Variable | Default | Meaning |
| --- | --- | --- |
| `NOTIFY_MIN_SCORE` | 60 | Minimum score to announce |
| `DIGEST_HOUR_UTC` | 7 | Hour (UTC) of the daily digest |
| `GMAIL_TOKEN_MINTED_ON` | – | `YYYY-MM-DD` the Gmail refresh token was minted; enables expiry reminders |

## 2. LinkedIn Gmail token expiry
While the Google OAuth app is in *Testing*, refresh tokens last 7 days.
- Set `GMAIL_TOKEN_MINTED_ON` every time you re-mint: `gh variable set GMAIL_TOKEN_MINTED_ON --body "$(date +%F)"`.
- **2 days before expiry** you get a Telegram/ntfy message and a GitHub issue labelled `token-expiry` (GitHub emails you).
- If Google rejects the token (`invalid_grant`) the alert becomes **expired** (high priority).
- The issue closes itself on the first scan that sees a healthy token. Alerts go out at the daily digest hour, not hourly.
- Re-mint: `node scripts/gmail-refresh-token.mjs` → `gh secret set GMAIL_REFRESH_TOKEN` → set the variable above.

## 3. Auto-drafted cover letters (in the app)
After every scan the app writes a **first-draft cover letter** for strong matches, so it is ready when you open the job.
- Only jobs scoring ≥ 70 (Settings → "Auto-draft cover letters"; `autoDraftMinScore` to change), still `new`/`saved`.
- Only jobs with a **real description**. LinkedIn alert jobs have none, so they are skipped until you open them.
- **Never overwrites** a letter you wrote or edited, never changes the pipeline status, never submits anything.
  The timeline shows "Cover letter auto-drafted (review before use)". Max 5 per scan.
- Runs in your browser with your profile (your CV/profile data never goes to CI).

## Applying the workflow changes
Editing `.github/workflows/*` needs a token with the `workflow` scope, so the CI wiring ships as a patch:
`git apply docs/patches/workflows-notify-and-autodraft.patch` (or paste the hunks by hand), commit, push.
It replaces the hourly ntfy blast with `notify.mjs`, adds the previous-snapshot and token-issue steps, gates the email on the daily digest, and adds the two new tests to quality gates.
