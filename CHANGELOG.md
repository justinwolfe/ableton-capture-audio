# Changelog

## 2027-01-01
- **A website** in `docs/`: landing page, playable demo and the full user guide. It replaces `docs/guide.html`. The pictures of the window are drawn by `src/window.js` itself with made-up playing.

## 2026-12-31
- **Capture with the transport stopped: the free take.** Play without pressing play in Live, then CAPTURE: everything since the last pause of 8 seconds or more becomes a raw clip, on the same layers as always. Audio is unwarped and unlooped from a file cut 0.5 s before the first sound; notes keep their timing at the current tempo, unquantized, no loop. Nothing is launched, so the transport stays stopped. Up to about 2 minutes 25 for audio, 10 minutes for notes.
  - Link works as usual: whoever played gets a clip, and all clips share one start. Checked in Live on test tracks (a click and a note fired together): 12 of 12 notes 1.7 ms from their clicks, no drift. Undo takes the whole take back.
  - The device and the window show the take in seconds, and CAPTURE shows its length. If nothing was played since the stop (a last chord ringing out doesn't count), a press takes bars as before. Click the readout to switch between the take and the bars; choosing a length switches to bars.
  - Playing on after a free take: the next press takes only the new part.
  - `tests/free_test.js`
- **Fixed: "Only ~4 bars of history" when capturing from the exact spot where playback was started** (for example bars 1-4 from a standing start) on a track with latency 0. `tests/start_test.js`
- **Fixed: padding before the loop could include minutes of time spent stopped**, if playback had been stopped shortly before. The loop itself was right.

## 2026-12-24
- **Fixed: changing the length from the floating window while the bars were moved** only showed after moving them again. The highlight now resizes at once, whichever device the length is changed on. A new length also replaces a block dragged in the window, as it already did on the device.
- **Fixed: Move could pick the wrong bars** when its device was off screen and playback had restarted from another place. The length button now also stays lit in the window while the bars are moved, and moved bars are dropped if the song jumps back to before them.
- **Move: slide the bars a press takes, earlier or later, from a knob.** New mappable control next to Window: 0 is now, -3 is three bars earlier, up to 16. The highlight moves on every device and in the window, and any CAPTURE takes those bars on the tracks Link says. Works with fixed knobs (position = bars before now) and endless encoders (Live's Relative modes): the picked bars stay put while the song moves on, the control keeps up with their distance, and it returns to 0 after a capture. On Push it's on the device's "More" page. Checked in Live by stepping the control in encoder-sized clicks; `tests/move_test.js`.
- **Fixed: captures longer than about a minute (16 bars with padding, or slower tempos) came out mis-timed.** Live doesn't place its usual start and end warp markers on long files, and then refused every bar line up to the loop start. Checked in Live: 71 s file, 16 bars at 94 BPM, every bar within 0.001 BPM.
- **Fixed: with Pad Off, the last bar of the loop was about 20 ms off**, because its bar line collided with Live's end-of-file marker.
- If Live ever refuses the bar lines again, the device says "Check the timing" instead of "Captured".
- The freeze fix below held overnight: 10.8 hours of continuous playback, one 0.28 s hitch, and adding a track still takes 0.24 s.

## 2026-12-23 (evening)
- **Fixed: Live froze after the set had been open for hours.** The devices looked things up in Live through short-lived objects, tens of thousands a day, and clearing them away is slow work on Live's main thread: first short hitches, then pauses of seconds, then a freeze of many minutes. Each device now reuses a small fixed set of objects. This completes the leak fix below, which had only solved half of it. Found from a process sample of the frozen Live; details in DEVELOPER.md.
- **Fixed: Undo missed a layer after a linked capture** when another track had added its layer to the left of it ("clip already gone"). Undo now looks for the clip and track by name instead of relying on the track number.
- **Fixed: a launched layer could keep its start point partway through the loop** with slow launch settings (a wait of more than 5 seconds, such as 2 bars at 84 BPM), so that playing it again later started mid-loop. Only in versions from 2026-12-23.

## 2026-12-23
- **The window can be resized**: drag an edge or corner and the lanes stretch to fit (minimum 460 × 240, so the buttons always fit). It keeps its size and place while the set is open; nothing is saved with the set.
- **Window: a lane per track.** The last 16 bars of every input on one timeline, waveforms for audio and notes for MIDI, with the bars a press would take highlighted on the tracks it would take them from. Bigger window (560 × 320 to start).
- **Window: pick bars and tracks.** Drag across lanes to select a block, click a lane for one track from that bar on, or drag along the bar numbers for every track that was playing. CAPTURE (any device, pad or pedal) or a double-click takes the selection; Undo takes all of it back. Works while playing and when stopped; Snap applies; starting playback clears a selection.
- **Fixed: Capture Notes forgot its notes when playback stopped** if its device wasn't on screen (since the 2026-12-20 performance work), so capturing after a stop said "no notes". Notes from the first second after pressing play are kept too.
- **Fixed: notes played while Live was making a track were bunched together.** Notes are now stamped with the clock the moment they arrive, in the patch. Test clip on the beat: spread ±2 ms → none measurable, also across a new-layer pause.
- The device's play/stop and tempo listeners are checked every 5 s and restarted if they stop reporting.
- Cost, measured in Live with four devices: window closed < 1 ms/s per device; open ~1.5 ms/s per device + 27 ms/s for drawing.
- **Floating window**: "Window" on any Capture device opens one window for the whole set: big readout, a playing/quiet row per input track, capture length, CAPTURE and Undo. Stays above Live and works in full screen; clicking it leaves the spacebar with Live. Any device's button toggles the same window. Checked in Live on isolated test tracks and `tests/window_test.js`.
- **Fixed a leak that slowed Live down the longer a set was open**: objects used to talk to Live were left behind when garbage-collected, and each one was called on every track change. Adding a track in the same 31-track set: 2.1–2.9 s after half an hour with the old build → 0.36–0.39 s; a complete new-layer capture pauses Live for about 0.9 s. Live's log no longer fills up (590 MB in half an hour before). Details in DEVELOPER.md.
- **One capture length for the whole set**: choosing a length (or using a round capture button) on any device changes it on every Capture Audio and Capture Notes in the set, whatever their Link setting. A set saved with different lengths settles on the most common one when it opens. No Own switch. `tests/shared_length_test.js`; checked in Live on the default template's five devices.
- **Choose a length without capturing**: the length buttons (1 bar … 16 bars) now only set the window; the small round button next to each captures that length right away (the old behaviour). The round buttons keep the "Capture 1" … "Capture 16" parameters, so existing mappings still capture. New mappable "Length 1" … "Length 16" set a length from a pad or pedal. Choosing a length clears bars picked in the timeline. `tests/length_test.js`; checked in Live.

## 2026-12-21
- **Link: Auto**: one press captures every linked track that was actually playing in those bars. Audio is judged against the track's own learned noise floor (hum, hiss and mic bleed are left out); MIDI tracks count if they have notes. Whichever device you look at says which tracks were captured, or "Nobody was playing". Bars picked by hand in Auto are captured on that track only, whatever the level. Badge: "Auto: playing" / "Auto: quiet".
- **Undo follows the last press**, not just this device's own last clip: with Sel or Auto, Undo or a double-tap on the mapped device takes back the clips other tracks made. Before, it could undo an older clip on the pressed device.
- Setup page: Link row spans both columns, its All/Own switch lines up with the others. All/Own switch checked on screen.
- Validated in Live on isolated test tracks (real idle bass, guitar and mic inputs, a guitar take as the player, a MIDI clip as the keyboard), and on 65 earlier captures (`tests/auto_test.js`, `tests/levels.json`); device-to-device logic in `tests/link_test.js`.
- **End: auto thinks in phrases**: phrases of the capture's own length from the song's bar 1 (4 bars: 1–4, 5–8 …). Pressed in the first half of a phrase it takes the phrase that just finished; in the second half it waits for the phrase you're in. Before, it allowed only one beat of lateness, so a press a bar late gave 3 bars of playing and 1 of silence. Stopped transport never waits. The readout says "waits for bar N" and counts down in bars when it's more than a bar away; the length ticks show each length's own window. Validated in Live (4 bars, 122 BPM): presses at bar 9.27 and 10.5 → bars 5–8; at 11.27 → waited, bars 9–12. `tests/end_test.js` covers the rule.

## 2026-12-20
- **Shared settings with per-track override**: every setting on the Setup page (Latency, Monitor via, Link, Launch, Snap, Pad) is shared by all Capture devices in the set; an All/Own switch next to each lets a track keep its own value. Latency and Monitor via are shared per kind (audio/MIDI). Devices sync over the bus (`shared`, `hello`/`state`); new devices join the set's values; on the first load after this update, the value most devices agree on becomes shared and devices that differ are marked Own (nothing changes). Replaces the Link `groupmode` and Calibrate `setlatency` broadcasts (still understood from older devices). Logic tested with `tests/test.js` (10 scenarios, simulated bus); messaging checked in Live on two test devices.
- Fixed: a footswitch that sends only "on" (no "off" on release) worked once and then never again: Live passes a mapped button's value to the device only when it changes, and the Capture button stayed on. The device now switches CAPTURE, the length buttons, Undo and Calibrate back off ~60 ms after each press (`releaseButton()` via `thispatcher script send <varname> 0`; the handlers ignore the 0). Diagnosed by watching the parameter while pressing the pedal: first press 0→1 made a layer, second press changed nothing.
- **Performance** (measured on Guitar, then on all three tracks):
  - Live's freeze when a track is created or deleted: **10–13.5 s → 0.3–0.4 s**. The freeze came from the devices' constant polling, not from the set. Device swaps no longer stall either.
  - Calls into Live: 125/s per device → ~2/s. Tempo, time signature, play state and the selected track are now observed (`SONG`), song position comes from the device's beat clock, and `current_song_time` is read about once a second (immediately after a play/stop or a position jump).
  - Hidden devices: ~40 ms/s of Live's main thread → ~0.1 ms/s (no display work; a 1 Hz check notices when shown, and the waveform catches up from the recording, 4 s of audio per frame).
  - Visible, stopped: 8 fps (25 fps while playing, busy or under the mouse); ~50 → ~21 ms/s.
  - Visible, playing: painting 2–8.4 ms → ~2 ms per frame (the waveform was 1,088 overlapping 1-px columns at this zoom; now combined into ≤175 2-px columns, one fill per colour), ~75 ms/s total.
  - Theme colours cached for 1 s; the status line is fitted with a cached binary search; chain latency cached 5 s.
- Fixed: with only a little audio after the loop, the last bar's warp marker didn't stick ("(warp check!)" in the status). Live refuses a marker that would make the stretch after it faster than 999 BPM, and its own end-of-file marker was still where Live guessed; `setWarpMarkers()` now moves that marker into place before pinning the bars. Validated on a 4-bar capture with 2-bar padding: markers −8 … 16 all pinned.
- Performance review (measured on Guitar): display loop ~1.3 ms per frame at 25 fps = 125 calls into Live per second per device, whether or not the device is visible; painting 0.7–5 ms per frame while visible; a 4-bar capture took 0.39 s (copy 0.20 s, file 0.03 s, clip 0.15 s); ring buffer 86 MB per Capture Audio.
- **Progress feedback**: while a clip is being made the button reads SAVING… and the readout says what's happening ("Saving 4 bars… / Writing audio", "→ Guitar L1"), with a band sweeping through the bars being saved. When Live has to make a track: "Making a new layer… · Live may pause for a few seconds", drawn *before* asking Live (150 ms head start, because Live's freeze also freezes the device's display). Undo of a layer track: UNDOING… the same way. Failures now say "Not captured" with the reason for 5 s instead of going quietly back to idle. Validated on Guitar: Writing audio → Making a new layer (Guitar L5) → ✓ Captured; Undoing → removed; fast path into Guitar L1 ✓ within ~1 s.
- Default set: Live crashed while recovering the morning's set, so the changes were re-applied to `capturer1` and saved as the new default `Templates/Capture Layers 2026-12-20.als` (Vocal L1, Guitar L1–L4, Bass DI L1 as empty layers; Link: Sel). Backup of the previous default in `Capture Audio/Backups`. New harness scripts: `ca-add-layer` (empty layer track after a source) and `ca-swap-slow` (swap the device in a set where Live stalls).
- **Padding** (Setup → Pad: Off / 1 / 2 / 4 / 8 bars, default 2): clips keep extra audio/notes on each side of the loop, outside its markers, so a window that's a little off can be fixed by dragging the loop. Validated: Guitar 2-bar capture with markers at −4, 0, 4, 8 beats and the file end pinned at 10.52 beats; MIDI 2-bar capture with notes from −4.0 to 9.0 beats and the loop at 0–8.
- Pad menu: Off / 1 / 2 / 4 / 8 bars (default 2), as much as exists on each side. Fixed: the Pad handler was named `pad`, the same as the date helper, so the menu had no effect; it's `padding` now. Validated 4 bars before the loop on Guitar.
- **Empty layers first**: New layer / New layer + FX use an existing layer track with no clips before making a new one (no track-creation freeze). Validated on Guitar → Guitar L1; Undo removed only the clip.

## 2026-12-19 (Capture Notes)
- New **Capture Notes** MIDI effect, built from the same script (`build.py --midi`). It logs incoming notes with their beat position (read from the same beat clock, accurate to one signal vector) and writes the last N bars into a new MIDI clip: notes cut on the bar lines, notes up to a 1/32 early pulled onto the first beat, sustain pedal folded into note lengths.
- Same face, readout, gestures, Undo, Snap, End, Launch and Link as Capture Audio; Link works across both devices (one press captures audio and MIDI tracks at the same bar lines). Latency is shared only between devices of the same kind.
- MIDI layers are copies of the track (same instrument and effects) with the capture device removed, No Input, disarmed. The source track stays armed and selected.
- Calibrate (MIDI): records 2 bars natively with recording quantization off and compares note by note; validated at 0.34 ms with MIDI routed from another track.
- Captures refuse windows older than the device's history or than the last jump in song position.
- Shared: layer blocks are defined per kind of track (`isLayer`), so MIDI layers never mix with audio layers.

## 2026-12-19 (UI redesign)
- New 460 px face modelled on Live's own devices: theme colours everywhere, Ableton Sans, 8 px grid, one accent colour (plus dashes and a pulse for "waiting").
- Big readout on the display (state + one detail line) and a CAPTURE button whose text follows the state: CAPTURE 4 / WAIT · 3 / ✓ DONE / UNDONE / CAPTURE SEL.
- Footswitch gestures: tap again while waiting = capture now; double-tap = cancel or undo. New mappable **Undo** button. Undo removes the layer track it created.
- Rarely-changed settings (Latency + Calibrate, Monitor via, Link, Launch, Snap) moved behind **Setup**; badges on the display show any that differ from the defaults.
- Self-describing menus ("End: auto", "→ New layer"), compact length row, Info View text for every control, Push banks, Link: Sel explains why a device is inactive, review look when the transport is stopped.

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
