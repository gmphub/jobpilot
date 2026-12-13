# GMP JobPilot

A local-first job-search workspace for fully remote Learning Experience Design (LXD) and Instructional Design (ID) roles. It monitors public job sources, scores every listing against a master CV, tailors applications and tracks the pipeline. The workspace remains in browser storage unless you deliberately sign in with Google to synchronize a privacy-scoped projection to your private Firebase workspace.

Built for a Europe-based, fully remote Learning Experience Design search — local-first, private by default, and explicit about everything your data does and does not leave the device.

## What it does

The app covers eleven connected areas. The **dashboard** shows the strongest new roles, pipeline totals and follow-ups due. The **feed** aggregates Remotive, Jobicy, Arbeitnow, Remote OK and We Work Remotely through one normalised model, with filters for keyword, source, remote scope, seniority, date and minimum score. Every listing shows title, company, remote evidence, salary if stated, source, date and a link to the original.

Each job receives a transparent **0–100 match score** built from six weighted components: title fit (22), keyword coverage (28), remote scope (20), timezone overlap (10), salary signal (10) and recency (10). The job detail page explains every component, quotes the sentence that determined remote scope, and keeps notes, contacts, research and a dated timeline beside the original description.

The **pipeline** is a six-column Kanban board (Saved, Tailoring, Applied, Interview, Offer, Rejected) with drag-and-drop, follow-up dates and per-job timelines. The **CV Studio** produces a role-specific summary and a re-ordered bullet set with a before/after diff; the **cover letter generator** writes 250–265 words in three tones, flags gaps and stays editable. The **interview workspace** holds a question bank, STAR story builder, questions to ask and a printable script. Both documents print to PDF from the browser.

Data lives in the browser via Zustand persistence under `gmp-jobpilot-v1`. The Settings page exports and imports the whole workspace as one JSON file. Optional Google sign-in synchronizes profile, jobs, notes, pipeline history, feedback, drafts and CV metadata/extracted text to `users/{uid}/workspace/main` under the published per-user Firestore rules; browser-only CV binary data is not sent. Job-board requests and the public relay have separate network/privacy behavior. The app installs as a PWA on macOS and Android, works offline, and supports light and dark themes.

## Privacy and data

- **Local-first.** The workspace lives in this browser's storage (`gmp-jobpilot-v1`). Nothing leaves the device until you deliberately act.
- **Optional sync.** Signing in with Google syncs a privacy-scoped projection of the workspace — profile, jobs, notes, pipeline history, feedback, drafts and CV metadata/extracted text — to your own `users/{uid}/workspace/main` Firestore document under per-user security rules. CV binaries (`localDataUrl`) are never uploaded.
- **Network calls.** Job-board APIs and the public relay are fetched directly from the browser; those providers see your IP and a generic user agent, never your workspace. The relay (source relay URL, configurable in Settings) forwards requests you initiate; it does not receive workspace data.
- **No analytics, no telemetry, no tracking.** There is no application server and no first-party data collection.
- Export everything any time from Settings → export; delete the browser data and the app forgets you completely.

## Stack

Vite 6, React 18, TypeScript 5.9, React Router 6, Zustand 5 with `persist`, Firebase Auth/Firestore for optional account sync, plain CSS with custom properties, `vite-plugin-pwa` (auto-update service worker), lazy-loaded `pdfjs-dist` for CV text extraction, `date-fns` and `lucide-react`. Fonts are self-hosted through `@fontsource`: Instrument Serif for display, Inter for body, JetBrains Mono for labels. There is no application server for workspace data and no automatic application submission.

## Run it

```bash
pnpm install
pnpm dev        # http://localhost:3000
pnpm build      # type-check and produce dist/
pnpm typecheck  # TypeScript only
```

The logic test suite runs without a browser:

```bash
pnpm exec tsx scripts/test-logic.mts
```

It checks scoring ranges, cover-letter word counts and the starter data.

## Install as an app

On macOS, open the Preview or published URL in Chrome or Edge and choose **Install GMP JobPilot** from the address bar, or in Safari use **File → Add to Dock**. On Android, open the same URL in Chrome and choose **Add to Home screen**. The service worker caches the shell and the job APIs, so the feed and pipeline remain readable offline; new scans need a connection.

## Automation

The app is local-first, so unattended monitoring needs a runner you control. Two templates ship in `public/automation/` and are downloadable from the Automation page.

`scan.mjs` is a dependency-free Node script that queries public sources, normalises and scores results with the same rules as the app, and writes `data/jobs.json`, `data/digest.md` and a GitHub step summary. `job-scan.yml` runs it every hour and uploads artifacts; it does not write to a user's Firebase workspace. Download `jobs.json` from the run to import into the app.

`n8n-workflow.json` does the same in n8n: schedule trigger, three HTTP requests, a Code node for normalisation and scoring, a filter at score 40, a digest Code node and a Gmail node using `$env.DIGEST_EMAIL`. Import it, set the environment variable, and activate.

Neither template submits applications. LinkedIn's User Agreement (section 8.2) and Indeed's terms prohibit automated scraping and applying, and the evidence in the research report shows that volume without fit lowers response rates. The automation finds and ranks; you review, tailor and send.

## Repository layout

```
src/pages/        Dashboard, Feed, JobDetail, Pipeline, CVStudio, CoverLetter,
                  Interview, Automation, Settings, Onboarding
src/lib/          scoring, tailoring, coverLetter, interview, sources.ts, Firebase sync, backup, export, pdf
src/store/        persisted store, default profile and settings
public/automation scan.mjs, job-scan.yml, n8n-workflow.json
scripts/          test-logic.mts, test-relevance-feedback.mts, test-sync-merge.mts
docs/             Claude Code automation recommendations
```

## Companion documents

The research report, cover-letter sample and interview script live in the project's delivery folder alongside this repository. They cover the 2025–2026 automation landscape, platform terms, ATS evidence, the remote LXD/ID market and a 90-day plan.

## Licence and data

Personal project. The starter jobs are labelled examples, not live listings. Job data belongs to the respective boards; check their terms before redistributing it.
# Force redeploy Mon Dec  7 13:07:13 CET 2026

## License

[MIT](LICENSE)

### Local Firebase configuration

The app uses the existing JobPilot Firebase project by default. To override its public web client settings locally, copy `.env.example` to `.env` and set the `VITE_FIREBASE_*` values from the Firebase web app configuration. Restart the Vite server after editing. Vite embeds these values in the browser bundle: they are not secrets. Never put passwords, service-account keys, or other private credentials in `VITE_` variables. Google sign-in and Firestore security rules control access.
