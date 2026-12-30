# LinkedIn job alerts → JobPilot feed

The hourly scan (`public/automation/scan.mjs`) can also read LinkedIn **job-alert emails** from a Gmail
mailbox and add those jobs to the same scored feed the app already reads. Issue #183 completed the OAuth setup;
the seven-day expiry applies only to grants issued in Testing. After publishing, authorize again and verify a fresh production token before switching the scheduled importer.

The public feed keeps the title, company, location, canonical `https://www.linkedin.com/jobs/view/<id>` link and any explicit Easy Apply hint. It excludes email bodies, senders and recipients. Job alerts lack a full job description, so scoring relies on the available details.

## Easy Apply labels

The importer adds the `LinkedIn Easy Apply` tag when a listing in the alert has an explicit English, Italian or Portuguese badge. It associates links by job ID and limits unlinked badges to the listing's own details. It merges evidence across plain text, HTML and repeat alerts for the same ID. A conflicting instruction to apply on the company website suppresses the tag.

An unmarked job has an unknown application method. A generic Apply button or a mention elsewhere in the email gives no confirmation. The tag records what the alert said. It does not confirm eligibility, current availability or submission. Check the listing on LinkedIn before applying.

## Prepared answers in Daily Review

Open **Automation → Daily Review → LinkedIn Easy Apply** in the signed-in workspace. A tagged match has a **Prepared answers** section. Expand it to see contact details, saved answers labelled by country, experience and the selected CV. Check the question before copying. The PDF is generated from verified profile content. Pasting a full description rechecks the match and enables relevant examples and a tailored PDF when enabled. Saved edits take priority.

[LinkedIn's saved answers](https://www.linkedin.com/help/linkedin/answer/a507694) can fill previously answered questions. Check the actual CV, any new questions and the final submission there. JobPilot follows [LinkedIn's automation restrictions](https://www.linkedin.com/help/linkedin/answer/a1341387). It cannot see the form or verify the final click. Record a submission only after LinkedIn confirms it.

The private worker checks recent tagged alerts from the last seven days during normal scheduled checks. It requires the enabled owner policy, current synced workspace, matching queue row, saved search settings, contact information and a verified CV. Explicitly excluded locations never qualify. An unclear location requires both records to agree and the user to have opted in to uncertain remote matches. Always check eligibility on the posting.

The preparation notice is separate from the new-vacancy alert and first automated receipt. Tap the notification to open the canonical job, or choose **My answers** to open the exact Daily Review card. The link carries only the posting ID. No personal details or attachments go to ntfy. If the role is already handled or no longer a match, the link reports it as unavailable. The worker reserves each posting once and suppresses other IDs for the same company and title for seven days. An ambiguous delivery stays reserved until the exact receipt appears. An explicit rate limit allows a later attempt.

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
