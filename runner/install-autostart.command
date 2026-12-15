#!/bin/bash
# Installs the JobPilot runner LaunchAgent (macOS only). Off by default: nothing starts at
# login until you run this once.
#
# The agent runs the SAME one-click launcher (runner/jobpilot-apply.command) in CDP-attach
# mode: Edge comes up at login with the remote debugging port on the runner's profile
# (~/.cache/jobpilot-playwright), and the runner attaches to that window. It never touches
# your everyday browser profile and never closes a window.
#
# The runner's output goes to ~/Library/Logs/com.jobpilot.runner.log.
# To remove it: runner/uninstall-autostart.command.

set -u

fail() {
  printf 'JobPilot autostart: %s\n' "$1" >&2
  exit 1
}

[ "$(uname -s)" = "Darwin" ] || fail "this installer is for macOS LaunchAgents."

# Work from the repo root (this installer lives in runner/).
REPO="$(cd "$(dirname "$0")/.." && pwd)" || fail "cannot open the JobPilot folder next to this installer."
TEMPLATE="$REPO/runner/com.jobpilot.runner.plist"
[ -f "$TEMPLATE" ] || fail "runner/com.jobpilot.runner.plist is missing from this checkout."

mkdir -p "$HOME/Library/LaunchAgents" "$HOME/Library/Logs" \
  || fail "cannot create ~/Library/LaunchAgents or ~/Library/Logs."

DEST="$HOME/Library/LaunchAgents/com.jobpilot.runner.plist"
# A previous copy is unloaded first, so the new one is the only agent.
if [ -f "$DEST" ]; then
  launchctl unload "$DEST" >/dev/null 2>&1 || true
fi

# The template carries placeholders because launchd does not expand ~ and the repo can live anywhere.
sed -e "s|__REPO_DIR__|$REPO|g" -e "s|__HOME_DIR__|$HOME|g" "$TEMPLATE" > "$DEST" \
  || fail "cannot write $DEST."
chmod 644 "$DEST"

launchctl load "$DEST" || fail "launchctl load failed for $DEST. Check the file and start this installer again."

printf 'JobPilot autostart installed: Edge comes up at login and the runner attaches to it.\n'
printf 'The runner log is %s. To remove: runner/uninstall-autostart.command\n' \
  "$HOME/Library/Logs/com.jobpilot.runner.log"
