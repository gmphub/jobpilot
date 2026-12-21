#!/bin/bash
# The JobPilot one-click launcher (macOS/Linux). Windows uses jobpilot-apply.cmd.
#
# One window, one double-click: if no browser is listening on the debugging port (9222 by
# default), this opens Edge with that port on the runner's profile directory
# (~/.cache/jobpilot-playwright) and the JobPilot tab — the window to sign in to — and then
# starts the runner attached to it. If a browser is already listening, the runner attaches to
# it straight away. The attached window is never closed by the runner: it stays yours.
#
# No package manager is required: it runs the TypeScript entry point with the tsx binary from
# node_modules, falls back to npx and only then to pnpm — the same resolution as
# start-runner.command.
#
# JOBPILOT_LAUNCHER_DRY_RUN=1 prints the chosen command without opening Edge, for both paths:
# the runner command always, and the browser command too when no window is listening yet.

set -u

fail() {
  printf 'JobPilot runner: %s\n' "$1" >&2
  exit 1
}

# Work from the repo root (this launcher lives in runner/).
cd "$(dirname "$0")/.." || fail "cannot open the JobPilot folder next to this launcher."

# A double-clicked .command starts with a minimal PATH that often misses a
# Homebrew Node install, so add the usual install locations before checking.
if ! command -v node >/dev/null 2>&1; then
  for dir in /opt/homebrew/bin /usr/local/bin "$HOME/.local/bin"; do
    if [ -x "$dir/node" ]; then PATH="$dir:$PATH"; export PATH; break; fi
  done
fi

# --- preflight: everything the runner needs to start ---------------------------

command -v node >/dev/null 2>&1 \
  || fail "Node.js is required but was not found. Install Node 20 or newer from https://nodejs.org and start this launcher again."

[ -d node_modules ] \
  || fail "the dependencies are not installed yet. Open a terminal in this folder, run: npm install   and then start this launcher again."

# The runner opens Microsoft Edge (Playwright channel msedge) unless you point it
# at another installed browser with JOBPILOT_BROWSER_CHANNEL.
if [ -z "${JOBPILOT_BROWSER_CHANNEL:-}" ]; then
  if [ "$(uname -s)" = "Darwin" ]; then
    [ -d "/Applications/Microsoft Edge.app" ] \
      || fail "Microsoft Edge is required - the runner opens Edge - but it is not installed. Install Edge from https://www.microsoft.com/edge, or set JOBPILOT_BROWSER_CHANNEL to a browser you already have, for example chrome."
  else
    command -v microsoft-edge >/dev/null 2>&1 || command -v microsoft-edge-stable >/dev/null 2>&1 || [ -x /opt/microsoft/msedge/msedge ] \
      || fail "Microsoft Edge is required - the runner opens Edge - but it is not installed. Install Edge from https://www.microsoft.com/edge, or set JOBPILOT_BROWSER_CHANNEL to a browser you already have, for example chrome."
  fi
fi

# --- the one window the owner works in -------------------------------------------

PORT="${JOBPILOT_CDP_PORT:-9222}"
# The same resolution as runner/launcher.mts: an explicit endpoint wins over the port, so the
# preflight below checks the window the runner will actually attach to.
if [ -n "${JOBPILOT_CDP_ENDPOINT:-}" ]; then
  rest="${JOBPILOT_CDP_ENDPOINT#*:}"
  rest="${rest#//}"
  rest="${rest%%/*}"
  case "$rest" in
    *:*) PORT="${rest##*:}" ;;
    *) case "$JOBPILOT_CDP_ENDPOINT" in https://*) PORT=443 ;; *) PORT=80 ;; esac ;;
  esac
fi
listening() {
  (exec 3<>"/dev/tcp/127.0.0.1/${PORT}") >/dev/null 2>&1
}

# --- how to start the runner (the same resolution as start-runner.command) --------

if [ -x node_modules/.bin/tsx ]; then
  runner=(node_modules/.bin/tsx runner/selected.mts)
elif command -v npx >/dev/null 2>&1; then
  runner=(npx --no-install tsx runner/selected.mts)
elif command -v pnpm >/dev/null 2>&1; then
  runner=(pnpm run selected)
else
  fail "no way found to run the TypeScript entry point: no node_modules/.bin/tsx, no npx and no pnpm. In this folder run: npm install   and then start this launcher again."
fi

# JOBPILOT_LAUNCHER_DRY_RUN=1 prints the chosen command without opening Edge, for both paths.
if [ "${JOBPILOT_LAUNCHER_DRY_RUN:-}" = "1" ]; then
  printf '[dry run] would start the runner with: %s\n' "${runner[*]}"
  if listening; then
    printf '[dry run] a browser is already listening on port %s: the runner would attach to it.\n' "$PORT"
  else
    printf '[dry run] no browser on port %s: it would open the JobPilot window first, then attach.\n' "$PORT"
    JOBPILOT_LAUNCHER_DRY_RUN=1 "$(dirname "$0")/start-browser.command" || true
  fi
  exit 0
fi

# --- one window, one runner --------------------------------------------------------

if listening; then
  printf 'JobPilot runner: attached to your Edge window on port %s.\n' "$PORT"
else
  # Open the sign-in window (Edge with the debugging port on the runner's profile) and let
  # it listen before the runner attaches; start-browser.command waits for the port itself.
  "$(dirname "$0")/start-browser.command" || true
  if listening; then
    printf 'JobPilot runner: attached to your Edge window on port %s.\n' "$PORT"
  else
    # No attachable window: the runner falls back to its own Edge window, exactly as before.
    printf 'JobPilot runner: started its own window (no browser listening on port %s).\n' "$PORT"
  fi
fi

printf 'Starting the JobPilot runner: %s\n' "${runner[*]}"
exec "${runner[@]}" "$@"
