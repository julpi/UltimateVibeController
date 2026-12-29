#!/bin/bash
# Runs the deck from this checkout for a while, in place of the installed login item (macOS):
#
#   tools/trial.sh start | stop | status
#
# It reuses the login item's own Node, which holds the Accessibility permission. The trial is not
# installed anywhere: `stop`, a logout or a restart of the Mac brings the normal deck back.
set -euo pipefail
NORMAL=com.vibecontroller.deck
TRIAL=com.vibecontroller.deck-trial
DOMAIN="gui/$(id -u)"
AGENT="$HOME/Library/LaunchAgents/$NORMAL.plist"
DIR="$HOME/Library/Application Support/ClaudeDeck"
PLIST="$DIR/trial.plist"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

loaded() { launchctl print "$DOMAIN/$1" >/dev/null 2>&1; }
unload() {
  loaded "$1" || return 0
  launchctl bootout "$DOMAIN/$1" || true
  for _ in $(seq 50); do loaded "$1" || return 0; sleep 0.2; done
  echo "$1 did not stop" >&2; return 1
}
normal() { loaded "$NORMAL" || launchctl bootstrap "$DOMAIN" "$AGENT"; }

case "${1:-}" in
  start)
    node_bin="$(plutil -extract ProgramArguments.0 raw "$AGENT")"
    "$node_bin" --check "$ROOT/src/main.js"
    [ -d "$ROOT/node_modules" ] || { echo "run npm install in $ROOT first" >&2; exit 1; }
    cp "$AGENT" "$PLIST"
    plutil -replace Label -string "$TRIAL" "$PLIST"
    # -replace on an array item inserts beside it, so take the old one out.
    plutil -remove ProgramArguments.1 "$PLIST"
    plutil -insert ProgramArguments.1 -string "$ROOT/src/main.js" "$PLIST"
    plutil -replace WorkingDirectory -string "$ROOT" "$PLIST"
    # Restart it after a crash, not after Quit in the menu bar.
    plutil -replace KeepAlive -json '{"SuccessfulExit":false}' "$PLIST"
    # Keep the menu bar icon already built: a fresh checkout's source looks newer than it.
    if [ -x "$DIR/menubar/DeckMenu" ]; then touch -r "$DIR/menubar/DeckMenu" "$ROOT/src/menubar/DeckMenu.swift"; fi
    unload "$TRIAL"
    unload "$NORMAL"
    trap 'echo "the trial did not start; bringing the normal deck back" >&2; unload "$TRIAL"; normal' ERR
    launchctl bootstrap "$DOMAIN" "$PLIST"
    sleep 3
    launchctl print "$DOMAIN/$TRIAL" | grep -q 'state = running'
    echo "trial deck running from $ROOT"
    ;;
  stop) unload "$TRIAL"; normal; echo "normal deck running" ;;
  status) for l in "$NORMAL" "$TRIAL"; do loaded "$l" && echo "$l: loaded" || echo "$l: not loaded"; done ;;
  *) echo "usage: tools/trial.sh start | stop | status" >&2; exit 2 ;;
esac
