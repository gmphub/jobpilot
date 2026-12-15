#!/bin/bash
# Opens the one JobPilot window (macOS/Linux). Windows uses start-browser.cmd.
# Sign in to Google in the window it opens, then start the runner: the runner attaches to this
# window instead of launching its own browser, so the forms are driven in the window you signed into.
# No package manager is required: it runs the TypeScript entry point with the tsx binary from
# node_modules, falls back to npx.

set -u

fail() {
  printf 'JobPilot browser: %s\n' "$1" >&2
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

command -v node >/dev/null 2>&1 \
  || fail "Node.js is required but was not found. Install Node 20 or newer from https://nodejs.org and start this launcher again."

[ -d node_modules ] \
  || fail "the dependencies are not installed yet. Open a terminal in this folder, run: npm install   and then start this launcher again."

if [ -x node_modules/.bin/tsx ]; then
  launcher=(node_modules/.bin/tsx runner/start-browser.mts)
elif command -v npx >/dev/null 2>&1; then
  launcher=(npx --no-install tsx runner/start-browser.mts)
else
  fail "no way found to run the TypeScript entry point: no node_modules/.bin/tsx and no npx. In this folder run: npm install   and then start this launcher again."
fi

# JOBPILOT_LAUNCHER_DRY_RUN=1 prints the command instead of opening the window.
if [ "${JOBPILOT_LAUNCHER_DRY_RUN:-}" = "1" ]; then
  printf '[dry run] would start the browser launcher with: %s\n' "${launcher[*]}"
else
  printf 'Opening the JobPilot window.\n'
fi

exec "${launcher[@]}" "$@"