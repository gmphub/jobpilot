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

## 4. Hourly scan clocks

The public feed normally refreshes on the hourly GitHub schedule. Its
five-minute heartbeat also runs after LinkedIn checks and selected deployments.
During the [December incident](https://github.com/gmphub/jobpilot/issues/467),
GitHub delayed multiple timers together. A [scheduled scan](https://github.com/gmphub/jobpilot/actions/runs/52671324259)
began at 03:29 UTC on 30 December. The next observed scan was a
[release push](https://github.com/gmphub/jobpilot/actions/runs/52692420540)
at 06:10 UTC. More GitHub timers alone cannot cover that failure.

Two independent clocks can request the same guarded workflow without a new
service or any browser minutes.

- The existing five-minute Cloudflare alarm can check at feed age 55 minutes.
  This requires an enabled installation and a separate credential described below.
- An optional Mac LaunchAgent can check at age 57 minutes. It ticks every minute
  while the user is logged in and the Mac is awake. It tolerates a sleeping or
  disconnected runner. A missed scan becomes due on wake.

The clocks read the current snapshot from main, even when a local checkout or
Pages cache is stale. They stop if reads fail, GitHub reports a pending or
active scan, or a request started less than five minutes ago. Each clock saves a
reservation before dispatch and rechecks GitHub after an ambiguous response.
The request always targets `job-scan.yml` on main with `check_freshness=true`
and `force_digest=false`. If two clocks race, workflow concurrency serializes
runs and each catch-up request rechecks the main snapshot before scanning.
An explicit manual run retains its own digest defaults. GitHub's built-in
heartbeat can request recovery for a corrupt, missing or future-dated feed.
The independent clocks hold on invalid evidence and report the failing stage.

### Mac setup and recovery

Run `scripts/install-scan-watch.command --check` from the trusted checkout in
the owner's session. The check is read-only and uses the existing GitHub CLI
login. A healthy response reports a fresh feed, a scan in progress, a short
cooldown or a due scan. Run `scripts/install-scan-watch.command --install` once
to enable the clock. This can start ordinary production scans when overdue.
It installs only two scripts under `~/Library/Application Support/JobPilot/ScanWatch/`.
No credentials are copied. For an update, remove the existing agent first.

Inspect `status.json` there and
`launchctl print gui/$(id -u)/io.github.gmphub.jobpilot.scan-watch`.
The status timestamps are Unix milliseconds. A fresh check sleeps until
`next` without rereading GitHub. Authentication or network trouble records
`snapshot-unavailable`, `runs-unavailable` or `dispatch-unavailable`.
Run the read-only check after restoring GitHub CLI access. To stop only this
clock, run `scripts/install-scan-watch.command --remove`. Its status and a
disabled copy of the plist are retained.

### Optional Cloudflare setup and recovery

Use a dedicated fine-grained GitHub token limited to this repository with
[Actions write](https://docs.github.com/en/rest/actions/workflows#create-a-workflow-dispatch-event)
and read access to the public snapshot. Store it in the repository Actions
secret `GH_SCAN_DISPATCH` before the normal gated daily Worker deployment.
Never reuse the feed publisher's token or a personal CLI session in the
Worker. Verify scope and expiration at issuance. A token prefix alone cannot
verify scope. Missing or unsupported credentials disable this extra clock.
No deployment, publication, mail or browser privileges are needed by the clock.

Read the authenticated daily Worker status field `scanClock` after an alarm.
Check `checked`, `generated`, `result`, `lastRequest` and `next`. A disabled
or expired token leaves the other clocks operational. Revoke a retired token,
remove or replace its secret and redeploy to clear the old binding. The scan
clock does not change application permissions, timers, quota or queue state.

### Verification

Run `node --test scripts/test-scan-watch.mjs`, `pnpm run test:linkedin`
and `pnpm run test:feed`. Fixtures cover late and concurrent timers, uncertain
dispatch, restart, wake, read failures, limited credentials, and a fake CLI.
For production verification, compare a real clock request with the corresponding
GitHub run, main snapshot, Pages and the signed-in feed after reload. A
`requested` result confirms dispatch acceptance only. A provider outage,
expired credential, prolonged queue or failed publication can still delay a
snapshot. No clock guarantees an exact 60-minute deadline.

## Note on `docs/patches/workflows-notify-and-autodraft.patch`
That patch was the temporary CI wiring (it needed a token with the `workflow` scope).
It is **already applied and merged** — `git apply` now fails, so the file is kept only as history. Edit the workflows directly.

## 5. Immediate LinkedIn alerts on ntfy

`linkedin-instant.yml` reads LinkedIn job-alert mail through the existing read-only Gmail integration every five minutes and after a published feed update. Delivery begins as soon as the check identifies a new matching posting. LinkedIn email delivery and GitHub scheduling can delay detection. The scan covers the same three-day Gmail window as the importer, excluding Spam and Trash. It does not crawl LinkedIn, run applications or change the feed.

The check uses JobPilot's target titles, remote rules and 40-point scan threshold. It labels uncertain country eligibility and skips explicit exclusions. Each notification includes the company, role, location and direct posting link. Only the ntfy job digest omits LinkedIn while this mode is active. Email, Telegram, health alerts and other jobs retain their existing settings.

### Activate once

1. Configure the existing Gmail secrets and set the Actions secret `LINKEDIN_NTFY_TOPIC` to the subscribed topic. Keep it private.
2. From a complete, trusted main checkout, set `START_UTC` to the desired activation timestamp in ISO 8601 format. Run `node --input-type=module -e "import {seed} from './scripts/linkedin-ledger.mjs'; seed(process.env.START_UTC)"`. This creates a separate `automation/linkedin-notifications` branch with fingerprints of existing LinkedIn posting IDs from both feed groups. It refuses to overwrite an existing ledger.
3. Set the repository variable `LINKEDIN_INSTANT` to `true`. Dispatch the workflow on main with `verify=true` to send a labelled installation check. Dispatch again and confirm that the second run sends nothing for the same input. A scheduled check never creates a test message.
4. An optional Mac fallback runs `node scripts/linkedin-heartbeat.mjs --watch /absolute/path/to/runner-status.json` with an authenticated GitHub CLI. It requests a check if five minutes have elapsed and none is in progress. Run one instance alongside the dedicated runner.
5. To disable, set the variable to `false` and stop the optional watcher. Keep the ledger for reactivation.

### Delivery and recovery

A posting keeps the same fingerprint across title edits, repeat emails and tracking links. A new LinkedIn posting ID counts as a separate opening. The workflow records a claim before publishing and saves acceptance before advancing. A conflicting Git update aborts the writer. Explicit rejections retry on subsequent scans. Uncertain outcomes are reconciled against ntfy history. A recent missing receipt can retry with the same sequence ID after two minutes if the cache check succeeds. Unresolved claims over an hour old require inspection and are never blindly replayed. A failed workflow reports aggregate counts without publishing email content, topic names or vacancy links to the Actions log.
