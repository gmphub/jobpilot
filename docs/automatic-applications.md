# Automatic applications

Automatic submission starts off. Single-job Apply still stops at the final button. An approved batch still requires its original exact approval. A separate permission controls the dedicated runner.

## Run on a Mac

1. Install the project with Node 22 and `pnpm install --frozen-lockfile`. Run `pnpm exec playwright install chromium`. Install Ollama with `ollama pull qwen3:4b` for local professional answers. Deterministic fields and review work without a model.
2. Open `runner/start-agent.command` or start Ollama and run `pnpm agent`. Use the separate Chromium profile the command opens. The runner loads its own unpacked extension. Keep your everyday extension and browser unchanged. The extension has broad HTTPS host permission to support unfamiliar forms. It injects only into the task tab selected by the runner. Do not install it in a personal profile.
3. Sign in to JobPilot and open **Automation**. Check the applicant, search terms, target titles, score, enabled sources, location, active CVs and standing answers. Verify contact details and country-specific permissions. A separate checkbox and **Enable automatic submission** authorize live applications. Enabling also authorizes entering personal information before Submit, since employers can save partial forms.
4. To stop, use **Pause automatic applications** from either authorized account. Confirm that the status reads Paused. Closing the dedicated browser stops that process only. Revocation cannot recall writes already made or a click already in flight.

Keep the Mac awake, signed in and connected. This runner uses its own profile at `~/.cache/jobpilot-agent` by default. Never point it at a personal browser profile. A future host can run the same process with its own sign-in. Do not transfer browser cookies. No server, login item or cloud billing is provisioned by this feature.

## Selection and evidence

The runner uses new employment matches from the active sources and the minimum score. Unknown geography follows the visibility preference. Before any applicant details are shared, an unresolved location goes to Daily Review. Confirm the location for that exact vacancy and its current posting. Explicit exclusions still apply. Existing applications, discarded entries, saved pipeline jobs, manual drafts, active batch work, explicit exclusions and Rise are protected. New roles start at activation. Resuming the same scope includes qualifying roles seen while paused. If scope or account changes, pause and review the new scope before enabling it. Old attempts stay in history.

The browser polls the queue while awake. Full discovery runs roughly every 30 minutes. The desk checks published history every five minutes between scans. Pages publishes a separate history of up to seven days of validated public feed snapshots, limited to 256 revisions within the deployment checkout. Closed listings and jobs a scanner never saw can be missed. The queue is private. Feed fields never include private profile information or application answers.

JobPilot checks employer identity separately from interpreting form fields. Trusted direct links can proceed. An unverified destination requires you to check that exact link before sharing data. Recognition is conservative. Conflicting identities, unrecognized controls, embedded applications, cross-site redirects, logins, challenges, personal declarations and assessments stop that vacancy. A changed form is read again. Do not use a confirmation for a listing aggregator as permission to disclose personal information.

A verified profile and matching CV are required. The runner checks actual PDF bytes and treats a required letter as a separate attachment or text field. Optional letters stay blank. For required letters, the local model may select examples from the verified CV. If unavailable, the letter uses the existing job-specific ranking. Ollama can select relevant statements from saved experience. Only supported facts can be used. Ambiguous years, credentials and other missing mandatory answers enter **Daily Review**. The private list on Automation shows the form step and prioritizes vacancies with a recognizable closing date in the description. Unknown dates follow in discovery order. Answer once for that vacancy and use **Save answers and resume**. Reopening checks the question, options and page again. No daily email is sent.

## LinkedIn alerts and duplicate prevention

Fresh matching alert email can request a feed refresh independently of notification delivery. This uses the regular scan with the digest override off. Publication does not dispatch a second scan. The scheduled scan remains the fallback if a scan is already running or mail arrives late.

The scanner checks public Ashby, Lever and Greenhouse boards for exact, unique matches. A bounded group of employers rotates hourly. Ambiguous results or unavailable boards leave the original alert unresolved. A later verified destination can complete a new alert without overwriting an owner's saved link. The desk uses the employer requisition ID across regional copies and checks existing Pipeline records before opening a form. A submission reservation survives a restart. Missing confirmation leaves the attempt locked for receipt review.

## Optional private answers

Set `JOBPILOT_ANSWER_FILE` in the dedicated runner process to an absolute path outside the repository. On macOS and Linux, use a private directory and a single regular file owned by the runner user with mode `0600`. Keep the file off the public feed and out of shared folders. The file is local plaintext. Its four JSON keys are `version` (1), `email` (the applicant's profile address), `confirmedAt` (UTC ISO timestamp) and `answers` (a subset of the typed facts in `runner/confirmedAnswers.mts`). See `scripts/test-agent-reuse.mts` for synthetic examples. Reconfirm after a change or one year. Invalid, stale or mismatched files are ignored.

Only required fields with a recognized meaning can reuse a saved fact. Work permission and sponsorship depend on the jurisdiction. A reason for applying stays with its original job. A required yes/no question limited to processing this application can use an explicit answer in Daily Review for the exact question and vacancy. General consents, declarations and interview terms are never inferred from another application.

## Optional cloud drafting

Default operation needs no cloud AI account. Cloud fallback requires a separately approved provider, model, key and scope in the dedicated runner's environment. Only enable it after reviewing data handling. `JOBPILOT_CLOUD_PROVIDER=openai`, `JOBPILOT_CLOUD_MODEL`, `JOBPILOT_OPENAI_API_KEY` and `JOBPILOT_CLOUD_SCOPE=professional-question-and-redacted-evidence` must all be set. Keep keys out of Git, the web app, shell history and screenshots. Approved fallback sends the professional question and selected evidence snippets to the provider when local selection fails. Excerpts may still contain professional details. Disable fallback by unsetting the scope and restarting. Existing Firebase sync and employer form traffic are independent of AI settings.

## Reading the evidence

Dashboard and Job Feed use the same available roles for the same filters. An empty list can mean existing decisions or active work already account for the matches. Check Automation, Daily Review and the individual source counts before interpreting zero as an empty scan. A source may return zero records successfully. A failed source or an invalid snapshot must remain visible as an error. A working adapter does not prove that the linked employer form is reachable.

Applications and Pipeline share the Applied total. Manual records stay manual. A Gmail message ID records acceptance by Gmail. Delivery and a reply from an employer require separate evidence. A contradictory receipt, an unidentified thank-you page or an interrupted send requires reconciliation, even when the form has disappeared. Never clear a pending lock just to retry.

For supervised preparation the owner makes the final click. Batch approval covers only the exact manifest. Check the job, employer destination, approved answers, declarations, location evidence, original PDF, tailored PDF and letter again after any changes. Legacy cloud files with no original checksum need verification against the source PDF before batch use. In the CV library, choose **Compare original PDF locally** for that record. Only a byte match can establish the checksum. The selected original stays on your device. A matching filename does not prove a saved attachment is the approved file. A missing method or unsupported form can require manual review.

## Recovery and release

Only one runner can reserve a send per applicant and employer vacancy. No automatic retry follows a reserved or uncertain outcome. Check receipts with the employer independently. A verified receipt updates Pipeline. A manual record stays distinct from a confirmed automatic attempt. Do not delete the reservation to try again. A separate owner-approved batch may replace its own previous batch reservation only after the owner has explicitly verified non-submission for that receipt. It cannot replace an automatic submission.

Deploy the reviewed Firestore rules before the new client. Existing batches also check for automatic attempts. All authorized devices should refresh to the new client before first activation. Use a single version of the desktop runner. To roll back, first pause, stop all runners and reconcile outstanding attempts. Retain the queue records and rules while the client is reverted. Never roll back application history.

Run `pnpm test`, `pnpm run test:firebase` (Firebase CLI and Java 21+) and optionally `JOBPILOT_TEST_OLLAMA=1 pnpm exec tsx scripts/test-agent-answers.mts`. Browser tests use synthetic jobs. The full integration test routes all employer requests into a fixture and uses only the loopback Firestore emulator. Test successes do not establish coverage for every employer website.

Release the desk and matching runner bridge together. An old bridge cannot provide form-method evidence. Keep existing grants, receipt files and reservations intact. Reload the installed client and check the new worker before opening a batch. If a rollback is required, restore compatible application and runner versions together, retain the latest valid data snapshot and reconcile uncertain attempts before resuming.
