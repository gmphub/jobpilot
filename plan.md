# GMP JobPilot — Implementation Plan

## Product summary

GMP JobPilot is a local-first, installable web app (PWA) for the owner's search for **fully remote Learning Experience Design (LXD) and Instructional Design (ID)** roles worldwide, managed from Italy. It replaces scattered job-board tabs, spreadsheets and generic cover letters with one calm workspace: a scored job feed, a tailoring studio, a cover-letter generator, an interview desk and an application pipeline. Browser storage is the default. The app requires Google sign-in by the owner and syncs a workspace projection to Firestore.

## Architecture

- **Stack:** Vite 6, React 18, TypeScript, React Router 6, Zustand (state + persistence), plain CSS with design tokens, `pdfjs-dist` for client-side CV text extraction, `vite-plugin-pwa` for installability and offline caching.
- **Local-first sync:** LocalStorage remains the working copy. Firebase stores the authenticated owner’s workspace projection at `users/{uid}/workspace/main`; Firestore excludes CV binaries. Explicit uploads send originals to the authenticated R2 Worker. Folder originals remain on disk, while metadata and extracted text can sync. Live job data comes from public APIs or the relay. Optional scheduled monitoring is delegated to user-owned n8n or GitHub Actions and does not write Firebase.
- **Data model:** `Profile`, `Job`, `Application`, `Settings`, `InterviewPrep`. A single persisted Zustand store with versioned migrations and JSON import/export.
- **Scoring engine** (`src/lib/scoring.ts`): deterministic, explainable score from title match, CV keyword overlap, remote-worldwide eligibility, Italy/Europe timezone fit, salary signal and recency. Every score returns weighted components with human-readable reasons.
- **Tailoring engine** (`src/lib/tailoring.ts`): extracts requirements from the job description, ranks the user's master-CV bullets by keyword relevance, and rewrites the professional summary and bullet order without inventing facts.
- **Sources layer** (`src/lib/sources.ts`): adapters normalise listings into `Job`. Fetch failures degrade gracefully and are surfaced per source.
- **Route manifest:** `public/manus-routes.json` mirrors every route.

## Project structure

```
src/
  main.tsx, App.tsx            app shell, routing, providers
  styles/global.css            design tokens and base styles
  components/                  Layout, Sidebar, ScoreRing, JobCard, StatusPill, EmptyState, CommandBar…
  pages/                       Dashboard, Feed, JobDetail, Pipeline, CVStudio, CoverLetter, Interview, Automation, Settings, Onboarding
  store/                       useStore.ts (persisted), selectors
  lib/                         scoring, tailoring, sources, coverLetter, interview, importExport, seed, format
  types/                       domain types
public/                        icons, manifest routes
automation/                    n8n workflow JSON + GitHub Action (also downloadable in-app)
docs/                          research report, roadmap, Claude Code recommendations
```

## Design direction

**Design Movement:** Swiss International Typographic Style, updated for a digital editorial research desk — asymmetric grids, hairline rules, numbered sections, generous margins.

**Core Principles:** Information first; every element earns its place. Asymmetry over centring. Hairlines and whitespace instead of boxes and shadows. Numbers and labels behave like archive metadata.

**Color Philosophy:** Warm paper (#F6F2EA) and ink (#14110F) evoke a designer's workbook rather than a SaaS dashboard. One signature vermilion (#E4572E) marks action, attention and score heat. Sage (#5F7161) is reserved for confirmed, positive states. Dark mode inverts to ink paper with the same vermilion.

**Layout Paradigm:** A persistent left rail (section index, numbered) and an offset content column that never centres symmetrically. Feed uses a two-column split: a compact list on the left, a reading pane on the right, like an editorial spread.

**Signature Elements:** (1) Numbered section headers with a thin rule running to the page edge. (2) Left-ruled "index card" job rows with a vermilion score tab. (3) Rubber-stamp status chips (SAVED, TAILORING, APPLIED) set in mono, slightly rotated.

**Interaction Philosophy:** Quiet, fast, keyboard-friendly. Actions confirm in place; nothing bounces or celebrates. Dragging a card between pipeline columns feels like moving a paper index card.

**Animation:** 160–240 ms ease-out; 2 px lift on hover; score rings draw once on mount; page transitions fade and slide 6 px. Respect `prefers-reduced-motion`.

**Typography System:** Instrument Serif for display headings (34–56 px, tight leading), Inter for body and UI (14–16 px), JetBrains Mono for labels, scores and metadata (10–12 px, uppercase, letter-spaced).

**Brand Essence:** A private job-search atelier for a learning-experience designer — calm, exacting, human.

**Brand Voice:** Precise and wry, never corporate. Examples: "Twelve roles worth your morning." / "Tailor the story, not the facts."

**Wordmark & Logo:** "JobPilot" set in Instrument Serif with a vermilion pilot-light dot over the i; the mark is a square paper corner folded into an arrow.

**Signature Brand Color:** Vermilion #E4572E.

## Delivery

- `pnpm build` produces a static `dist/`; PWA manifest and service worker included.
- Canonical source is the `gmphub/jobpilot` GitHub repository; GitHub Actions provides quality gates and Pages deployment.
- Companion deliverables: research report, 90-day roadmap, cover letter sample, interview script, Manus skills, n8n workflow, GitHub Action, Claude Code automation recommendations.
