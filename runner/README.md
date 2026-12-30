# JobPilot application runner (desktop)

The one-job preparation command `pnpm apply` opens an ATS application page in **your own browser profile**, injects
the same autofill program as the JobPilot bookmarklet, attaches the CV you pick, prints a
filled/missing report and **stops before Submit**. Separately, the desktop Runner polls the authenticated workspace for owner-approved immutable batches and executes only their complete, eligible items after re-verifying the owner and SHA-256 manifest.

The runner uses its own persistent Chrome/Edge profile directory, which may contain browser-managed credentials and session cookies. In one-job mode, the final Submit is yours. In batch mode, one explicit owner approval authorizes the exact immutable manifest; the Runner independently verifies the owner, manifest digest, posting snapshot and document hashes before it clicks the final Submit for eligible items only. No unapproved batch can execute.

## One window: sign in, then run (the default)

You work in **one** window, and one double-click is the whole flow: `runner/jobpilot-apply.command`
(macOS/Linux) or `runner/jobpilot-apply.cmd` (Windows).

- No browser listening on the debugging port (9222 by default)? The launcher opens Edge with that
  port on the runner's profile directory (`~/.cache/jobpilot-playwright`) and the JobPilot tab — the
  window to sign in to — and then starts the runner attached to it.
- If a browser is already listening on the port, the runner attaches to it. If attaching fails
  (a stalled CDP handshake or timeout), it reports a bounded explicit error and never launches a
  second context on the same profile. When nothing listens, the runner opens its own bounded
  window using the configured channel (`msedge` by default); that own-window launch failure also
  reports explicitly.

Either way the launcher prints one line naming the mode:

```
JobPilot runner: attached to your Edge window on port 9222.
```

and if no attachable window could be opened it reports the bounded failure instead of retrying the
same profile unboundedly. Sign in to Google **in that window**. The runner **attaches to it** over CDP instead of
launching a browser of its own: it reuses the JobPilot tab you already have open and opens every
employer form as a new tab in the same window. Google accepts the sign-in because the window was
never automation-controlled at launch, and a second run never fails on a locked profile.

The window is yours: the runner never closes it. Only the tabs it opened itself are closed, and only
a confirmed application is closed automatically.

`JOBPILOT_LAUNCHER_DRY_RUN=1` prints the command the launcher would run — the runner command, and the
browser command too when it would open the window first — without opening anything, for both paths.

### Two files: open the window, then run the runner

`runner/start-browser.command` (or `.cmd`) opens the window and prints the sign-in line;
`runner/start-runner.command` (or `.cmd`) then checks the port first: listening → the runner attaches
to it; not listening → it offers to open that window, and a "no" (or `JOBPILOT_LAUNCHER_NO_PROMPT=1`)
falls through to its own window. Use this pair when you want the window to stay up on its own before
you start the runner.

### Fallback: the runner launches its own window

With no browser listening on the port — `JOBPILOT_CDP_ENDPOINT` unset and nothing on 9222 — the runner
falls back to a bounded `chromium.launchPersistentContext` using the configured channel
(`JOBPILOT_BROWSER_CHANNEL`, default `msedge`) instead of reusing an existing same-profile window. An
attach failure on a reachable port is reported explicitly, never retried as a second persistent launch.
Set `JOBPILOT_CDP_ENDPOINT=http://host:port` to attach to a browser started elsewhere. The endpoint is
the single target: its host and port are used to attach, wait and open a window, and
`JOBPILOT_CDP_PORT` only applies when no endpoint is set (default 9222) — they never select different
targets. Context selection picks the context that owns the JobPilot tab rather than assuming the first
context.

## Apply to one selected job (supervised compatibility mode)

Double-click `runner/start-runner.cmd` (Windows) or `runner/start-runner.command` (macOS/Linux). **pnpm is no longer required**: each launcher runs the TypeScript entry point with the `tsx` binary from `node_modules`, falls back to `npx --no-install tsx`, and only then to `pnpm run selected`. The same run from a terminal:

```bash
./node_modules/.bin/tsx runner/selected.mts   # or: npx --no-install tsx runner/selected.mts
```

Before starting, the launcher checks for Node, `node_modules` and Edge and prints one actionable message if something is missing; it never fails with a stack trace. Set `JOBPILOT_LAUNCHER_DRY_RUN=1` to print the command it would use without opening the browser.

Test with `./node_modules/.bin/tsx scripts/test-selected.mts` (or `pnpm exec tsx scripts/test-selected.mts` if pnpm is installed). Browser requests are intercepted in an isolated profile, and the last section of the test starts a real browser on a temporary debugging port and drives it over CDP. No real application is sent, and your own Edge window and profile are never touched.

Either way, **use JobPilot inside that window.** Sign in once; the window marked **Submission runner connected** is the bridge.

1. Open a job's Application Assistant. JobPilot has already chosen the CV (Learning Experience, Instructional Design or Teacher, from the posting itself) and shows why. Review your answers and the required checks.
2. Click **Apply**. The runner opens the employer form in a new tab, attaches the CV (a PDF tailored to the job, or your stored original), fills your details, and advances multi-step forms.
3. When the form is complete and every check has passed, the runner **highlights the final Submit button in green, brings the window to the front and stops**. It never clicks that button. You review the form and click Submit yourself.
4. JobPilot detects the employer's confirmation message and only then moves the job to **Applied** and sets a follow-up. If you close the form instead, nothing was sent, nothing is locked, and you can prepare it again. The runner waits for you for the configured human wait — 30 minutes by default — and the receipt states that wait, so the duration it reports is the one that actually elapsed.

Supported forms: LinkedIn Easy Apply, Lever, Greenhouse, Ashby. Login walls, interview questions it cannot answer, or an ambiguous control stop the run with nothing sent.

**LinkedIn saved resumes.** On LinkedIn's resume step JobPilot attaches a resume already saved in your LinkedIn account and never uploads a new file there. It picks the resume saved under the CV's own file name. If nothing is saved under that name, it picks a resume whose name matches ignoring case, spaces and underscores — or, when there is exactly one saved resume, that one — and logs the resume it picked and why. With several differently named resumes and no match it stops right there and tells you to rename the CV in JobPilot to match a resume already saved on LinkedIn, or to save that resume on LinkedIn, instead of waiting out the preparation deadline.

**Edge Workspaces.** Edge's Workspaces feature cannot be opened or controlled by automation, and the runner needs its own browser profile anyway (never your everyday one). The runner window is that dedicated profile: it keeps the sign-ins for the sites you apply through. To keep it organised, pin it as its own Edge window; do not point the runner at your normal profile.

### One click in the web app: install the runner app once (macOS)

The Apply button works from any browser — the app does not need to be open in the runner's own
window. Without the runner connected, clicking Apply hands `jobpilot-runner://apply?job=<id>` to
the operating system. On macOS an app must claim that scheme first, and `runner/install-runner-app.command`
creates it:

```bash
runner/install-runner-app.command        # install once
runner/install-runner-app.command --uninstall   # remove it again
```

It creates `~/Applications/JobPilot Runner.app` — a tiny AppleScript applet that receives the URL and
starts the local runner for that job (`runner/jobpilot-apply-url.mts`: attach to your Edge window,
open the job's apply page, and make the one trusted Apply click; the rest is the ordinary supervised
flow, including stopping before Submit). The runner's output goes to
`~/.cache/jobpilot-playwright/runner-app.log` — read it when no window appears.

Privacy: the scheme handler only launches the local runner in this checkout. It sends nothing
anywhere; the URL never leaves this machine. Uninstalling removes the handler and the scheme is
unclaimed again.

### Immutable approved-batch execution

The Batch review page stores the exact owner-approved manifest, its canonical SHA-256 digest and per-job execution receipts in the authenticated workspace. The dedicated Runner polls this workspace and, before each employer interaction, independently verifies the authenticated owner, manifest digest, posting snapshot, current CV bytes, tailored CV approval, cover-letter hash and exact answer/provenance list. It executes only eligible items. A single blocked item does not stop other jobs.

The batch path clicks the final Submit only because the owner has explicitly approved that exact immutable batch. CAPTCHA/security challenges and voice/AI interviews pause the individual item and create an owner notification. A durable per-posting lock is written before the final click; an uncertain outcome is never blindly retried. If a durable receipt proves the final action did not start, the Runner may safely resume; if evidence is missing or ambiguous, Batch review requires the owner to inspect the employer account and explicitly mark the item submitted or not submitted before recovery. The owner can also resume eligible items that were blocked before submission after resolving the blocker. Single-job Apply remains supervised and still stops before Submit.

## Optional: start the runner at login (opt-in, macOS)

Off by default: nothing starts at login until you run `runner/install-autostart.command` once. It
copies a LaunchAgent (`runner/com.jobpilot.runner.plist`, with this checkout's paths substituted in)
to `~/Library/LaunchAgents` and loads it with `launchctl`. The agent runs the SAME one-click
launcher (`runner/jobpilot-apply.command`) in CDP-attach mode, so Edge comes up at login with the
debugging port and the runner attaches to it. The runner's output goes to
`~/Library/Logs/com.jobpilot.runner.log`.

Closing the runner's window ends the runner, and the agent brings the window back (launchd throttles
restarts). To stop everything, run `runner/uninstall-autostart.command` — it only unloads the agent;
it never closes a window or deletes a profile.

## Requirements

- Node 20+ and the repo dependencies installed at the repo root with `npm install` (pnpm is no longer required).
- Microsoft Edge installed: the runner opens Edge for its saved logins, and the launchers check for it before starting. If you want another browser instead, install it and set `JOBPILOT_BROWSER_CHANNEL` (for example `chrome`).
- To use Playwright's own browser instead: `npx playwright install chromium`, then `--channel chromium`.
- For the one-window flow: a free local port (9222 by default) for the browser's remote debugging. Nothing is exposed off this machine: the debugging port only listens on `127.0.0.1`.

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

# Fill and advance to the review page, then submit yourself in the browser:
pnpm apply --job <job-id> --backup ~/backup.json --auto-next --supervise --outcome ~/outcome.json --outcome-backup ~/updated-backup.json

# Validate inputs without opening a browser:
pnpm apply --url "..." --backup ~/backup.json --dry-run
```

Login walls: if the page is a sign-in/registration gate, the runner stops and asks you to sign in in the opened browser window, then press Enter to reload. Your session stays in the profile, so the next run is already signed in. Browser-managed session data remains in the runner profile.

Site registry: every run records host, last result, last CV and the date in `sites.json` inside the profile directory (no passwords). Add a note with `--note "account: ..."` and print the registry with `--sites`.

Useful options: `--profile runner/profile.example.json` (override name/email/phone/location/linkedin/portfolio),
`--draft <id|jobId>` (answers and cover letter from a prepared draft; answers needing approval are skipped unless approved),
`--answers <json>` (explicit answers; they win over the draft), `--auto-next` (click Next/Continue and refill
until the review page), `--supervise` (stays open after the review page, waits for your own Submit click and records the confirmation), `--outcome <json>`
(writes the submission result), `--outcome-backup <json>` (writes a copy of the backup with the draft marked confirmed/uncertain; only a confirmed outcome marks the job applied). Supply `--job` or `--draft` matching the backup. Other options: `--profile-dir <dir>` (default `~/.cache/jobpilot-playwright`), `--headless`.

## Legacy one-job CLI sending (always yours)

The runner never clicks Submit. On the review page it tells you the final click is yours and keeps the window open for you to review and send. With `--supervise` it stays in the window and watches the page: when the confirmation text appears (e.g. "Thank you for applying", "application was received") it records `confirmed`; if you leave without a recognisable confirmation it records `submission-uncertain`. It never retries automatically. Review the ATS or your email before doing anything else.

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
- No automatic submit in this CLI mode: the runner never clicks the final Submit; that click is always yours. The separate immutable-batch Runner path is described above.

## Files

- `runner/apply.mts` — CLI (launch, inject, report, wait).
- `runner/input.mts` — pure helpers (field mapping, CV selection, data-URL parsing, base64).
- `runner/extras.mts` — select/radio pass (fill from explicit answers, report the rest).
- `runner/match.mts` / `runner/ats.mts` / `runner/widgets.mts` — question matching, per-ATS submit/next signals, combobox/date filling.
- `runner/sites.mts` — local per-site registry (no credentials).
- `runner/draft.mts` / `runner/confirm.mts` / `runner/outcome.mts` — draft lookup, approved-answer selection, cover letter, confirmation detection and write-back.
- `runner/profile.example.json` / `runner/answers.example.json` — example override files.
- `runner/launcher.mts` — the one-window launcher: endpoint and port resolution, the command the
  launcher runs, and `attachToBrowser` (attach over CDP, reuse the open JobPilot tab, otherwise open one).
- `runner/jobpilot-apply.command` / `runner/jobpilot-apply.cmd` — the one-click launcher: opens the
  sign-in window when none is listening, then attaches the runner to it, and prints the mode in one line.
- `runner/start-browser.command` / `runner/start-browser.cmd` — open that window and print the one sign-in line.
- `runner/jobpilot-apply-url.mts` — the `jobpilot-runner://apply?job=<id>` entry point: attach, open
  the apply page, one trusted Apply click, then the existing receipt flow.
- `runner/install-runner-app.command` — the one-time macOS installer for `~/Applications/JobPilot Runner.app`,
  the app that receives the scheme URL from the web app's Apply button (`--uninstall` removes it).
- `runner/com.jobpilot.runner.plist` / `runner/install-autostart.command` /
  `runner/uninstall-autostart.command` — the opt-in login autostart (macOS), off by default.
- `scripts/test-apply-runner.mts` — unit checks for the helpers, including the launcher values.
- `scripts/test-selected.mts` — the full runner behaviour in an isolated profile, plus the attached
  (CDP) scenario: a browser started with a debugging port, the runner attaching to it, the form filled
  and stopped before Submit, and the window left open.

## Safe backup restore

Export a fresh JobPilot backup immediately before the run. Restore replaces workspace collections, so export another backup before restoring and review any changes made since the original export. A backup output requires `--job` or `--draft` matching a job in that backup. In supervised mode, confirmation detection requires a user click on a recognized final submission control; if the site uses a different control or Enter to submit, verify and record the result manually.

### Checking a supervised run

Watch the terminal for the current stage and Next clicks. A trusted click comes from browser input outside the runner's marked action. A runner click uses Playwright pointer input. A scripted click comes from page code. These labels describe input events and do not prove who performed them or that the site accepted them.

The runner waits for a stable change in the route, headings, step number or field layout. If nothing changes within six seconds it prints the visible invalid-field count and leaves that step for manual review. Check the browser for validation messages. Interview detection is heuristic and pauses subsequent fills and advancement on recognized interview pages. Resume manually after the interview. Supervision ends after the configured human wait (30 minutes by default) or when the window closes. A new process is required to pick up code changes. No progress event marks a job submitted.

While supervising, the terminal reports changes to Next availability (enabled, disabled, absent or ambiguous) and the count of visible invalid controls. This count covers native validation and aria-invalid. A site may show additional errors in custom text. The runner stops at a visible final submission control, including a disabled one.

### Review navigation
A single enabled Review button can advance to the final page. Its visible and accessible labels must agree and it cannot be a form submission control. An open application dialog limits navigation to that dialog. LinkedIn job results require a dialog so pagination cannot be mistaken for an application step. A visible submission control or final review heading stops auto-advance. A review page does not confirm submission.

Sign in directly in the window the runner uses — the one `jobpilot-apply.command` (or
`start-browser.command`) opened when you use the default flow, or the runner's own window in the
fallback. Reuse the same channel and profile directory after closing that window. Never copy cookies
from your personal profile or put passwords or one-time codes in answer files.

### We Work Remotely
Apply on a WWR listing runs in supervised mode. Keep the JobPilot desk open. If Cloudflare asks for verification, complete it yourself in the WWR tab. The runner watches the selected listing for up to ten minutes, then continues only when the listing matches. It supports a unique direct Greenhouse link matching the company slug, plus the independently matched Tebra Product Designer listing when WWR shows a registration link. It checks the employer heading and page title, fills contact details and attaches the selected résumé. Eligibility questions and final submission stay with the owner.

## Compatibility and recovery checks

The dedicated runner bridge 1.0.1 reports the real form method and submit overrides. Restart it with the matching runner after a coordinated release. This is separate from the desktop contact extension. An older bridge, an unverified posting, a changed consent requirement or a missing original PDF may block work. Never accept a saved filename as proof of uploaded bytes. Check the exact receipt and employer record before retrying anything uncertain.

Run `pnpm test` and `pnpm run test:firebase` in a disposable environment. The browser cases intercept the employer. The batch bridge test uses a synthetic applicant, a generated PDF and a loopback Firestore emulator. A successful simulation is not an employer confirmation.
