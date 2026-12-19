# Changelog

## 2026-12-19 (later)
- One-click **Calibrate**: Live records 2 bars natively, the device lines it up with what it heard (FFT cross-correlation) and sets Latency; it puts everything back afterwards and copies the value to linked devices.
- Timeline clicks and drags now only select. CAPTURE (pedal) or double-click makes the clip. Starting the transport, or clicking right of "now", clears the selection.
- Snap: No snap / nearest / up / down. Clicking a bar in the timeline rounds the capture to 1, 2, 4, 8 or 16 bars. Device widened to 500 px.

## 2026-12-19
- First version: rolling capture with a beat-position channel, captures cut on the bar lines, a WAV with a warp marker on every bar, a clip in the next free slot.
- Interface latency compensation (56.75 ms measured on the dev computer), plus automatic compensation for plugins placed before the device.
- Launch in phase: the loop starts at the right bar of the phrase.
- New layer / New layer + FX / Free layer / This track destinations. The input track is kept on monitor In; Monitor via Live or Interface.
- Fix: `plugin~ 2` / `plugout~ 2` passed only the right channel. Changed to `plugin~ 1 2` / `plugout~ 1 2`.
- Live timeline display (v8ui) and one-tap 1/2/4/8/16-bar capture buttons; click a bar in the timeline to capture from it.
- Link: Off / All / Sel (selected track only). New layers no longer steal the selection.
- Portable capture folder: `<User Library>/Samples/Captured Audio`, found from where the device was loaded. `install.sh`.
