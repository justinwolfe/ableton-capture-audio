# Capture Audio

**[Website and user guide](https://justinwolfe.github.io/ableton-capture-audio/)**: what it does, a playable demo, how to install and use it. This README is the overview and the development side.

Capture Audio is a Max for Live audio effect for Ableton Live 12 that does for audio what **Capture MIDI** does for MIDI. Play first, then tap a button. The last 1, 2, 4, 8 or 16 bars become a clip that is cut exactly on the bar lines, has a warp marker on every bar, and starts looping in time on a new layer track.

- A **rolling 150-second recording** runs on each input track, with Live's beat position stored alongside every sample, so cuts land on the exact sample.
- A **live timeline** in the device shows your last 16 bars on the song grid, exactly what a press would capture, and where it will end. Click or drag bars to select, then CAPTURE.
- A **floating window** for the whole set, opened from any device: the last 16 bars of every input on one timeline, length, CAPTURE and Undo, above Live and in full screen. Drag a block of bars and tracks to capture exactly that.
- **Move**, mappable to a knob or an endless encoder, slides the bars a press will take back in time, up to 16 bars.
- **Works with the transport stopped too:** play freely, press CAPTURE, and everything since the last long pause becomes a raw clip (no warping, no loop) on a layer, audio and MIDI lined up with each other.
- **Length buttons** choose the window, and a round button next to each captures that length in one tap (all can be mapped separately) and a **CAPTURE** button that repeats your last length. On one footswitch: tap to capture, tap again to capture now, double-tap to take it back.
- **Set once, override where needed:** Setup-page settings are shared by all Capture devices in the set; any track can switch a setting to Own.
- **Looks and reads like a stock Live device:** theme colours, Ableton Sans, a big state readout ("Waiting · 3 beats", "✓ Captured 4 bars"), rarely-touched settings behind **Setup**, Info View text on every control and Push banks.
- **Link: Auto / All / Sel / Off:** capture whichever tracks were actually playing, every linked input, only the selected track, or just this device.
- **New layer** tracks are created next to the input automatically: playback-only, routed and coloured like their input.
- **Monitor via Live or Interface:** it captures whether or not the track is armed, and can stay silent when you use direct monitoring.
- **Latency compensation:** your interface's round trip, measured with **one-click Calibrate** on each computer, plus any plugins before the device, which it reads from Live automatically.

**Capture Notes** is the same device for MIDI tracks: a MIDI effect that keeps a log of the notes you play, each stamped with its exact beat position, and turns the last N bars into a MIDI clip cut on the bar lines, with the same display, buttons, gestures, Link, Snap and layers. With Link on, one footswitch captures your audio tracks and your MIDI tracks at the same bar lines.

## Setting it up
New computer: **[docs/SETUP.md](docs/SETUP.md)**. In short:
```
git clone https://github.com/justinwolfe/ableton-capture-audio.git && cd ableton-capture-audio && ./install.sh
```
Then add the device to your input tracks and press **Calibrate** once (step 4).

## Repo layout
| Path | What |
|---|---|
| `device/Capture Audio.amxd` | The audio device, which `install.sh` copies into your User Library |
| `device/Capture Notes.amxd` | The MIDI device (built from the same script with `--midi`) |
| `src/capture_audio.js` | All of the logic and the display (runs in a `v8ui` inside the device) |
| `src/window.js` | Draws the floating window (a second `v8ui`, embedded in both devices) |
| `src/build.py` | Builds either `.amxd` from scratch: the patch layout, controls and parameters, with the JS embedded (`--midi` for Capture Notes) |
| `install.sh` | Installs the device and creates the captures folder. Optional: `--template`, `--scripts` |
| `templates/Capture Layers (dev computer).als` | The dev computer's default set with the device set up (for reference) |
| `tools/measure_latency.py` | Manual fallback for Calibrate: works out the Latency value from a native recording and a capture |
| `tools/ableton-js/*.mjs` | Test helpers for the ableton-js harness: reload the device, trigger captures, check phase, probe latency |
| `docs/SETUP.md` | Setting up a new computer |
| `docs/DEVELOPER.md` | How it works inside, the problems hit while building it, validation log, ideas |
| `docs/index.html` | The website: landing page and user guide, served by GitHub Pages from `docs/` (with `docs/img` and `docs/fonts`) |

## Making changes
```
# edit src/capture_audio.js or src/build.py, then:
python3 src/build.py "device/Capture Audio.amxd"
python3 src/build.py --midi "device/Capture Notes.amxd"
./install.sh
# reload the device in Live, test, commit
```
