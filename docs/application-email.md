# Application mail on the Mac

The LinkedIn importer reads inbound alerts. It has no part in sending job applications. Keep its credentials and workflow unchanged.

When automatic submission is enabled, a matching new vacancy with explicit email instructions and no verified form can go to the Mac. The cloud leaves that preparation for the desktop runner. The Mac must be awake and online to send. JobPilot stops when the sender is missing, the vacancy changes, or the account no longer matches.

## Connect a sender

Use a dedicated Google Desktop OAuth client with the Gmail API enabled. Keep the downloaded client file outside the repository. Use a private folder owned by your account. On a Mac with Node installed, run the following from the checkout, substituting the application profile email address and actual paths.

```sh
node scripts/connect-application-email.mjs \
  --client "$HOME/Downloads/desktop-client.json" \
  --email applicant@example.org \
  --out "$HOME/.config/jobpilot/application-gmail.json"
```

Sign in to the same account as the application profile. Check that the requested permissions cover email identity and sending only. The helper creates a new owner-only file and sends no message. The runner reads the file set in JOBPILOT_MAIL_FILE or application-gmail.json beside JOBPILOT_ANSWER_FILE. Keep the private folder and the per-role lock files when reconnecting. Never put credentials into the workspace, extension, GitHub or cloud runner. Reauthorize a test-mode connection if Google expires it.

## What gets sent

- An explicit CV request can include a verified tailored PDF. A joint request for a CV and cover letter includes both documents.
- Recognized requests for a work sample, design critique and weekly availability at two monthly GBP budgets get a text-only reply. Only the matching saved answers are reused.
- JobPilot uses one address from the application instructions on a matching employer domain or one verified for that vacancy. A missing or unverified recipient goes to Daily Review. Check the original listing before answering. Instructions that conflict or require unsupported materials remain on hold.
- A required application-only declaration on a supported Teamtailor form appears as a separate review question. It binds the vacancy, form, wording and policy link. Answer Yes only after reading the policy and agreeing. Changes require new review.

After sender identity and permissions are checked, a one-time reservation precedes sending. Gmail must return a message ID and the SENT label before the application can move into Pipeline. This proves dispatch only. Daily Review answers count as assisted. If confirmation is lost, check Sent before taking any action. JobPilot will not repeat an ambiguous dispatch.

Pause automatic applications in Automation to stop new attempts. Revoke the dedicated app in your Google account to disconnect it. This does not recall messages already sent.
