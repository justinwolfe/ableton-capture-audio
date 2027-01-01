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
| Website and user guide (`docs/index.html`, GitHub Pages) | https://justinwolfe.github.io/ableton-capture-audio/ |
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

### The face (redesigned 2026-12-19, after a review of Ableton's own devices)
Left: the big **CAPTURE** button, then **End** and **→ To** menus, then **Undo** and **Setup**. Right: the timeline with a readout on top, and a row of length buttons under it. Everything uses Live's theme colours and Ableton Sans, so it follows your theme like the stock devices.

**CAPTURE gestures** (the same on a footswitch mapped to it):
| Gesture | What happens |
|---|---|
| **Tap** | Captures the last N bars (N is on the button: "CAPTURE 4"). If there's a timeline selection, makes the clip from the selection ("CAPTURE SEL"). |
| **Tap again while waiting** | Capture now: stops waiting and ends at the bar line that has already passed. |
| **Double-tap** (two taps within 0.4 s) | Take it back: cancels a waiting capture, or undoes the capture just made. Undo deletes the layer track it created (if it holds only that clip), otherwise just the clip. With Link on, linked devices undo theirs too. |

A single tap acts 0.4 s after the press (to see whether a second tap follows), but the bar lines are worked out from the moment you pressed, so the timing is the same as an instant press. The length buttons act at once.

The button text follows the state: **CAPTURE 4**, **WAIT · 3** (beats left), **✓ DONE**, **UNDONE / CANCELLED**, **CAPTURE SEL**.

| Control | Options | What it does |
|---|---|---|
| **CAPTURE** | button | See above. Mappable ("Capture"). |
| **1 bar … 16 bars** | buttons | Choose the capture length; the lit one is current. Captures nothing. Mappable ("Length 1" … "Length 16"). They act as one selector: `setLength()` / `syncLengths()` keep exactly one lit, and the hidden `Bars` parameter is what the set, Push and automation use. (live.tab ignores `spacing_x` inside Live, so it could not leave gaps for the round buttons.) |
| **● next to each length** | buttons | One tap captures that many bars right away and makes it the length. Mappable ("Capture 1" … "Capture 16"). |
| **End** | **End: auto** / last bar / next bar | **Auto** (phrase-aware, 2026-12-21): phrases of the capture's length counted from the song's bar 1. Pressed in the first half of a phrase → the phrase that just finished; second half → waits for the phrase you're in (`predictEnd(musical, bl, playing, nb)`). Stopped: never waits (first half → last phrase, otherwise the last bar line). Last bar / Next bar unchanged. |
| **→ To** | This track / Free layer / **New layer** / New + FX | See *Destinations*. |
| **Undo** | button | Same as double-tapping CAPTURE. Mappable ("Undo Capture"). |
| **Setup** | toggle | Opens the setup page over the display (below). Not automatable. |
| **Timeline** | click / drag / double-click | Click or drag **selects** bars (rounded by Snap); nothing is created. CAPTURE or a double-click makes the clip. Click right of the "now" line to clear; starting the transport clears it too. |

**Setup page** (rarely changed; when one differs from the default, a small badge on the display says so, e.g. "Link: Sel", "Monitor: interface", "No launch", "Not calibrated"):
| Control | Options | What it does |
|---|---|---|
| **Latency** + **Calibrate** | ms (default 56.75) / button | Interface round trip. **Calibrate** measures it (see *One-click calibration*). Plugins before the device are added automatically. Don't use Live's "Overall Latency" readout. |
| **Monitor via** | **Live** / Interface | Interface: the device passes silence (direct monitoring); it still captures. |
| **Link** | Off / **All** / Sel / Auto | Auto: every linked track that was playing (see *Link: Auto*).  Off: only this device. All: any press captures every linked track. Sel: only the selected track (or the input owning a selected layer). Shared by every linked device. |
| **Launch** | **On** / Off | Start the new clip in time, entering at the right bar. |
| **Snap** | Off / **Nearest** / Up / Down | Rounds timeline selections to 1, 2, 4, 8 or 16 bars. Nearest: ties round up (3→4, 6→8). Up: 5→8. Down: 3→2. |

Every control has Info View text (hover it) and the Push banks are **Capture** (Capture, Capture 1–16, End, Destination) and **Setup** (Undo, Latency, Calibrate, Monitor, Link, Launch, Snap, Bars).

### Shared settings (2026-12-20)
Setup-page settings are shared by all Capture devices in the set unless a track switches one to **Own** (All/Own switches, params `Own Latency` … `Own Pad`, *stored only*: saved with the set, not in Live's parameter list). Latency and Monitor via are shared per kind. Each device still stores its own copies; the bus keeps them equal:
- `shared origin kind key value`: a change on a device whose key isn't Own. Receivers that don't own the key apply it with `shareApply()` (P first, then `thispatcher script send <param> v`; the control's echo matches P so it isn't re-sent).
- `hello origin kind req` → each device answers (after a random few ms) `state target req from kind est <6 values> <6 owns>`; `collectStates()` gathers for 600 ms. `est` = was set up when the set loaded (`Shared setup` param = 1) or has run > 3 s.
- `shareStartup()` (0.7 s after load): established peers → take their majority shared values for keys not Own (new or imported devices join the set); none and not set up yet (first load after the update) → majority over everyone loading, ties to the default, and the device that differs keeps its value as Own; then `Shared setup` = 1.
- Switching Own → All asks the others and takes the majority shared value.
- **The capture length** is the 7th key, `bars` (an index), always shared across both kinds, without an Own switch. `agreeLength()` handles startup: join the running devices' value, or, when a set loads, take the most common saved value (ties: 4 bars, else the shortest), and compare once more 5 s later in case a device hadn't heard from everyone. In `state`, `est` = 2 means up and running. Older devices send six keys; the reader goes by message length.
- `tests/harness.js` runs copies of the script in Node with stubbed Max/Live globals and a simulated bus; `node tests/test.js src/capture_audio.js` prints 10 scenarios (upgrade, sharing, Own, back to All, calibration, new device, MIDI, reopen). Run it after touching this code.
- Updating a device by deleting and re-adding it loses its MIDI mappings; saving and reopening the set loads the new version and keeps them.

### Link: Auto (2026-12-21)
Mode 3 of the `job` message. Every linked device, the pressed one included (`force: false`), decides for itself:
- **Capture Notes:** at least one note starting in the window.
- **Capture Audio:** `judgeLevels(levels, 0.1, floor)` on the window's RMS per 100 ms (louder channel). Playing = 0.5 s or more above `thr` (or 0.1 s above `thr` + 12 dB for single hits), where `thr = max(floor + 8 dB, -42 dB)`. Not playing: a curve that stays within 2.5 dB (hum), or a note from before the window that only rings out into it.
- **Floor:** 2nd percentile of the last 5 minutes of RMS. The patch measures it (`average~ 4800 rms` → `maximum~` → `snapshot~ 100` → `lev`), so it costs ~10 tiny messages a second. Capped at -30 dB until there's a minute of history. If a gain knob is turned up, it takes up to 5 minutes to forget the old floor; -42 dB and the hum rule cover the meantime.
- Why -42 dB: guitar bleed in the vocal mic peaks around -40 dB but never stays there; a voice at the mic is around -21 dB. Why the floor: Guitar Rig's idle noise on Bass DI is a steady -38 dB, louder than that bleed. Real playing had 4.3 s or more above the threshold, bleed and idle 0.3 s or less.
- **Verdicts:** `verdict <job> <device> <0 skipped | 1 capturing | 2 placed> <name>` goes to everyone (30 ms later, so all devices know the job first). `JOB` keeps them; the flash lists the tracks. No positive answer within 1.5 s → "Nobody was playing".
- A timeline selection in Auto is captured on that device only (`trigger(n, E, true)`).
- Devices built before this treat mode 3 like All, so every device in the set should be updated (reopen the set).
- To test in a set with live devices, build a copy with `capaudio_bus` renamed in both source files: it can't trigger the user's tracks.

### LiveAPI objects leak (2026-12-23)
Live keeps a path listener per `LiveAPI` object. When V8 garbage-collects one that was simply dropped, its listener stays registered for good, and every later track change calls it, fails (`_path_listener_callback … "SendMessage" returned with error 2`) and writes a stack trace to Log.txt. After 25 minutes with the old build: ~3,700 errors per track change, 2–3 s to add a track, a 590 MB log. Restarting Live clears it.
- Probe device, 1,500 objects each, then forced garbage collection: dropped → +1,500 errors per change; `freepeer()` first → +1,500; `id = 0` first → none; one object reused through `.path` → none. Deleting the device cleans up its live objects.
- **`id = 0` was only half the answer.** It lets the listener go, but the dropped object still has to be freed by V8's garbage collector, and freeing a `LiveAPI` makes a round trip into Live on the main thread. On 2026-12-23, after 7.5 hours with one set open, Live froze for many minutes. A process sample of the frozen Live showed the whole main thread in `Heap::CollectGarbage → v8_cleanup → jsliveapi_free → jsliveapi_handlemessage`. Before that, pauses had been growing all evening (Live's "main thread is lagging" log lines: 2 per 10 min at 18:10, 131 at 21:10).
- So objects are never dropped: `live(path)` returns a handle on one from a small pool, and `releaseLive()` takes it back after 5 s (not while calibrating). A handle that has been taken back answers 0 and does nothing. Code that comes back to an object after a wait must look it up again or ask for longer with `keepLive(h, ms)`. Raw `new LiveAPI` only for `viewSong` and the observers, which live as long as the device. `liveMade` counts how many the pool has made; `tests/pool_test.js` checks that it stays small.
- Probe, in Live, in a 28-track set: 2,000 objects made and dropped (with `id = 0`) → a 264 ms pause when collected; 8,000 → 4.7 s, so it grows with the square of the count (8 minutes ≈ 80,000 ≈ 3 a second for 7.5 hours). Pooled: 24,000 lookups → 84–101 ms for a full collection, same as the 106 ms baseline, and no slower at the end than at the start. In the real devices the pool levels off at about 40 objects after captures, 5 idle.
- The same goes for any other Max object made in a loop (`Dict`, `Buffer`, `File`, `Task`): fine per capture, not per frame.
- To check: `grep -c _path_listener_callback` on Live's Log.txt should stay 0.

### The floating window (2026-12-23)
- A subpatcher `p Capture` holds a `v8ui` running `src/window.js`; `pcontrol` opens it. Every device contains one, but only one is open at a time.
- `winopen`/`wingone` + the 2 s `watch` heartbeat tell every device who shows it (`WHO`). Any Window button closes the open one, or asks the device that had it last to open it (Max keeps a window's place per device), falling back to its own after 100 ms.
- While `watch` keeps coming, each device sends a `row` (200 ms playing, 500 ms stopped); the host adds `wpos` (position and the bars a press would take) and `wsay` (results). No heartbeat, no messages: a closed window costs nothing.
- The window sends `wcmd <host> cap|undo|len` and `wsel <device>`.
- **Lanes:** `sendLane()` sends only what's new since the last tick (`lane`: beat + dB pairs, from the same 100 ms levels Link: Auto uses, stamped by `levStamp()`; `notes`: id, pitch, start, length, velocity), and everything in view after `LANE.reset` (window opened, position jumped). Numbers only, since Max never frees symbols. No audio is read.
- `levJump()`: a capture reads straight back through the ring, so after a jump of whole bars (loop brace) the earlier levels move along with it; after any other jump they're dropped.
- **Selection:** `wselect S E bars soft <devices…>` reaches every device (`WINSEL`), so any CAPTURE commits it: `commitWinSel()` → `wjob origin id E bars barLen soft <devices…>`. It runs as mode 3 (verdicts, shared Undo) with `force` unless `soft` (picked on the ruler: silent tracks skipped). The latest selection wins, device or window. Link Off devices can be picked too.
- **Resizing:** `fitWindow()` checks `patcher.wind.size` every 100 ms while open and sets the `winui` box's `presentation_rect` through the subpatcher's `thispatcher`. Below the minimum it draws at the minimum, then sets the window back after 0.7 s.
- **Move** (`moveparam`, float -16..0): Live turns absolute and relative CCs alike into parameter values, so there is one control. `shiftTo()` sends `wshift origin S E bars`, which sets `WINSEL.shift` on every device (it doesn't need the window open); `commitWinSel()` then runs an ordinary `trigger(n, E)`, so Link applies. The bars are fixed to the song; `moveTick()` (400 ms, only while shifted) keeps the parameter equal to their distance so an endless encoder continues from what's on screen, and `dropSel()` → `moveHome()` puts it back to 0. `moveparam` makes no LiveAPI calls once a turn has started. It must be a float: steps smaller than a bar have to add up. `tests/move_test.js`.
- To look at the window without Live: stub `mgraphics` onto a canvas and call `row`/`wpos`/`lane`/`notes`, then `paint()`.
- `tests/select_test.js` covers block captures, level stamping, and keyboard history around stop/start.
- `songObservers()` must not run until 1.5 s after `ready()`: observers made earlier are dead in Live and never report. `checkObservers()` is the safety net.
- **MIDI time stamps:** `midiin → t i b → snapshot~ (beat clock) → pack → mb`. Reading the clock in the script instead is late whenever Live's main thread is busy.
- Boxes earlier in the `boxes` list are drawn in front, so the Window button is moved to the start.
- `tests/window_test.js` covers the open/close logic.

### Free takes: transport stopped (2026-12-31)
- The ring records all the time; only the grid is missing. `freeSpan()` finds what was played since the stop, back to a pause of `FREE_GAP` (8 s): audio from the 100 ms levels (`LEV`, times in `LEVT`, threshold as in Link: Auto, at least `FREE_MIN` 1.5 s of it, a chord ringing out after the stop skipped), MIDI from at least 2 notes with `free` set. Then `FREE_PRE`/`FREE_TAIL` are added (audio only).
- **Clocks.** Every ring has its own sample counter, so spans are computer time in ms. `absNow()` unwraps the ring position and keeps `ANCH.o`, the smallest (clock − samples) difference of the last 10-20 s: reading is only ever late, so the minimum is the true offset. Notes get the ring position in the patch (`snapshot~` on `record~`'s sync outlet, third number of `mb`), since the beat clock stands still. On the bus, times are seconds since 2026-01-01 (`toBus`/`fromBus`).
- **A press:** `askFree()` sends `freeq`; linked devices answer `freea` with their spans; 50 ms later `freeMerge()` joins the ones that touch and `freego` names the devices and the shared span. Each runs `captureFree()`. Nobody has anything: an ordinary press. `JOB.free` (seconds) and `meta.free` change the wording and the placement: no warp, no loop, no launch.
- `FREE.done` (last take) makes the next press take only what's new, or the same again if nothing is. Undo clears it.
- Priority: bars selected by hand or with Move, then the free take, then bars. `freeoff` (readout click, or choosing a length) prefers bars until the transport changes. The round length buttons and "Capture N" always take bars.
- Display: `fspan` twice a second between devices, `paintFree()` in the device, `ftake` for the window, where `now()`, `left()` and `ppb()` switch from beats to seconds.
- Notes played while stopped have `free` set and are left out of everything that thinks in bars.
- Live's own Capture MIDI still works beside it. It isn't used because it guesses a tempo, may start playback, and puts the clip on the input track instead of a layer.
- Testing while stopped needs sources that run without the transport: a small device with a `metro` making notes, and one clicking on the same `metro` through a named send.

### The display
- **Performance model** (2026-12-20): `viewFrame()` ticks at 25 fps but skips frames: visible = painted in the last 400 ms (Max only paints on-screen UI); hidden → 1 Hz, no display work (MIDI still runs `updatePeaks` for jump detection); visible + stopped + idle → 8 fps. Song state comes from LiveAPI observers in `songObservers()` (keep references in `SONG.obs`); `songTimeRef()` estimates `current_song_time` between 1 Hz resyncs; `updatePeaks()` resyncs at once when the beat clock jumps by more than 2 beats from where it should be. Peaks catch up from `readIdx` in 4-second chunks per frame. The waveform is drawn as ≤175 2-px columns. Measure with an instrumented copy (count `getNum`/`getStr` calls, time `viewFrame` and `paint`, log every 10 s): the numbers above came from that. Polling Live from a device is what made track creation freeze for 10+ s, so keep per-frame LiveAPI calls at zero.
- **Progress** (`VIEW.work`): `doCapture()` starts it ("Saving N bars", "Writing audio"/"Collecting notes"); `announceDest()` (called by `placeClip`/`placeNotes` with a dry run of `destTrack(src, true)`) updates it to the destination, or, when a track must be made, shows "Making a new layer… Live may pause" and re-enters the placer after `BEFORE_SLOW_MS` (150 ms) so the display is drawn before Live freezes. `undoLast()` does the same before `delete_track`. Every ending goes through `status()` → `workSettle()`: "Captured…/Undone…" = success (their flash is set by the caller), "Cancelled"/"…skipped…" = quiet, anything else = a "Not captured" flash with the reason. `VIEW.work` clears itself after 45 s at the latest. The CAPTURE button reads SAVING… / UNDOING… / ✓ DONE / NOT SAVED.
- **Readout** (top): one big line that says the state, and one small line with the detail. Ready: "4 bars  21–24 / → new layer · ends at the next bar line". Waiting: "Waiting · 3 beats" in the accent colour. After a capture: "✓ Captured 4 bars / → Guitar L2 · double-tap or Undo to take it back". Stopped: "Review". With Link: Sel on an unselected track: "Inactive · Track not selected (Link: Sel)", and the display dims.
- **Waveform**: your input, already shifted by the latency, on the song grid; brighter inside the region a press would take.
- **One accent colour** (your theme's selection colour) marks what a press would capture: the region, and the end line (solid if that bar line has passed, **dashed** if it will wait). A waiting capture pulses.
- **Selection** uses the theme's second colour, with handles.
- Small **ticks** along the top show where 1, 2, 4, 8 and 16 bars would start. **Bar numbers** are along the bottom. A triangle marks "now" (dim when stopped).
- History starts when the device loads, up to 150 s.

### Destinations
- **Empty layers are used first** (2026-12-20): for New layer and New layer + FX, the leftmost layer track in the block that has **no clips at all** is used before anything is made. For plain New layer it must have no devices; for New layer + FX (and for Capture Notes, which needs the instrument) it must have devices. The reused track is set to monitor Auto. Undo then removes only the clip, never a track it didn't make. So: keep a few empty `Guitar L1`, `L2`… tracks in the template and captures land there with no track-creation freeze; once they're used up, new ones are made as before.
- **New layer** (default): makes a new plain audio track for every capture (when no empty layer is left). The track has No Input, monitor on Auto, the source track's color and the source track's output routing. In the template the source tracks output to FULL MIX, so the new track lands inside that group. New tracks go at the end of the source track's *layer block* (see below), named `<track> L1`, `L2`, and so on.
- **New layer + FX**: duplicates the source track, plugins included, then removes Capture Audio and any clips from the copy, disarms it and sets it to No Input / Auto. Use this with Capture Audio placed **first** in the chain: it captures your dry DI, and the copy plays it back through the same amp and effects, which you can still change later. Live has no way to move a track through its API, so this copy always appears directly to the right of the source track.
- **Free layer**: reuses the first idle track in the layer block. If there isn't one, it makes a new layer.
- **This track**: puts the clip on the input track itself. The input track stays on monitor In, so you won't hear the clip there. The status line warns you about this.

**Layer block:** the run of audio tracks directly to the right of an input track whose input is set to **No Input**. A track with a live input (your next instrument) ends the block. That's why Guitar layers never land on Bass DI.

### Things to know
- **Bars need the transport**, because the grid comes from it. With the transport stopped, CAPTURE makes a free take instead (below).
- **History:** 150 seconds of history per device. At 110 BPM in 4/4 that's about 68 bars.
- **Memory:** about 86 MB per device at 48 kHz (3 channels of 32-bit float).
- **Files:** captures are 32-bit float WAVs in `Samples/Captured Audio`. **File → Collect All and Save** copies them into a project.
- **Undo:** use the device's Undo (or double-tap CAPTURE): it removes the clip or the layer track in one go. Live's own Undo needs several steps, because Live records the track creation, the clip and the warp markers separately.
- **Track creation is slow in the big set:** on the dev computer, Live freezes for about 12 s whenever a track is created or deleted in the full template (seen 2026-12-19, also when ableton-js creates a plain audio track, so it's Live/the set, not the device). New layer only creates a track when no empty layer is left, so keep a few empty layer tracks in the template.
- **Padding** (Setup → Pad: Off / 1 / **2** / 4 / 8 bars): the clip file holds extra bars on each side of the loop, outside its markers. Before: whole bars from the history (as many as it holds). After: whatever has already been recorded past the end line when the clip is made (up to the same length), so with End: next bar there's usually little or none; a selection made with the transport stopped gets all of it. Warp markers pin every bar including the padding ones (negative beat times, which Live accepts); Live's own end-of-file marker can't be removed, so `fixTail()` moves it to the beat where the file really ends (`move_warp_marker`). Capture Notes puts padding notes at negative times and past the loop end, with their real lengths. The "silent, skipped" check for linked captures looks at the loop window only.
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
8. Turn warping on, remove Live's guessed warp markers, and add a marker at every bar line. `clip.call("add_warp_marker", {beat_time, sample_time})` works when passed a plain JS object. Then set the loop to 0…bars×barLen and name the clip "N bars hh:mm:ss". Files over about a minute get no end marker from Live, only {beat 0, start of file}: `setLongMarkers()` moves that one to the first bar line with `move_warp_marker`, then adds the rest left to right. `tests/warp_test.js` models Live's rules.
9. **Launch in phase:** T = next launch quantization point, offset = (T − S) mod loop length. Set `start_marker = offset`, then `fire()`. About half a beat after T, set `start_marker` back to 0 and call `move_playing_pos(offset)` in the same tick: moving the start marker on a playing clip shifts playback by the same amount, so this undoes that shift. A check 500 ms later corrects any remaining phase error.
10. **Link:** `messnamed("capaudio_bus", "job", origin, id, E, bars, barLen, mode)`. In All mode (1) every linked device schedules the same E. In Sel mode (2) only the device for which `selectedIsMine()` is true does: its own track, or a No Input layer track in its block. A capture in Sel mode always goes ahead, even if silent. The device you pressed handles its own capture directly, not through the bus. Changing Link to All or Sel sends `groupmode`, and other devices that aren't Off copy it into their own parameter through `linkparam`. `placeClip` remembers the selected track and selects it again after a layer track has been created.

### One-click calibration (`calibrate()` … `calFinish()` in the JS)
1. Remember the state: transport, arm, launch quantization, and the Device On of each device before this one at track level.
2. Switch those devices off, so the ring hears the raw input Live records. A deactivated device adds no delay: measured 56.76 ms with a Limiter (256 samples) switched off, the same as with no plugin. If quantization is None, set it to 1 bar, because the recording must start on a bar line. Arm the track and start the transport if it's stopped.
3. Fire an empty slot (`pickSlot`) to session-record. When `is_recording` goes to 1, the recording started on bar R0 = floor(song time / bar). Once 2 bars have passed, fire again to end it at the next launch point. Read `file_path`, then `buffer~ replace` it into the `---capcal` buffer and poll until the frame count stops changing.
4. Take bar R0+1 from the ring at latency 0 (`walkTargets`). High-pass both signals with a first difference, which removes hum. Then cross-correlate them with a radix-2 FFT in JS: about 130 ms for 2 bars at 48 kHz.
5. Latency = −(match position − nearest bar line) ÷ sr. Reject if match quality is below 0.5, if the match isn't on the expected bar, or if the result is outside −50…500 ms. In those cases it tells you and leaves Latency unchanged.
6. Put everything back in `calFinish` on every path, success or failure: delete the clip, stop it if still recording, switch the devices back on, restore quantization, arm and transport. Set the Latency parameter (`latparam`). If Link isn't Off, broadcast `setlatency`, which linked devices copy unless they're Off.

### Capture Notes (MIDI mode of the same script)
`build.py --midi` prepends `var MODE = "midi";` to the JS and builds a MIDI effect (`mmmm` header, amxdtype 1835887981) with `midiin → midiout` passing everything through and `midiin → prepend mb → v8`. The DSP clock is the same (plugphasor~ + plugsync~ → beat channel → `record~`), but the ring is 8 s and the audio channels are `sig~ 0`: it's only there so `readHead()` + `snapshot~` give the beat position *right now*, accurate to one signal vector.
- `mb()` parses raw bytes (running status, realtime ignored) and `midiEvent()` stamps note-ons/offs and sustain (CC64) with `rawNow()`, the raw beat of the newest ring sample. Notes live in `NOTES` ({s, e, p, v, q}); held notes in `ACTIVE`, pedal-held ones in `SUSTAINED`. Latency is applied when drawing and capturing, never stored.
- **Song-position jumps** (stop + restart elsewhere, loop brace, relocating) are detected in `watchJumps()` from the display task; `noteEpoch()` then sets `cutSeq` so only notes from the current pass can be captured, and `epochRaw` is where history starts. A capture reaching further back says "Only ~N bars of notes so far".
- `doCaptureNotes()` → `notesIn(S, E, latB)`: notes starting in [S − 1/32, E − 1/32), early ones pulled to 0, lengths cut at E, still-held notes end at E. No notes → nothing is created (linked: "skipped"). `placeNotes()` makes the clip with `create_clip` + `add_new_notes({notes})`, then the same looping, naming, `LAST`, flash and `launchInPhase()` as audio.
- Destinations: This track / Free layer / New layer; New layer uses the `newFxLayer()` copy path (an instrument is needed), and `CAP_DEVICE_RE` removes either capture device from the copy. Copying can disarm the source (exclusive arm/auto-arm, applied by Live after the script returns), so `placeNotes()` re-arms it immediately, after 300 ms and after 1.2 s.
- Layer blocks are per kind: `isLayer(t)` = same kind of track as the device's (audio or MIDI) with No Input.
- Calibrate (MIDI): the shared flow (plugins before the device off, arm, transport, record 2 bars into an empty slot) plus `midi_recording_quantization` set to none and restored. `calMeasureNotes()` matches each recorded note to the device's stamp with the same pitch within half a beat and takes the median difference. Latency is only broadcast to devices of the same kind (`setlatency origin ms kind`; old devices without the kind count as audio).
- With **This track**, the new clip plays on the same track, so its notes pass through the device again and would be part of the next capture, like overdubbing. New layer avoids that.
- Limits: notes, velocities and the sustain pedal only. Pitch bend, mod wheel and other CCs aren't written (Live's API can't easily put them into a clip).

**Validated 2026-12-19** with a 4-bar MIDI clip on "CN Source" routed into "CN Test" (MIDI From):
- This track, 2 bars: 8 notes at 0.006, 0.998, 2.001 … beats (within 0.006 beats ≈ 3 ms, Live's track-to-track MIDI delivery), lengths 0.49–0.50 as played.
- New layer: copy with no capture device, No Input, disarmed, clip playing in phase; source kept its input, arm and selection (after the re-arm fix). Undo removed the layer track.
- Link: a press on a Capture Audio captured 4 bars of notes on the linked Capture Notes.
- Calibrate: 16 of 16 notes matched, 0.34 ms (spread 1.5 ms), quantization restored.
- History: a 16-bar press 6 s after loading was refused ("Only ~2 bars of notes so far").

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
Then reload the device in Live. Each control in the patch is a `live.*` parameter, and the value goes to the JS through `prepend <function>` (`pressed`, `quick <n>`, `undo`, `setup`, `calibrate`, `link`, `snap`, `bars`, `endmode`, `dest`, `hear`, `launch`, `latency`; `enabled` from live.thisdevice). The JS talks back through one `route`: `status ring out rec gain barsparam linkparam cal latparam captext tp`. `captext` sets the CAPTURE button's text; `tp` goes to a `thispatcher`, which shows and hides the setup overlay with `script sendbox <varname> hidden 0/1` (setting `.hidden` from JS, and `script show`, both did nothing inside Live).

**Layout rules** (from the UI review): 460 × 169 device, 8 px margins, whole-pixel rects, Ableton Sans Medium 9 everywhere (Bold for the readout and CAPTURE), colours only from theme names (`themecolor.live_control_selection` etc. on live.* objects, `max.getcolor()` in the v8ui), parameter long names never change (Live recalls values by long name). Push banks are in the patcher's `parameters.parameterbanks`.

**The display** is the same script: it runs in a `v8ui` (460 × 169 device, display at 104,8 sized 348 × 128). Every 40 ms a `Task` calls `updatePeaks()`, which reads only the samples written since the last frame (channels 1–3 of the ring). It shifts each sample to its latency-corrected beat position and keeps a peak per 1/16 beat in an 8192-slot ring. It also reads tempo, time signature and position through one cached `LiveAPI`, and caches the chain latency for 2 s. `paint()` draws with `mgraphics`; mouse handling is in `onidle`, `onidleout`, `onclick`, `ondrag` and `ondblclick`. `VIEW.sel` holds the selection in song beats, and `commitSelection()` turns it into a normal job (`trigger(n, E)`), so Link All and Sel apply to selections too. Colours come from `themeColors()` (Live theme names with fallbacks); `viewState()` decides the readout and button text, `paint()` draws. `WINDOW_BARS` sets how many bars are visible.
For debugging, set `DEBUGLOG = true` in the JS. Every log line is then appended to `Samples/Captured Audio/.capture_audio_log.txt`. This was used during development because the Max console wasn't reachable.

### ableton-js test helpers (`~/Projects/ableton-harness/scripts`)
- `ca-reload {track}`: replaces Capture Audio on a track with the current library version.
- `cn-reload {track, device}`: replaces Capture Notes (or Capture Audio) on a track, keeping its settings and arm.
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
