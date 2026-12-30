#!/bin/bash
# Keep the independent scan clock separate from browser and mail launchers.
set -euo pipefail
umask 077
export PATH="/opt/homebrew/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
here="$(cd "$(dirname "$0")" && pwd)"
label=io.github.gmphub.jobpilot.scan-watch
target="$HOME/Library/Application Support/JobPilot/ScanWatch"
plist="$HOME/Library/LaunchAgents/$label.plist"
domain="gui/$(id -u)"
[[ "$(uname -s)" == Darwin && "$(id -u)" != 0 && $# == 1 ]] || exit 2
case "$1" in
  --remove)
    [[ -f "$plist" && "$(plutil -extract Label raw "$plist")" == "$label" ]] || exit 1
    if launchctl print "$domain/$label" >/dev/null 2>&1; then launchctl bootout "$domain/$label"; fi
    mv "$plist" "$target/disabled-$(date +%s).plist"
    exit 0 ;;
  --install|--check) ;;
  *) echo 'Usage: install-scan-watch.command --check | --install | --remove'; exit 2 ;;
esac
node "$here/scan-watch-mac.mjs" --check
[[ "$1" == --install ]] || exit 0
if [[ -e "$plist" ]] || launchctl print "$domain/$label" >/dev/null 2>&1; then
  echo 'Scan watch already installed. Inspect it before changing it.'
  exit 1
fi
mkdir -p "$target" "$(dirname "$plist")"
for f in scan-watch.mjs scan-watch-mac.mjs; do
  install -m 600 "$here/$f" "$target/$f"
  cmp "$here/$f" "$target/$f"
done
tmp="$target/install.plist"
plutil -create xml1 "$tmp"
plutil -insert Label -string "$label" "$tmp"
plutil -insert ProgramArguments -array "$tmp"
plutil -insert ProgramArguments.0 -string "$(command -v node)" "$tmp"
plutil -insert ProgramArguments.1 -string "$target/scan-watch-mac.mjs" "$tmp"
plutil -insert ProgramArguments.2 -json '"--tick"' "$tmp"
plutil -insert EnvironmentVariables -dictionary "$tmp"
plutil -insert EnvironmentVariables.PATH -string "$PATH" "$tmp"
plutil -insert StartInterval -integer 60 "$tmp"
plutil -insert RunAtLoad -bool YES "$tmp"
plutil -lint "$tmp"
mv "$tmp" "$plist"
launchctl bootstrap "$domain" "$plist"
launchctl print "$domain/$label" >/dev/null
