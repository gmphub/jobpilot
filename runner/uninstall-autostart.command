#!/bin/bash
# Removes the JobPilot runner LaunchAgent (macOS only): the runner no longer starts at login.
#
# It does NOT close any window and does NOT delete any profile: your Edge window stays yours,
# and the runner's profile directory (~/.cache/jobpilot-playwright) is left untouched.

set -u

fail() {
  printf 'JobPilot autostart: %s\n' "$1" >&2
  exit 1
}

DEST="$HOME/Library/LaunchAgents/com.jobpilot.runner.plist"
if [ -f "$DEST" ]; then
  launchctl unload "$DEST" >/dev/null 2>&1 || true
  rm -f "$DEST" || fail "cannot remove $DEST."
  printf 'JobPilot autostart removed: the runner no longer starts at login.\n'
else
  printf 'JobPilot autostart was not installed; nothing to remove.\n'
fi
