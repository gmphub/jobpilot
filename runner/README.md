# JobPilot application runner (desktop)

The preparation command `pnpm apply` opens an ATS application page in **your own browser profile**, injects
the same autofill program as the JobPilot bookmarklet, attaches the CV you pick, prints a
filled/missing report and **stops before Submit**. You review the form and submit yourself.

The runner uses its own persistent Chrome/Edge profile directory, which may contain browser-managed credentials and session cookies. In supervised mode you click Submit yourself. In interactive mode, `--allow-submit` offers a typed `submit` command that clicks it after review.

## Send one selected application

Run `pnpm run selected` with Edge and the project dependencies installed. Set `JOBPILOT_PROFILE` to an existing **dedicated runner** profile if you use one. Never point it at your everyday browser. Sign into JobPilot in the window marked **Submission runner connected**. Use only sites that permit this workflow.

1. Open a job's Application Assistant. A direct LinkedIn jobs/view, Lever, Greenhouse or Ashby posting is required. Check the company, role, CV filename and contact information.
2. Confirm the candidate fields and required checks. Saving, opening a form and approving preparation cannot trigger submission.
3. **Select & submit** authorizes exactly one send. Keep the JobPilot page open. The runner opens the employer form and proceeds as soon as the requirements are satisfied. On LinkedIn it advances English Easy Apply dialogs and checks the final review. On the other sites it watches for a supported form with the matching attached résumé. Open the application section if necessary. It can attach a selected PDF up to 10 MiB to an unambiguous résumé input. Complete required questions yourself. Never press Submit in parallel. There is no final approval prompt.
4. Closing the form before sending stops preparation. The runner waits up to ten minutes. A different posting, login wall, interview, missing data, changed CV or ambiguous control can prevent sending. Rise remains deferred.
5. The runner reserves the posting on disk before clicking. A fresh confirmation within 30 seconds moves the job to Applied and adds a follow-up. Uncertain attempts remain locked. Check the employer record manually. Never delete the profile to force a retry. The local receipts folder contains private job references and evidence. Reloading can read receipts but cannot replay a send.

Test with `pnpm exec tsx scripts/test-selected.mts`. Browser requests are intercepted in an isolated profile. No real application is sent.

## Requirements

- Node 20+ and the repo dependencies (`pnpm install` at the repo root).
- Google Chrome installed (default `--channel chrome`), or Microsoft Edge (`--channel msedge`).
- To use Playwright's own browser instead: `npx playwright install chromium`, then `--channel chromium`.

## Usage

```bash
# 1. Export your JobPilot backup JSON (Settings → Backup → Export) to a file.
# 2. Run against a job URL:
pnpm apply --url "https://job-boards.greenhouse.io/..." --backup ~/jobpilot-backup.json

# Or let the backup resolve the URL from a job id:
pnpm apply --job scheduled:jobicy:168154 --backup ~/jobpilot-backup.json --cv master

# Send a specific local PDF instead of the backup's CV bytes:
pnpm apply --url "..." --backup ~/backup.json --cv /path/to/cv.pdf

# Answer select/radio questions from a file and click Next until the review page:
pnpm apply --url "..." --backup ~/backup.json --answers runner/answers.example.json --auto-next

# Use a prepared JobPilot draft: approved answers + cover letter, URL resolved from its job:
pnpm apply --draft <draftId|jobId> --backup ~/jobpilot-backup.json --cv master

# Send the application: only after you reviewed it, and only by typing `submit` at the prompt:
pnpm apply --job <job-id> --backup ~/backup.json --auto-next --allow-submit --outcome ~/outcome.json --outcome-backup ~/updated-backup.json

# Validate inputs without opening a browser:
pnpm apply --url "..." --backup ~/backup.json --dry-run
```

Login walls: if the page is a sign-in/registration gate, the runner stops and asks you to sign in in the opened browser window, then press Enter to reload. Your session stays in the profile, so the next run is already signed in. Browser-managed session data remains in the runner profile.

Site registry: every run records host, last result, last CV and the date in `sites.json` inside the profile directory (no passwords). Add a note with `--note "account: ..."` and print the registry with `--sites`.

Useful options: `--profile runner/profile.example.json` (override name/email/phone/location/linkedin/portfolio),
`--draft <id|jobId>` (answers and cover letter from a prepared draft; answers needing approval are skipped unless approved),
`--answers <json>` (explicit answers; they win over the draft), `--auto-next` (click Next/Continue and refill
until the review page), `--allow-submit` (offers the `submit` prompt on the review page), `--outcome <json>`
(writes the submission result), `--outcome-backup <json>` (writes a copy of the backup with the draft marked confirmed/uncertain; only a confirmed outcome marks the job applied). Supply `--job` or `--draft` matching the backup. Other options: `--profile-dir <dir>` (default `~/.cache/jobpilot-playwright`), `--headless`.

## Sending (two gates)

`--allow-submit` only *offers* it: on the review page the prompt becomes `submit = send application`, and the
Submit button is clicked only if you type `submit`. After clicking, the runner detects the confirmation text
(e.g. "Thank you for applying", "application was received"). If it sees none, the outcome is
`submission-uncertain`, it writes that to `--outcome`, and it never retries automatically. Review the ATS or
your email before doing anything else.

First run: sign in to the ATS in the opened browser window if needed, then press Enter in the terminal
to refill the current step. On multi-step forms: fill, click Next yourself, press Enter to refill,
repeat. Type `s` + Enter to close the browser.

## What comes from where

- Fields: the backup's `profile` (merged with `--profile`), mapped to name, email, phone, location, LinkedIn, portfolio.
- CV: `--cv` as a local PDF path wins; otherwise the matching CV asset from the backup
  (`id`, `label`, `fileName` or `master`), using its local `localDataUrl` bytes. Cloud-only CVs need `--cv <path>`.
- URL: `--url`, or the `url` of the job matching `--job` in the backup.

## Limitations (v1)

- Fills every frame of the page (top document, same-origin and cross-origin iframes), and attaches the cover letter as a .txt file when the ATS has a cover-letter file input.
- Selects, radio groups, comboboxes and `input[type=date]` are filled only from `--answers`; everything
  unanswered is listed with its options. Ambiguous dates (e.g. 03/04/2027) are reported, never guessed.
- `--auto-next` is heuristic: it stops when it sees a Submit button or no Next button. Review the page it stops on.
- CAPTCHA, login expiry and account creation always stop and wait for you.
- No automatic submit: the final click needs `--allow-submit` plus a typed `submit`.

## Files

- `runner/apply.mts` — CLI (launch, inject, report, wait).
- `runner/input.mts` — pure helpers (field mapping, CV selection, data-URL parsing, base64).
- `runner/extras.mts` — select/radio pass (fill from explicit answers, report the rest).
- `runner/match.mts` / `runner/ats.mts` / `runner/widgets.mts` — question matching, per-ATS submit/next signals, combobox/date filling.
- `runner/sites.mts` — local per-site registry (no credentials).
- `runner/draft.mts` / `runner/confirm.mts` / `runner/outcome.mts` — draft lookup, approved-answer selection, cover letter, confirmation detection and write-back.
- `runner/profile.example.json` / `runner/answers.example.json` — example override files.
- `scripts/test-apply-runner.mts` — unit checks for the helpers.

## Safe backup restore

Export a fresh JobPilot backup immediately before the run. Restore replaces workspace collections, so export another backup before restoring and review any changes made since the original export. A backup output requires `--job` or `--draft` matching a job in that backup. In supervised mode, confirmation detection requires a user click on a recognized final submission control; if the site uses a different control or Enter to submit, verify and record the result manually.

### Checking a supervised run

Watch the terminal for the current stage and Next clicks. A trusted click comes from browser input outside the runner's marked action. A runner click uses Playwright pointer input. A scripted click comes from page code. These labels describe input events and do not prove who performed them or that the site accepted them.

The runner waits for a stable change in the route, headings, step number or field layout. If nothing changes within six seconds it prints the visible invalid-field count and leaves that step for manual review. Check the browser for validation messages. Interview detection is heuristic and pauses subsequent fills and advancement on recognized interview pages. Resume manually after the interview. Supervision ends after 30 minutes or when the window closes. A new process is required to pick up code changes. No progress event marks a job submitted.

While supervising, the terminal reports changes to Next availability (enabled, disabled, absent or ambiguous) and the count of visible invalid controls. This count covers native validation and aria-invalid. A site may show additional errors in custom text. The runner stops at a visible final submission control, including a disabled one.

### Review navigation
A single enabled Review button can advance to the final page. Its visible and accessible labels must agree and it cannot be a form submission control. An open application dialog limits navigation to that dialog. LinkedIn job results require a dialog so pagination cannot be mistaken for an application step. A visible submission control or final review heading stops auto-advance. A review page does not confirm submission.

Sign in directly in the separate runner browser. Reuse the same channel and profile directory after closing that window. Never copy cookies from your personal profile or put passwords or one-time codes in answer files.
