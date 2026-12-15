#!/bin/bash
# Starts the JobPilot application runner (macOS/Linux). Windows uses start-runner.cmd.
# No package manager is required: it runs the TypeScript entry point with the tsx
# binary from node_modules, falls back to npx and only then to pnpm.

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
  exit 0
fi

printf 'Starting the JobPilot runner: %s\n' "${runner[*]}"
exec "${runner[@]}" "$@"
