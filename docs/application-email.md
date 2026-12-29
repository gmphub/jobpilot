# Application email

With automatic submission and cloud email enabled, JobPilot can send an eligible application through Gmail while the Mac is asleep or switched off. The sender checks new matches against the same application settings, eligibility rules and submission history as the Mac. It works independently of the browser budget. The LinkedIn alert importer keeps its own inbox connection.

## Connect a sender

Use a Google Desktop OAuth client with the Gmail API enabled. Keep the downloaded file outside the repository. From the checkout, substitute the application profile email address and paths in this command.

```sh
node scripts/connect-application-email.mjs \
  --client "$HOME/Downloads/desktop-client.json" \
  --email applicant@example.org \
  --out "$HOME/.config/jobpilot/application-gmail.json"
```

Sign in to the account on the application profile. Check that the permissions cover email identity and sending only. The helper creates an owner-only file and sends no message. The Mac looks for `JOBPILOT_MAIL_FILE` or `application-gmail.json` beside `JOBPILOT_ANSWER_FILE`. Keep that folder private. Preserve the role lock files when reconnecting. Never put credentials into the workspace, extension, logs or GitHub. If Google expires the connection, reconnect the sender and update the private cloud configuration.

## Move sending to Cloudflare

1. Pause automatic applications in Automation. Check any reserved or uncertain sends against Gmail Sent before switching. Keep the existing queue and application history.
2. Follow the [private Cloudflare setup](../cloud/README.md) to configure the send-only connection and saved answers. Keep credentials and answers encrypted and separate from the cloud browser. A delivery test, when authorized, sends a labeled message only to the sender's own address. It creates no application.
3. Update the Mac runner and reload the JobPilot page. Start the runner with `JOBPILOT_CLOUD_MAIL=1` or create an empty file named `cloud-mail.enabled` beside the explicitly configured `JOBPILOT_ANSWER_FILE`. For the file option, use the same path the running Mac service uses.

   ```sh
   [ -n "$JOBPILOT_ANSWER_FILE" ] && touch "$(dirname "$JOBPILOT_ANSWER_FILE")/cloud-mail.enabled"
   ```

4. Resume automatic applications under the intended profile and settings. The Mac still discovers matches, handles web forms when allowed and reconciles confirmed receipts. It leaves email to Cloudflare. The marker is checked at each poll. An older page without support for this split will make no new claims until reloaded.

The marker changes the Mac's behavior only. If cloud sending is unavailable, the Mac stays in forms-only mode. To switch back, pause automatic applications, check outstanding receipts and disable cloud sending first. Then remove the marker and unset `JOBPILOT_CLOUD_MAIL` on the Mac. Restart the runner if its environment changed. Keep existing reservations in both places.

## What gets sent

- A vacancy must explicitly ask for applications by email and have no verified application form. JobPilot uses one address from the application instructions on a matching employer domain or one verified for that vacancy.
- A CV request can include a verified tailored PDF. A joint request for a CV and cover letter includes both documents.
- Recognized requests for a work sample, design critique and weekly availability at two monthly GBP budgets get a text-only reply. Only the matching saved answers are reused.
- An unverified or missing recipient goes to Daily Review. Check the original listing before answering. Conflicting instructions or unsupported materials stay on hold.
- A required application-only declaration on a supported Teamtailor form appears as a separate review question. It binds the vacancy, form, wording and policy link. Answer Yes only after reading the policy and agreeing. Changes require new review.

## Verify a send

JobPilot checks the sender's identity and permissions, then reserves a single attempt. Gmail must return a message ID and the SENT label before an application moves to Pipeline. This confirms dispatch. Employer receipt and an interview are separate outcomes. Daily Review answers count as assisted.

If confirmation is lost, check Sent before taking any action. JobPilot will not repeat an ambiguous dispatch. Pause automatic applications in Automation to stop new attempts. Revoke the dedicated app in your Google account to disconnect it. This does not recall messages already sent.

## Release verification on 29 December 2026

The earlier sender needed a running Mac. [Change #579](https://github.com/gmphub/jobpilot/pull/579) moved email to the existing scheduled Cloudflare installation and split desktop claims by channel. A replay against a copy of the compact workspace also exposed missing timelines in older records. The duplicate check now handles them.

- [Pull request checks](https://github.com/gmphub/jobpilot/actions/runs/52525336902) and [merged build checks](https://github.com/gmphub/jobpilot/actions/runs/52526529846) passed for the release merged as `dda4cd1`. Local tests covered simultaneous desktop and cloud claims, duplicated listings, changed job IDs, a paused grant, lost Gmail responses and interrupted receipt writes. A local Worker simulation generated both attachments and recorded one application from two mirrors.
- The [deployed scheduler](https://github.com/gmphub/jobpilot/actions/runs/52527839544) verified the free installation, send-only sender, private answers, CV and cover letter generation. One authorized self-test ran from an alarm and appeared once in the signed-in inbox. The application queue and Pipeline records were unchanged. The browser usage meter did not increase.
- The desktop runner loaded the published forms-only client and returned to standby. Cloud mail then completed a scheduled scan with no eligible email vacancies. The test did not require a live employer or create an application receipt. Duplicate and recovery tests used simulated delivery. A real unattended application still needs its own confirmed dispatch and matching Pipeline entry before the first-application notification can fire.
