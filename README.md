# GMP JobPilot

[Automatic applications and Daily Review](docs/automatic-applications.md) · Separate runner, disabled until explicitly authorized.


A local-first job-search workspace for fully remote Learning Experience Design (LXD) and Instructional Design (ID) roles. It monitors public job sources, scores every listing against a master CV, tailors applications and tracks the pipeline. The app requires the owner’s Google sign-in and keeps a local working copy.

Built for a Europe-based, fully remote Learning Experience Design search — local-first, private by default, and explicit about everything your data does and does not leave the device.

Generated CVs and cover letters use [Lato](https://github.com/google/fonts/tree/main/ofl/lato) by Łukasz Dziedzic under the [SIL Open Font License](public/Lato-OFL.txt). Both weights are bundled locally. Offline previews and PDFs use the same fonts. Original uploads and previously sent documents are preserved.

## One-job submission

Launch the [desktop runner](runner/README.md) with `pnpm run selected`. In its JobPilot tab, **Apply** prepares one named application. The runner fills the form and stops before Submit; you review and click Submit yourself, and the confirmed receipt is recorded in Pipeline. A missing receipt never triggers an automatic retry. Browser-only sessions can still prepare applications. Use automation only where the site permits it.

## Approved batch submission

The Batch review page creates a reviewable manifest binding the owner, each posting snapshot, direct employer destination, CV and tailored-PDF hashes, cover-letter hash, answer values and provenance, eligibility decisions and consent. One explicit approval authorizes the dedicated desktop Runner to submit all and only eligible items in that exact batch. The Runner re-verifies the manifest and live document bytes before each employer interaction, records per-job receipts, pauses on CAPTCHA or voice/AI interviews, and never blindly retries uncertain submissions. The single-job Apply flow remains supervised and stops before the final Submit.

## What it does

The app covers eleven connected areas. The **dashboard** shows the strongest new roles, pipeline totals and follow-ups due. The **feed** aggregates Remotive, Jobicy, Arbeitnow, Remote OK and We Work Remotely through one normalised model, with filters for keyword, source, remote scope, seniority, date and minimum score. Every listing shows title, company, remote evidence, salary if stated, source, date and a link to the original.

Each job receives a transparent **0–100 match score** built from six weighted components: title fit (22), keyword coverage (28), remote scope (20), timezone overlap (10), salary signal (10) and recency (10). The job detail page explains every component, quotes the sentence that determined remote scope, and keeps notes, contacts, research and a dated timeline beside the original description.

The **pipeline** is a six-column Kanban board (Saved, Tailoring, Applied, Interview, Offer, Rejected) with drag-and-drop, follow-up dates and per-job timelines. The **CV Studio** and **Cover letters** pages list current Job Feed matches. Older documents stay with the job in History. Both editors compare the posting’s responsibilities and qualifications with the selected CV. They prioritize required skills over preferences and flag gaps for review. In Cover letters, choose a tone and use **Regenerate** for another draft. Edit either document and choose **Save to job** to keep changes for that vacancy. The master CV and previously submitted applications stay intact. The **interview workspace** holds a question bank, STAR story builder, questions to ask and a printable script. Both documents print to PDF from the browser.

Settings can export and restore a JSON backup. Confirmed restores can change synchronized data. Store backups privately because they can contain CV files, extracted text and application history.

## Privacy and data

- **Browser storage.** JobPilot saves the full workspace in IndexedDB (`jobpilot-workspace` → `snapshots`). On first use it reads the existing `gmp-jobpilot-v1` browser copy, including compressed versions. The old copy stays intact. A new save is confirmed only when its transaction completes. If a save fails, keep that tab open and export a private backup from Settings. Clearing site data can remove local-only information.
- **Firestore.** The owner’s profile, jobs, notes, pipeline, feedback, drafts, settings, CV metadata and extracted text sync to `users/{uid}/workspace/main`. The workspace payload omits local CV binaries and job descriptions.
- **Original CVs.** Uploading a CV also attempts to store its original bytes in Cloudflare R2 through the authenticated CV Worker. If that upload fails, the original stays local. Connecting a folder keeps the original files on disk while metadata and extracted text can sync.
- **Network calls.** Scans contact public job boards and the configured relay. Opening or filling an external application can share information with the hiring site before submission.

## Stack

Vite 8, React 19, TypeScript 7, React Router 7, Zustand 5 with `persist`, Firebase Auth/Firestore for owner account sync, plain CSS with custom properties, `vite-plugin-pwa` (auto-update service worker), lazy-loaded `pdfjs-dist` for CV text extraction, `date-fns` and `lucide-react`. Fonts are self-hosted through `@fontsource`: Instrument Serif for display, Inter for body, JetBrains Mono for labels. There is no application server for workspace data. External submissions are enabled only by one explicit owner approval of an immutable application batch.

## Run it

```bash
pnpm install
pnpm dev        # http://localhost:3000
pnpm build      # type-check and produce dist/
pnpm typecheck  # TypeScript only
```

Run `pnpm test` for the quality suite including Chromium fixtures. Install the matching browser first with `pnpm exec playwright install chromium`. Individual groups include `test:feed`, `test:core`, `test:runner` (runner typecheck) and `test:browser` (build first). The source health check requires network access. With Firebase CLI and Java installed, run `pnpm run test:firebase` separately. It starts clean local demo emulators so the permissions fixture cannot overwrite the sync fixture.

Edit scanner adapters in `scripts/scan-template.mjs`, policies in `src/lib/sourceRules.ts` and `src/lib/scoring.ts`, and the workflow in `.github/workflows/job-scan.yml`. Run `pnpm generate:automation` to update both downloads. CI checks the generated files. Feed-only PRs must advance the timestamp, pass snapshot validation, app logic, persistence, typechecks and build. Any other path requires the full suite.

The logic test suite runs without a browser:

```bash
pnpm exec tsx scripts/test-logic.mts
```

It checks scoring ranges, cover-letter word counts and the starter data.

## Install as an app

On macOS, open the Preview or published URL in Chrome or Edge and choose **Install GMP JobPilot** from the address bar, or in Safari use **File → Add to Dock**. On Android, open the same URL in Chrome and choose **Add to Home screen**. The service worker caches the shell and the job APIs, so the feed and pipeline remain readable offline; new scans need a connection.

## Automation

The app is local-first, so unattended monitoring needs a runner you control. Two templates ship in `public/automation/` and are downloadable from the Automation page.

`scan.mjs` is a dependency-free Node script that queries public sources, normalises and scores results with the same rules as the app, and writes `data/jobs.json`, `data/digest.md` and a GitHub step summary. `job-scan.yml` requests an hourly run and uploads artifacts; it does not write to a user's Firebase workspace. The app reads the same-origin Pages snapshot only. Pages publishes the exact jobs.json merged on main. GitHub may delay scheduled runs.

`n8n-workflow.json` does the same in n8n: schedule trigger, three HTTP requests, a Code node for normalisation and scoring, a filter at score 40, a digest Code node and a Gmail node using `$env.DIGEST_EMAIL`. Import it, set the environment variable, and activate.

The scheduled scan templates do not submit applications. The dedicated desktop Runner is separate: it supports supervised one-job preparation and owner-approved immutable batch submission, subject to employer-site rules. CAPTCHA and anti-bot controls are never bypassed.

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
