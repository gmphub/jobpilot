# JobPilot application runner (desktop)

Local Playwright runner that opens an ATS application page in **your own browser profile**, injects
the same autofill program as the JobPilot bookmarklet, attaches the CV you pick, prints a
filled/missing report and **stops before Submit**. You review the form and submit yourself.

It never stores credentials: it drives a normal Chrome/Edge profile directory on your Mac, so the
ATS sees the session you already signed in with. It never clicks Submit.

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

# Validate inputs without opening a browser:
pnpm apply --url "..." --backup ~/backup.json --dry-run
```

Useful options: `--profile runner/profile.example.json` (override name/email/phone/location/linkedin/portfolio),
`--profile-dir <dir>` (default `~/.cache/jobpilot-playwright`), `--headless`.

First run: sign in to the ATS in the opened browser window if needed, then press Enter in the terminal
to refill the current step. On multi-step forms: fill, click Next yourself, press Enter to refill,
repeat. Type `s` + Enter to close the browser.

## What comes from where

- Fields: the backup's `profile` (merged with `--profile`), mapped to name, email, phone, location, LinkedIn, portfolio.
- CV: `--cv` as a local PDF path wins; otherwise the matching CV asset from the backup
  (`id`, `label`, `fileName` or `master`), using its local `localDataUrl` bytes. Cloud-only CVs need `--cv <path>`.
- URL: `--url`, or the `url` of the job matching `--job` in the backup.

## Limitations (v1)

- Fills the top document and same-origin frames; cross-origin iframes (e.g. embedded Greenhouse) need per-frame filling later.
- Radio buttons, custom comboboxes and date pickers are not filled yet; the report lists missing fields.
- CAPTCHA, login expiry and account creation always stop and wait for you.
- No automatic submit, ever.

## Files

- `runner/apply.mts` — CLI (launch, inject, report, wait).
- `runner/input.mts` — pure helpers (field mapping, CV selection, data-URL parsing, base64).
- `runner/profile.example.json` — example field override file.
- `scripts/test-apply-runner.mts` — unit checks for the helpers.
