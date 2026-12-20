#!/bin/bash
# Install Capture Audio and Capture Notes into an Ableton User Library (macOS).
#
#   ./install.sh                       # default User Library (~/Music/Ableton/User Library)
#   ./install.sh "/path/to/User Library"
#   ./install.sh --template            # also add "Capture Layers (dev computer).als" to Templates (reference only)
#   ./install.sh --scripts ~/Projects/ableton-harness/scripts   # also copy the ableton-js test helpers
#
# Safe to run again after `git pull`: it overwrites the device file. Live picks up the new version the next
# time the device is loaded (open a new set, or delete and re-add the device on a track).
set -euo pipefail
cd "$(dirname "$0")"

UL="$HOME/Music/Ableton/User Library"
TEMPLATE=0
SCRIPTS=""
while [ $# -gt 0 ]; do
  case "$1" in
    --template) TEMPLATE=1 ;;
    --scripts) SCRIPTS="$2"; shift ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) UL="$1" ;;
  esac
  shift
done

if [ ! -d "$UL" ]; then
  echo "No User Library at: $UL"
  echo "Find yours in Live: Settings > Library > Location of User Library, then run: ./install.sh \"<that path>\""
  exit 1
fi

DEV_DIR="$UL/Presets/Audio Effects/Max Audio Effect"
MIDI_DIR="$UL/Presets/MIDI Effects/Max MIDI Effect"
CAP_DIR="$UL/Samples/Captured Audio"
mkdir -p "$DEV_DIR" "$MIDI_DIR" "$CAP_DIR"
cp "device/Capture Audio.amxd" "$DEV_DIR/Capture Audio.amxd"
cp "device/Capture Notes.amxd" "$MIDI_DIR/Capture Notes.amxd"
echo "Installed device  -> $DEV_DIR/Capture Audio.amxd"
echo "Installed device  -> $MIDI_DIR/Capture Notes.amxd"
echo "Capture folder    -> $CAP_DIR"

if [ "$TEMPLATE" = 1 ]; then
  mkdir -p "$UL/Templates"
  cp "templates/Capture Layers (dev computer).als" "$UL/Templates/Capture Layers (dev computer).als"
  echo "Template          -> $UL/Templates/Capture Layers (dev computer).als"
fi

if [ -n "$SCRIPTS" ]; then
  mkdir -p "$SCRIPTS"
  cp tools/ableton-js/*.mjs "$SCRIPTS/"
  echo "ableton-js helpers -> $SCRIPTS"
fi

echo
echo "Next: in Live, open the browser at User Library > Presets > Audio Effects > Max Audio Effect"
echo "and drop Capture Audio on each input track. Then press Calibrate on one of them (docs/SETUP.md, step 4)."
echo "For MIDI tracks: User Library > Presets > MIDI Effects > Max MIDI Effect > Capture Notes, first in the chain."
