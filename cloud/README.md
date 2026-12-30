# JobPilot scheduled browser

GitHub handles the hourly feed and LinkedIn notifications. The existing alarm can also request an overdue scan with a separate [optional clock](../docs/notifications.md#optional-cloudflare-setup-and-recovery). Only an
enabled installation schedules work. A five-minute Durable Object alarm checks published history, the current user grant, the Firestore
queue and the first employer receipt. A change can start one disposable
browser. An idle check consumes no browser session. Only an exact employer
acknowledgement, matching queue record and persisted Pipeline card qualify
for the first ntfy notification. A SQLite claim prevents simultaneous sends.
An ambiguous response is reconciled using ntfy history.

The deployment checks the configured Cloudflare account against a private
SHA-256 fingerprint of the account verified as Workers Free in the dashboard.
Its binding reports four concurrent slots. A different limit, missing usage
meter or occupied browser prevents launch. JobPilot starts at most one
browser. Recheck the plan before changing the deployment target or tier. A durable UTC budget reserves 90
seconds before each launch against a 540-second daily ceiling. An interrupted
run forfeits its slot. A session closes after work, with a 65-second watchdog
and 10-second idle expiry. See [Browser Run limits](https://developers.cloudflare.com/browser-run/limits/).
The operator's logged-in Mac polls authenticated `POST /route` every minute
while awake. This check uses no browser session. It verifies the active grant,
the free binding, the provider meter and the durable budget. A full handoff
requires that another safe slot cannot fit. This can happen with up to 90
seconds left. A busy browser alone does not trigger a handoff. The desktop
keeps discovering jobs and reconciling receipts while in standby. It may
recover expired preparations in either mode.

A handoff lasts at most 100 seconds and ends by midnight UTC. The Mac passes
its deadline to `processNext`, which requires a compatible desk and rechecks
the deadline in the claim transaction. An application already claimed can
finish after the cutoff. The next cloud check is scheduled at the UTC day
boundary. Queued work survives sleep and the cloud revisits expired deferred
preparations on the next day. When neither browser is available, a listing
can still close before it is processed.

The private desk runs in a separate context from each application. It has
only a short-lived Firebase ID token. The browser never sees the refresh
token, notification destination or complete private answer envelope. A
trusted, isolated bridge handles canonical employer URLs. Unknown required
questions stay in review. Unsupported pages can be picked up on the Mac
after the preparation lease expires. Both runners use the same transaction
before submission. Reserved or uncertain submissions cannot be retried.
A desktop session and a scheduled run can coexist.

## Email without a browser

The scheduled actor can run an email pass before deciding whether it has browser time. It checks the current authorization, history and workspace version. A change to the queue, the workspace or the publication wakes the sender. A periodic full check also runs after an idle hour. One pass can send at most one application. A new job from the feed is saved before processing so that an interrupted run can still associate a receipt with it.

The Gmail credential and saved facts share the existing encrypted configuration. Use the private control connection with the deployed revision pinned. Never include a token in a URL, a log, a deployment variable or a GitHub workflow. Control requests use authenticated POST with redirects disabled.

| Command | Effect |
| --- | --- |
| `mail-connect` | Accepts the revision, a send-only sender, confirmed answers and existing desktop lock digests as `{revision,sender,answers,locks}`. Checks identity, permissions and the free installation. Requires cloud mail to be disabled. |
| `mail-check` | Reads the active scope and counts potential matches. Renders two sample PDFs in memory. Leaves the queue unchanged. |
| `mail-test` | With the owner's permission and a check from the last 15 minutes, schedules a single fixed self-addressed message for this installation. A repeated request cannot reset a pending or previous attempt. |
| `mail-on` | Requires the same recent check. Activate after the [desktop handoff](../docs/application-email.md) and review any existing reservations first. |
| `status` | Includes aggregate mail status and test result. Never returns the documents, recipient, Gmail credentials or saved answers. |
| `mail-off` | Stops future email passes. Preserves locks and leaves web applications independent. |

The browser clients and email sender reserve the same posting in Firestore. A second reservation compares normalized employer and role across sites. This can hold a separate opening with the same title when email is involved. A confirmed Gmail send requires a message ID and SENT label. A lost response stays locked. If Pipeline sync fails after confirmation, the next pass restores the receipt without sending again. A self-test has no application record and cannot trigger the first-application alert.

The release runs `cloud/test-mail-store.mts` and `cloud/test-mail-flow.mts` separately in fresh Firestore emulators, plus `node cloud/test-mail-scheduler.mjs` with fake network responses. These tests use no live credentials.

## Validation and release

Install the regular project dependencies and Chromium, then run

```sh
npm ci --prefix cloud --ignore-scripts
node cloud/build-desk.mjs
node --test cloud/test-schedule.mjs cloud/notice/test-first.mjs
pnpm exec tsx scripts/test-cloud-bridge.mts
pnpm exec tsx cloud/test-run.mts
firebase emulators:exec --only firestore --project demo-jobpilot "pnpm exec tsx cloud/test-desk.mts"
npx --yes wrangler@4.151.3 deploy --config cloud/wrangler.toml --minify --dry-run
```

Dispatch the daily Worker workflow only on tested main. A fresh installation
is disabled. Keep the control secret in a private credential store. It
protects the operator endpoints and encrypts the stored configuration.
The private operator verifies the revision and free binding, installs a
dedicated scoped session once, runs a non-submitting browser probe, then
enables scheduling. Verify the next scheduled alarm, a subsequent check timestamp and the queue
state. Pausing the worker cancels its alarm. A failed quota check cannot schedule work.
Never commit user configuration or include it in workflow inputs.
Use the normal JobPilot pause control to suspend applications everywhere.
Pausing only the Worker leaves the desktop runner independent.
