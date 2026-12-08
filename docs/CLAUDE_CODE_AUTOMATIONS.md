# Claude Code Automation Recommendations for GMP JobPilot

The repository is a Vite 6 + React 18 + TypeScript 5.9 PWA with Zustand persistence, React Router, a lazy-loaded PDF engine and optional Firebase Auth/Firestore account sync. Package management is pnpm 11.25. The logic, relevance/persistence and synchronization suites run through `tsx`. The recommendations below target that shape: a local-first frontend with fragile scoring logic, print layouts and conflict-sensitive workspace synchronization.

## Codebase profile

**Type:** TypeScript single-page app, static build. **Framework:** React 18 with Vite. **Key libraries:** Zustand, React Router, Firebase Auth/Firestore, pdfjs-dist, vite-plugin-pwa, date-fns. **Quality gates:** `pnpm typecheck`, `pnpm exec tsx scripts/test-logic.mts`, `pnpm exec tsx scripts/test-relevance-feedback.mts`, `pnpm exec tsx scripts/test-sync-merge.mts`, `pnpm build`. GitHub Actions enforces them.

## MCP servers

**context7.** The app depends on Vite, React Router and Zustand APIs that change between minor versions. Live documentation lookup reduces the chance of writing against a remembered API. Install with `claude mcp add context7`.

**Playwright.** PWA installation, service-worker updates and print styles cannot be verified by reading source. A browser MCP lets Claude open the built app, run an accessibility pass and check the print preview. Install with `claude mcp add playwright -- npx @playwright/mcp@latest`.

## Skills

**`cv-variant` — user-invoked.** Encapsulates the repeatable task of producing a tailored CV and letter for a pasted job description, using the same scoring and tailoring functions as the app. Mark it `disable-model-invocation: true` because it writes files the user will send.

```yaml
---
name: cv-variant
description: Generate a tailored CV and cover letter for a pasted LXD or ID job description using the project's scoring and tailoring logic.
disable-model-invocation: true
---
```

The body should instruct Claude to run the scoring function against the default profile, show the component breakdown, write the variant to `output/`, and never invent tools or experience.

**`new-job-source` — both.** Adding a board means writing a fetch adapter, a normaliser, a source label and a fixture test. A skill with the existing `sources.ts` pattern and a checklist prevents each new source from inventing its own schema.

```yaml
---
name: new-job-source
description: Add a new job board adapter to src/lib/sources.ts with normalisation, error handling and a fixture test.
---
```

## Hooks

**Type-check after every TypeScript edit.** A `PostToolUse` hook on `Edit|Write` matching `\.tsx?$` runs `pnpm exec tsc --noEmit` and reports failures immediately. This catches the most common regression in this codebase, a store type drifting from a component prop.

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [
          { "type": "command", "command": "pnpm exec tsc --noEmit" }
        ]
      }
    ]
  }
}
```

**Block lockfile and environment edits.** A `PreToolUse` hook on `Bash` and file edits should refuse `pnpm-lock.yaml`, `.env` and `data/` changes unless the user explicitly asks. The Firebase web config is public client configuration; never add service-account keys or other secrets, and let pnpm generate the lockfile.

## Subagents

**`a11y-reviewer`.** Reviews changed pages for focus order, contrast in both themes, keyboard operation of the Kanban drag-and-drop and screen-reader labels on icon buttons. The app has ten pages and a mobile drawer, so a focused reviewer earns its keep.

**`logic-verifier`.** Runs the logic test, checks score ranges against fixtures, verifies cover-letter word counts and confirms that tailoring never introduces a tool absent from the profile. This is the highest-risk logic in the project and the easiest to break silently.

## Plugins

**frontend-design.** Provides design review guidance for the Swiss editorial style, typography scale and responsive layout without re-explaining the design system in every prompt.

**commit-commands.** Standardises commit messages and the checkpoint flow (`git fetch origin main`, integrate, push) that this repository uses.

## Suggested settings

Keep permissions narrow: allow `Edit`, `Write`, `Bash(pnpm:*)`, `Bash(git status:*)`, `Bash(git diff:*)` and `Bash(git commit:*)`; require confirmation for `Bash(git push:*)` and any command that deletes files.

## What not to automate

Do not add a hook that auto-commits or auto-pushes. The project uses focused branches and pull requests, and an unattended push can record a half-finished build. Do not add an MCP server that stores job-board credentials or service-account keys; Firebase Google sign-in and the per-user Firestore workspace are the only approved account layer.
