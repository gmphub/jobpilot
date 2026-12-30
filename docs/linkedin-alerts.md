# LinkedIn job alerts → JobPilot feed

The hourly scan (`public/automation/scan.mjs`) can also read LinkedIn **job-alert emails** from a Gmail
mailbox and add those jobs to the same scored feed the app already reads. Issue #183 completed the OAuth setup;
the seven-day expiry applies only to grants issued in Testing. After publishing, authorize again and verify a fresh production token before switching the scheduled importer.

The public feed keeps the title, company, location, canonical `https://www.linkedin.com/jobs/view/<id>` link and any explicit Easy Apply hint. It excludes email bodies, senders and recipients. Job alerts lack a full job description, so scoring relies on the available details.

## Easy Apply labels

The importer adds the `LinkedIn Easy Apply` tag when a listing in the alert has an explicit English, Italian or Portuguese badge. It associates links by job ID and limits unlinked badges to the listing's own details. It merges evidence across plain text, HTML and repeat alerts for the same ID. A conflicting instruction to apply on the company website suppresses the tag.

An unmarked job has an unknown application method. A generic Apply button or a mention elsewhere in the email gives no confirmation. The tag records what the alert said. It does not confirm eligibility, current availability or submission. Check the listing on LinkedIn before applying.

## One-time setup

1. **Google Cloud → Google Auth Platform**
   - *Audience*: add `profgmpintus@gmail.com` and `gmpintus@gmail.com` as **Test users**.
   - *Data access*: add scope `.../auth/gmail.readonly` (read-only is all the importer needs).
   - **Refresh-token lifetime:** while the app is in *Testing*, Google expires refresh tokens after **7 days**
     (the importer then fails with `invalid_grant`). For a permanent setup, move the app to **In production**
     (it stays "unverified" with a warning screen, which is fine for your own account).
2. **Credentials → Create credentials → OAuth client ID → type "Desktop app"**. Desktop clients accept any
   loopback port (a Web client cannot, which is the likely second error after the 403 in #183).
3. Mint a token (opens nothing; prints a URL):
   ```bash
   GMAIL_CLIENT_ID=... GMAIL_CLIENT_SECRET=... node scripts/gmail-refresh-token.mjs
   ```
   Sign in as the mailbox that **receives** the LinkedIn alerts, approve read-only access, copy the printed token.
4. Store three repository secrets: `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`
   (`gh secret set NAME`). Without them the importer is skipped silently.
5. Dry run locally to check the parsing against your real emails:
   ```bash
   GMAIL_CLIENT_ID=... GMAIL_CLIENT_SECRET=... GMAIL_REFRESH_TOKEN=... node public/automation/linkedin-alerts.mjs --dry-run
   ```
   Each line is `title | company | location | url`. If titles/companies look wrong, paste a real alert email
   (redacted) into `scripts/test-linkedin-alerts.mts` as a fixture and adjust the parser in `linkedin-alerts.mjs`.

## Tuning

| Variable | Default | Meaning |
| --- | --- | --- |
| `GMAIL_ALERT_QUERY` | `LinkedIn job alerts from the last 3 days` | Gmail search used to find alert emails — **local runs only**; the workflows do not forward it |
| `GMAIL_ALERT_DAYS` | `3` | Lookback when the default query is used (max 30) |

The default search accepts `jobalerts-noreply@linkedin.com` with any subject, including just a role and company.
For other LinkedIn senders, the subject must contain “job alert”, “job recommendations”, “vagas” or
“oportunidades de emprego”. The importer also checks the sender domain before reading job links.

## Safety notes
- The token is read-only (`gmail.readonly`): it cannot send, modify or delete mail.
- The importer only calls the Gmail `messages.list` / `messages.get` and Google token endpoints.
- Failures never block the other sources; they appear under "Source errors" in the digest.

## Token expiry reminders
For a verified production grant, set `gh variable set GMAIL_OAUTH_MODE --body production`. This disables calendar warnings while keeping live rejection and importer errors. For Testing, remove that variable and run `gh variable set GMAIL_TOKEN_MINTED_ON --body "$(date +%F)"` so the scan can warn you 2 days before the 7-day expiry. See `docs/notifications.md`.
