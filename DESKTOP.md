# gmp JobPilot desktop app

JobPilot can run as a self-contained Electron desktop application. It serves the built frontend from a local process, keeps the existing Zustand workspace in the desktop browser profile, and does not depend on the installed PWA cache.

## Build locally

```bash
pnpm install
pnpm desktop:package
```

The Linux command produces an AppImage in `dist/`. For macOS or Windows, run the same project on that platform and replace the target in the `desktop:package` script with the appropriate Electron Builder target. The source is intentionally kept platform-neutral because macOS signing/notarisation and Windows code signing must be performed on the target platform.

## Current artifact

The included AppImage is a Linux ARM64 build. It requires an ARM64 Linux desktop. It is not compatible with macOS or Intel/AMD Linux computers.

The desktop app still needs an internet connection for live job scans. CVs, applications, notes and settings remain local to the desktop app.
