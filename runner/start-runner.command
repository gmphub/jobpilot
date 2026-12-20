#!/bin/bash
# Starts the JobPilot application runner (macOS/Linux). Windows uses start-runner.cmd.
# No package manager is required: it runs the TypeScript entry point with the tsx
# binary from node_modules, falls back to npx and only then to pnpm.
#
# The one-window flow is the default: when a browser is already listening on the debugging port
# (opened by start-browser.command) the runner attaches to that window instead of launching its own,
# so the Google sign-in you made there is accepted. When nothing is listening, it offers to open that
# window, and otherwise launches its own Edge window exactly as before.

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
# The same resolution as runner/launcher.mts: an explicit endpoint wins over the port.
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

if listening; then
  printf 'A browser window is already listening on port %s: the runner attaches to it.\n' "$PORT"
elif [ -t 0 ] && [ "${JOBPILOT_LAUNCHER_NO_PROMPT:-}" != "1" ]; then
  # No window yet: offer to open the one to sign in to, instead of a second automation-controlled one.
  read -r -p "Open the JobPilot browser window now and sign in to Google there? [Y/n] " reply
  case "$reply" in
    [Nn]*) printf 'Starting the runner with its own browser window instead.\n' ;;
    *)
      "$(dirname "$0")/start-browser.command" || true
      for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
        listening && break
        sleep 1
      done
      ;;
  esac
fi

# --- how to start the runner ----------------------------------------------------

if [ -x node_modules/.bin/tsx ]; then
  runner=(node_modules/.bin/tsx runner/selected.mts)
elif command -v npx >/dev/null 2>&1; then
  runner=(npx --no-install tsx runner/selected.mts)
elif command -v pnpm >/dev/null 2>&1; then
  runner=(pnpm run selected)
else
  fail "no way found to run the TypeScript entry point: no node_modules/.bin/tsx, no npx and no pnpm. In this folder run: npm install   and then start this launcher again."
fi

# JOBPILOT_LAUNCHER_DRY_RUN=1 prints the command above without opening the browser.
if [ "${JOBPILOT_LAUNCHER_DRY_RUN:-}" = "1" ]; then
  printf '[dry run] would start the runner with: %s\n' "${runner[*]}"
  if listening; then
    printf '[dry run] the runner would attach to the browser already on port %s.\n' "$PORT"
  else
    printf '[dry run] no browser on port %s, so it would offer to open the JobPilot window first.\n' "$PORT"
  fi
  exit 0
fi

printf 'Starting the JobPilot runner: %s\n' "${runner[*]}"
exec "${runner[@]}" "$@"
