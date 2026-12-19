# Capture Audio: developer notes

> In this repo, source is in `src/`, the built device in `device/`, tools in `tools/`. Paths below that mention `~/Music/Ableton/Capture Audio/...` refer to the dev computer's working copy, and "Source/" means `src/` plus `tools/` here. New computer: see `SETUP.md`.

Capture Audio is a Max for Live audio effect that does for audio what Live's **Capture MIDI** does for MIDI. You play, hit **CAPTURE**, and the last N bars are written to a clip. The clip is cut exactly on the bar lines, has a warp marker on every bar, and starts playing in time on a new layer track. Then you keep playing.

It was built on 2026-12-19 for Live 12.4.17 Suite (bundled Max 9.1.5) on this Mac. It replaces BUFFR for the "keep that take" workflow. BUFFR is still in the template as a fallback.

---

## 1. Where everything lives

| What | Path |
|---|---|
| The device (Live loads this one) | `~/Music/Ableton/User Library/Presets/Audio Effects/Max Audio Effect/Capture Audio.amxd` |
| Captured audio files | `~/Music/Ableton/User Library/Samples/Captured Audio/` |
| Default Live Set (what File → New opens) | `~/Music/Ableton/User Library/Templates/Untitled-3.als` (**don't rename it**: Live's default-set setting points to this file name. Live names the file after the open set, which is why it's not called Capture Layers) |
| Same set, as a named template | `~/Music/Ableton/User Library/Templates/Capture Layers.als` |
| Backups | `~/Music/Ableton/Capture Audio/Backups/` |
| Source (device JS, builder, built .amxd, latency tool) | `~/Music/Ableton/Capture Audio/Source/` |
| Illustrated user guide (claude.ai artifact) | https://claude.ai/artifact/U8FKNMcMR8J8MAjtPTHBVX |
| ableton-js test helpers | `~/Projects/ableton-harness/scripts/ca-*.mjs` |

### Backups
- `previous default set - maybe this.als`: the default set you had before (`Templates/maybe this.als`, still in place and unchanged). To go back to it, open it and choose **File → Save Live Set As Default Set…**.
- `Default set - Capture Layers 2026-12-19.als`: a copy of the new default set. It's identical to `Templates/Capture Layers.als`.

---

## 2. Daily use

1. Open a new set. The default set already has Capture Audio on **Vocal**, **Guitar** and **Bass DI**, at the end of each chain.
2. Start the transport and play over whatever is running.
3. Press **CAPTURE** on any of those tracks, or a MIDI or key mapping on it (Cmd-M / Cmd-K, then click CAPTURE).
4. Each linked track you played on gets a new layer track (for example "Guitar L1", then "Guitar L2" next time). The new loop starts at the next launch quantization point, entering at the right bar of the phrase. Tracks you didn't play on are skipped.
5. Keep playing and capture again.

You never need to arm a track or change a monitor setting.

### Controls

| Control | Options | What it does |
|---|---|---|
| **CAPTURE** (big button) | button | Captures with the **last length you used**, shown as the highlighted bracket in the display. **If there's a selection in the timeline, it makes the clip from the selection instead.** Mappable. |
| **1 bar / 2 bars / 4 bars / 8 bars / 16 bars** | buttons | One tap captures that many bars right away and makes it the CAPTURE length. Each one is its own mappable parameter ("Capture 1" … "Capture 16"), so a footswitch or pad can be set up per length. |
| **Timeline display** | click / drag / double-click | **Click or drag selects bars, and creates nothing.** Click: from that bar to the end line. Drag: any range of whole bars. Both are rounded by Snap. **Make the clip** with CAPTURE (or its pedal) or by **double-clicking** the selection. Click empty space right of the white "now" line to clear it. Starting the transport clears it too, so a pedal press while you play never commits an old selection. |
| **Snap** | No snap / **Snap: nearest** / Snap: up / Snap: down | When you click a bar in the timeline, the length is rounded to 1, 2, 4, 8 or 16 bars. **Nearest** (ties round up: 3→4, 5→4, 6→8, 12→16), **up** (never leaves out the bar you clicked: 5→8, 9→16), **down** (never reaches further back than you clicked: 3→2, 7→4). With No snap you get exactly the bars you clicked. The hover caption shows "snapped from N". |
| **End** | **Auto** / Last bar / Next bar | **Auto**: if you press in the first beat of a bar (or the first half of a short bar), the capture ends at the bar line you just passed. Otherwise it waits for the next bar line, so you can press during your last bar. **Last bar** and **Next bar** always use that bar line. |
| **To** (clip goes to) | This track / Free layer / **New layer** / New layer + FX | See *Destinations* below. |
| **Monitor via** | **Live** / Interface | **Live**: you hear the track through Live as usual. **Interface**: you monitor on your audio interface (direct monitoring), so the device outputs silence and you don't hear yourself twice. It still captures everything either way. The default set has Vocal on Interface and Guitar and Bass on Live. |
| **Latency** + **Calibrate** | ms (default **56.75**) / button | Your audio interface's round-trip latency. **Calibrate** measures it on its own (see *One-click calibration* below) and copies it to linked devices. Plugins placed *before* the device are compensated automatically on top of this. Don't use the Overall Latency Live shows in Settings: on the dev computer it's 7.42 ms against a real 56.75 ms. |
| **Launch** | on | Starts the new clip in time with the song. |
| **Link** | Off / **All** / Sel | **Off**: only this device, and only its own buttons. **All**: pressing any button on any linked device captures every linked track at the same bar lines (tracks you didn't play on are skipped). **Sel**: pressing any button on any linked device captures **only the selected track**. Selecting one of a track's layers counts as selecting that track. All and Sel are one shared setting: switch it on any device and every linked device follows. New layer tracks no longer steal the selection. |

The text line at the bottom of the device shows what happened, for example "Captured 4 bars -> Guitar L2 slot 1, playing (enters at beat 9)".

### The display
The dark strip shows the last 16 bars and the bar in progress, scrolling with the song:
- **Bar numbers** across the top are your song's bars.
- **The waveform** is your input, *already shifted by the latency*, so it sits exactly where it will be cut. It's brighter inside the region a press would capture.
- **The white line** is "now" (the newest audio, aligned to the grid).
- **The orange line** is where a capture pressed now would end. It's **solid** if that bar line has already passed (an instant capture) and **dashed** if the capture would wait for it (Auto later in a bar, or Next bar).
- **The shaded region** is what CAPTURE would take. The caption at the top right says the same in words, for example "4 bars -> bars 21-24 (waits for bar line)".
- **The small markers along the bottom**, labelled 1, 2, 4, 8 and 16, show where each length would start. The current CAPTURE length is drawn in red.
- **Hovering** over an earlier bar previews "Click to select N bars" (rounded by **Snap**). **Clicking or dragging** makes a **blue selection** with handles, captioned for example "Bars 1-4 (4, snapped from 5)". It stays put while the transport is stopped, so you can review and adjust it. **CAPTURE** or a **double-click** turns it into the clip. A click inside the selection keeps it, and a click right of "now" clears it.
- **A waiting capture** pulses. **A finished capture** flashes cyan, and the result message shows at the bottom left for a few seconds.
- The display only has history from the moment the device loaded, at most 150 s.

### Destinations
- **New layer** (default): makes a new plain audio track for every capture. The track has No Input, monitor on Auto, the source track's color and the source track's output routing. In the template the source tracks output to FULL MIX, so the new track lands inside that group. New tracks go at the end of the source track's *layer block* (see below), named `<track> L1`, `L2`, and so on.
- **New layer + FX**: duplicates the source track, plugins included, then removes Capture Audio and any clips from the copy, disarms it and sets it to No Input / Auto. Use this with Capture Audio placed **first** in the chain: it captures your dry DI, and the copy plays it back through the same amp and effects, which you can still change later. Live has no way to move a track through its API, so this copy always appears directly to the right of the source track.
- **Free layer**: reuses the first idle track in the layer block. If there isn't one, it makes a new layer.
- **This track**: puts the clip on the input track itself. The input track stays on monitor In, so you won't hear the clip there. The status line warns you about this.

**Layer block:** the run of audio tracks directly to the right of an input track whose input is set to **No Input**. A track with a live input (your next instrument) ends the block. That's why Guitar layers never land on Bass DI.

### Things to know
- **The transport must be running.** The bar grid comes from Live's transport.
- **History:** 150 seconds of history per device. At 110 BPM in 4/4 that's about 68 bars.
- **Memory:** about 86 MB per device at 48 kHz (3 channels of 32-bit float).
- **Files:** captures are 32-bit float WAVs in `Samples/Captured Audio`. **File → Collect All and Save** copies them into a project.
- **Undo:** each capture is several undo steps, because Live records the track creation, the clip and the warp markers separately.
- **Placement:** put the device **at the end** of the chain to capture processed sound (the default), or **first** to capture dry signal.

---

## 3. Template setup (to rebuild it or add an input)

For each input track you want to capture from:
1. Drag **Capture Audio** from User Library → Presets → Audio Effects → Max Audio Effect onto the track: at the end of the chain for processed sound, first for dry.
2. Set **Monitor via** to *Live* or *Interface*, depending on how you listen to that input.
3. Leave **Link** on if it should capture together with the others.
4. You don't need to touch the track's monitor switch. The device sets its own track to monitor **In** when it loads and on every capture. It only does this on tracks that have an input.
5. Save: **File → Save Live Set As Default Set…**, or **Save Live Set As Template…**.

How the current default set was made: it's "maybe this.als" plus Capture Audio on Vocal (after BUFFR and LittleAlterBoy), Guitar (after Tuner, BUFFR, GS-5 and AmpliTube 5) and Bass DI (after Tuner and Guitar Rig 6). All three are monitor In, Linked, and Latency 56.75 ms. Vocal is on Interface; Guitar and Bass are on Live. Vocal's monitor was previously **Off**; it's now In, with the device silent.

---

## 4. How it works (for future changes)

### Signal path (in the .amxd patch)
```
plugin~ 1 2 ┬──> *~ gain ──> plugout~ 1 2              (gain = 1 or 0, set by Monitor via, 30 ms ramp)
            │
            └──> record~ <ring> 3 @loop 1            ch1 = L, ch2 = R, ch3 = beat position
                       ▲
plugphasor~ (beat phase, sample-accurate) ─┐
plugsync~ outlet 7 (song position in beats, scheduler rate) → sig~ ─┤
                                           └─> pos = (trunc(coarse − phase + 0.5) % 64) + phase
record~ sync outlet → snapshot~ → v8 (write-head position on demand)
buffer~ <ring>  (150 s × 3 channels)        buffer~ <out> (2 channels, sized per capture)
live.thisdevice / dspstate~ → v8 (start-up and sample rate)
r capaudio_bus → v8 (linked captures from other devices)
```
- **Channel 3** stores song position mod 64 beats plus the exact beat phase. Kept that small, a 32-bit float is precise to about 4e-6 beats. The true song position is recovered by unwrapping it against `current_song_time`.
- Buffer names are generated per device instance in JS, then sent as `name` / `set` messages, so several devices don't collide.

### Capture algorithm (`capture_audio.js`, embedded in the `v8ui` that draws the display)
1. Read the write head (snapshot~ on record~'s sync output) and the newest sample's song position.
2. Choose the end bar line **E** from the End at mode. If it hasn't been reached yet, schedule a timer for E plus the latency plus about 80 ms.
3. **Latency in beats** = (Latency ms / 1000 + chain latency in samples / sample rate) × tempo / 60. Chain latency is the sum of `latency_in_samples` for the active devices that come before this one in each chain level, which also covers devices inside racks.
4. Walk **backwards** through channel 3 from the newest sample, adding up the position change per sample.
   - Forward steps between 0 and 0.25 beats count as real time. This absorbs a known plugphasor~ hiccup where the phase sits at 0 for a few vectors and then catches up.
   - Negative or large jumps (arrangement loop wraps, relocating the playhead) count as no time.
   - Each bar line is located as (later sample) − round((position − target) / samples-per-beat), so even a target inside a hiccup lands on the right sample.
5. Copy samples from S to E (both shifted by the latency) into the out buffer, and track the peak level. A *linked* capture skips silent tracks (peak below 0.0003). The device you pressed always captures.
6. Write the WAV (`writewave`, `format float32`), then poll with `File` until it's on disk.
7. Pick the destination track and slot. The slot is the selected scene's if it's empty, otherwise the next empty one, otherwise a new scene. Then call `create_audio_clip(path)`.
8. Turn warping on, remove Live's guessed warp markers, and add a marker at every bar line. `clip.call("add_warp_marker", {beat_time, sample_time})` works when passed a plain JS object. Then set the loop to 0…bars×barLen and name the clip "N bars hh:mm:ss".
9. **Launch in phase:** T = next launch quantization point, offset = (T − S) mod loop length. Set `start_marker = offset`, then `fire()`. About half a beat after T, set `start_marker` back to 0 and call `move_playing_pos(offset)` in the same tick: moving the start marker on a playing clip shifts playback by the same amount, so this undoes that shift. A check 500 ms later corrects any remaining phase error.
10. **Link:** `messnamed("capaudio_bus", "job", origin, id, E, bars, barLen, mode)`. In All mode (1) every linked device schedules the same E. In Sel mode (2) only the device for which `selectedIsMine()` is true does: its own track, or a No Input layer track in its block. A capture in Sel mode always goes ahead, even if silent. The device you pressed handles its own capture directly, not through the bus. Changing Link to All or Sel sends `groupmode`, and other devices that aren't Off copy it into their own parameter through `linkparam`. `placeClip` remembers the selected track and selects it again after a layer track has been created.

### One-click calibration (`calibrate()` … `calFinish()` in the JS)
1. Remember the state: transport, arm, launch quantization, and the Device On of each device before this one at track level.
2. Switch those devices off, so the ring hears the raw input Live records. A deactivated device adds no delay: measured 56.76 ms with a Limiter (256 samples) switched off, the same as with no plugin. If quantization is None, set it to 1 bar, because the recording must start on a bar line. Arm the track and start the transport if it's stopped.
3. Fire an empty slot (`pickSlot`) to session-record. When `is_recording` goes to 1, the recording started on bar R0 = floor(song time / bar). Once 2 bars have passed, fire again to end it at the next launch point. Read `file_path`, then `buffer~ replace` it into the `---capcal` buffer and poll until the frame count stops changing.
4. Take bar R0+1 from the ring at latency 0 (`walkTargets`). High-pass both signals with a first difference, which removes hum. Then cross-correlate them with a radix-2 FFT in JS: about 130 ms for 2 bars at 48 kHz.
5. Latency = −(match position − nearest bar line) ÷ sr. Reject if match quality is below 0.5, if the match isn't on the expected bar, or if the result is outside −50…500 ms. In those cases it tells you and leaves Latency unchanged.
6. Put everything back in `calFinish` on every path, success or failure: delete the clip, stop it if still recording, switch the devices back on, restore quantization, arm and transport. Set the Latency parameter (`latparam`). If Link isn't Off, broadcast `setlatency`, which linked devices copy unless they're Off.

### Gotchas found while building it
- `plugin~` and `plugout~` arguments are **channel numbers**, not a channel count: `plugin~ 2` means "channel 2 only". Use `plugin~ 1 2` / `plugout~ 1 2`. The first builds used `plugin~ 2`, which passed only the right channel and recorded only one side. Fixed on 2026-12-19. The default set refers to the library .amxd rather than embedding a copy, so it picked up the fix without being saved again.
- A `LiveAPI` object made before Live has finished loading the device is dead (`id` 0) and returns zeros forever. The display's song object is recreated whenever its id is 0, which fixed a timeline that showed bar -10.
- Live's "Overall Latency" (Settings → Audio) is not the number to use. On the dev computer it reads 7.42 ms at 128 samples, but the measured offset is 56.75 ms (input through "Ableton In", output through an aggregate device). Always measure.
- Captures are written to `<User Library>/Samples/Captured Audio`, worked out from `patcher.filepath` (the part before `/Presets/`). `buffer~ writewave` can't create folders, so `install.sh` creates it.
- `live.thisdevice` has to be saved as a `newobj` box (text `live.thisdevice`), not as its own maxclass, or it never fires.
- A v8 `Task` that nothing references can be garbage-collected before it fires. All timers go through `later()`, which keeps a reference until the timer has run.
- The `v8` textfile needs `"filename": "none", "flags": 0, "embed": 1`. With a real filename, Max looks for the file on disk and the device stays dead.
- Live's transport isn't delayed by plugin delay compensation as the device sees it. Measured: a Limiter with 256 samples of latency before the device made captures 255 samples late until the chain latency was added.
- Session routing from one track to another (output of one into another's input) arrives sample-aligned: no latency is needed for internal sources. The 56.8 ms is purely the audio interface.
- ableton-js `sendCommand` can only pass keyword arguments, so LOM calls with positional arguments (`delete_track`, `create_audio_clip`, `move_playing_pos`) fail from ableton-js but work fine from Max JS.

### Building and editing the device
`src/build.py` creates the .amxd from scratch. It lays out the patch as JSON with `capture_audio.js` embedded, adds the `ampf…meta…ptch` header, and writes the file.
```
python3 build.py "/path/to/Capture Audio.amxd"
```
Then reload the device in Live. Devices already in a set keep their embedded copy until you replace them. Each control in the patch is a `live.*` parameter, and the value goes to the JS through `prepend <function>` (`pressed`, `quick <n>`, `calibrate`, `link`, `snap`, `bars`, `endmode`, `dest`, `hear`, `launch`, `link`, `latency`).

**The display** is the same script: it runs in a `v8ui` (500 × 169 device, display at 104,6 sized 390 × 98). Every 40 ms a `Task` calls `updatePeaks()`, which reads only the samples written since the last frame (channels 1–3 of the ring). It shifts each sample to its latency-corrected beat position and keeps a peak per 1/16 beat in an 8192-slot ring. It also reads tempo, time signature and position through one cached `LiveAPI`, and caches the chain latency for 2 s. `paint()` draws with `mgraphics`; mouse handling is in `onidle`, `onidleout`, `onclick`, `ondrag` and `ondblclick`. `VIEW.sel` holds the selection in song beats, and `commitSelection()` turns it into a normal job (`trigger(n, E)`), so Link All and Sel apply to selections too. Colors are in the `C` table near the end of the JS. `WINDOW_BARS` sets how many bars are visible.
For debugging, set `DEBUGLOG = true` in the JS. Every log line is then appended to `Samples/Captured Audio/.capture_audio_log.txt`. This was used during development because the Max console wasn't reachable.

### ableton-js test helpers (`~/Projects/ableton-harness/scripts`)
- `ca-reload {track}`: replaces Capture Audio on a track with the current library version.
- `ca-test-capture {track, bars, end, dest, launch, latency, link, wait}`: sets the device's parameters, presses CAPTURE, and lists the resulting clips and their warp markers.
- `ca-phase {n}`: prints the song position minus the clip position for playing CA clips, to check phase.
- `ca-latency-probe {channel, latency}`: records an input natively *and* captures it, so you can cross-correlate the two (see below). It expects an audio track named `CA Test` with Capture Audio on it.

---

## 5. Validation log (2026-12-19)

| Test | Result |
|---|---|
| Click source routed into a test track; capture 1, 2, 4 and 8 bars (Last / Next / Auto) | Onsets within ±1 sample of the grid. Lengths exact (104727 or 104728 samples per bar at 110 BPM / 48 kHz). One warp marker per bar. |
| Display and one-tap buttons (Scarlett 2 test track, 110 BPM) | The timeline showed song bars 265–279 with the region and dashed end line. "2 bars" captured 2 bars and set the CAPTURE length to 2. Clicking bar 286 captured 6 bars with 7 bar markers. |
| Link: Sel (two test tracks on Scarlett 2, plus the real Vocal/Guitar/Bass DI) | Setting Sel on one device switched all five. With CA B selected, pressing "1 bar" on CA A captured only CA B; Bass DI, which had signal, stayed out. A new layer (CA B L1) didn't take the selection, and selecting CA B L1 and pressing again captured CA B into L2. |
| One-click Calibrate (Scarlett 1 test track with a Limiter before the device, transport stopped, global quantization 2 bars) | 56.76 ms in each of 5 runs, match quality 1.00, against 56.75 ms measured by hand. Afterwards the Limiter was back on, the track disarmed, the transport stopped, no clip left over. With Link All, Vocal, Guitar and Bass DI all took 56.76 ms. (One earlier run, before the guards were added, gave -143 ms and could not be reproduced. The bar and plausibility checks now reject a result like that.) |
| Linked capture on two tracks plus one silent track | Two identical files (difference 0.0). Silent track skipped. |
| Launch in phase (start marker plus move_playing_pos) | Phase error 0.000 beats, steady for more than 20 s. Start marker back at 0. |
| MV7 mic vs Live's own recording of the same input, cross-correlated | Latency 0: capture 2725 samples late. Latency 56.77 ms: **+1 sample**. |
| Scarlett 1 (Guitar) and Scarlett 2 (Bass DI), same method | Both 2724 samples late at Latency 0, which is **56.75 ms**. Bass needed hum filtered out (high-pass above 3 kHz) before correlating, because 60 Hz hum gives a false match every 800 samples. All three template tracks are set to 56.75 ms. |
| Limiter (256-sample lookahead) placed before the device | Without chain compensation: 255 samples late. With it: 0. |
| Monitor via → Interface | Track output meter 0.90 → 0.00 while capture continued. |
| New layer twice; New layer + FX | Tracks created with No Input, Auto, output and color copied, launched. The + FX copy kept its Limiter and lost Capture Audio. |
| In the real template: Guitar → New layer | "Guitar L1" created inside FULL MIX, output FULL MIX, No Input, Auto. (Test track removed afterwards.) |

The latency will change if you change Live's buffer size or audio interface. Re-measure if that happens.

### How to re-measure latency
1. Put a test audio track with Capture Audio on it.
2. Run `ca-latency-probe {"channel": "<input>", "latency": 0}`. It records natively and captures at the same time.
3. Run `python3 tools/measure_latency.py "<native recording>" "<newest capture>" <bpm>`, or do it by hand: cross-correlate the native recording (in the Temp Project's `Samples/Recorded`) against the newest capture, starting from the matching beat. High-pass both signals first, so mains hum can't cause a false match. The lag in samples ÷ 48 = the ms to enter in Latency. A negative lag means the capture is late, so raise Latency.

---

## 6. Ideas for later
- Capture to the Arrangement at the original song position, as well as to Session.
- A "Capture all" button that isn't tied to any one track (or a control-surface script button for Push).
- Automatic latency calibration from a native recording, built into the device (the probe above, turned into a button).
- Captures that follow time-signature changes mid-song (right now the bar length comes from the current signature).
- Saving captures into the set's own project folder (the Live API doesn't expose the set path, so they go to the User Library for now).
- Option to start the loop only at the top of the phrase instead of entering partway through.
