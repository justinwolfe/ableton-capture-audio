# Setting up Capture Audio on another computer

Use this for the studio computer, or any new machine. It has a different audio interface and a slightly different template, so three things are specific to each computer: **where the device is installed**, **which tracks it sits on**, and **the latency number**. Everything else travels with the repo.

## What the computer needs
- macOS with **Ableton Live 12 Suite**, or Standard plus Max for Live. Built and tested on Live 12.4.17 with its bundled Max 9.1.5. It needs Live 12 for `create_audio_clip`, and the display needs Max 9's `v8ui`.
- `git`. Python 3 with numpy is optional, only for the latency tool: `pip3 install numpy`.

## 1. Get the repo
```
git clone https://github.com/justinwolfe/ableton-capture-audio.git
cd ableton-capture-audio
./install.sh
```
`install.sh` copies the device to `User Library/Presets/Audio Effects/Max Audio Effect/Capture Audio.amxd` and creates `User Library/Samples/Captured Audio/`. Captures are written there, and **the folder has to exist**. The device works out where your User Library is from the place it was loaded, so any user name works.

If your User Library isn't in the default place (check Live → Settings → Library), pass it: `./install.sh "/Volumes/Studio/Ableton/User Library"`.

## 2. Put it on your input tracks
For each track that records a live input (vocal mic, guitar, bass, and so on):
1. Drag **Capture Audio** from the browser (User Library › Presets › Audio Effects › Max Audio Effect) onto the track.
   - **Last in the chain** if you want your processed tone captured. This is the usual choice.
   - **First in the chain** if you want the dry signal and plan to use **To: New layer + FX** to re-amp later.
2. Press **Setup** on the device for the settings below, and **Done** to close it. These settings are **shared by every Capture device in the set** (Latency and Monitor via: every device of the same kind): set them once. To give one track its own value, flip the **All** switch next to the setting to **Own** on that track.
   **Monitor via:** choose *Live* if you hear that input through Live, or *Interface* if you use the interface's direct monitoring. With Interface, the device outputs silence so you don't hear yourself twice, and it still captures.
3. **Link:** *Auto* captures whichever tracks you were playing, *All* every track that isn't silent, *Sel* only the selected track. Set it to *Off* (with its switch on **Own**) for any device that should only respond to its own buttons.
4. You don't need to arm the track or set its monitor switch. The device sets its own track to monitor **In** whenever it loads or captures. It only does this on tracks that have an input.
5. **Inputs and layers:** a track counts as an input when its input is a real source. Captured layers are tracks set to **No Input**, sitting directly to the right of their input track. Keep instruments on separate tracks with live inputs between them. That's how Guitar layers never land on the Bass track.

The dev computer's template is in `templates/Capture Layers (dev computer).als`, for reference. It uses that computer's plugins (BUFFR, AmpliTube 5, Guitar Rig 6, LittleAlterBoy, GS-5) and interface channels (MV7, Scarlett 1/2), so on the studio computer it's usually better to **add the device to your existing studio template** than to use this file. `./install.sh --template` copies it over if you want to look at it.

## 2b. MIDI tracks: Capture Notes
1. Drag **Capture Notes** (User Library › Presets › MIDI Effects › Max MIDI Effect) onto each MIDI track you play, **first in the chain** (before arpeggiators, chords and the instrument), so it logs the notes you actually play.
2. The track has to be armed (or on monitor In) for notes to reach it. Selecting a MIDI track arms it in Live by default, so this usually just works.
3. **Setup → Calibrate** while playing some notes in time for ~10 s (see step 4). Live's own MIDI recording is the reference, so captured notes sit where Live would have recorded them.
4. **→ New layer** makes a copy of the track (same instrument and effects) with No Input, and puts the clip there. Copying a track with big plugins can make Live pause; **→ Free layer** with a couple of empty copies prepared avoids that.

## 2c. Spare layer tracks (optional)
Live pauses for a moment when it makes a track (under a second for a plain audio layer on the dev computer, longer when a track with plugins is copied). To avoid it, keep a few empty layer tracks right after each input: Capture fills the leftmost empty one first and only makes a new track when they're all used.
- Audio: create a plain audio track right of the input, input **No Input**, name it e.g. `Guitar L1`, and duplicate it a few times. No plugins (or, if you use New layer + FX, duplicate the input track itself and set the copy to No Input).
- MIDI: duplicate the instrument track, remove Capture Notes from the copy, set its input to **No Input**.

## 2d. The floating window
Press **Window** (top right of any Capture device's display) for one floating window that covers the whole set: a lane per input with its last 16 bars, the capture length, CAPTURE and Undo. Drag across lanes to pick bars and tracks, then CAPTURE. Drag a corner to resize it. Any device's Window button opens and closes the same one, and it can be mapped. It comes back where you left it while the set is open; after reopening the set it starts in the default place.

## 2e. Playing with the transport stopped
Nothing to set up. Play, press CAPTURE, and you get a raw clip of everything since the last pause of 8 seconds or more. The readout says "Free take" and how long it is; click it to go back to bars. MIDI tracks have to be armed, as usual.

## 2f. A knob for Move (optional)
**Move** (next to Window) slides the highlighted bars earlier: 0 is now, -3 is three bars before that. Turn on MIDI map mode (Cmd+M), click **Move**, turn the knob, then check the mode at the bottom of Live's window: **Absolute** for a fixed knob, or the **Relative** mode that matches your endless encoder (if it runs the wrong way or jumps, try the next one). For a fixed knob, Settings → Link, Tempo & MIDI → Takeover Mode **None** feels best, because the knob's position always means "this many bars before now". Map it on one device only: it moves the bars for the whole set.

## 3. Map your buttons

Any footswitch works, including ones that send only a message on press: the device switches its buttons back off after each press. Mapping is per device: if a device is deleted and added again (for example when it's updated by replacing it), map the pedal again.
- In Live, open MIDI Map (Cmd-M) or Key Map (Cmd-K) and click a button on **one** device: **CAPTURE**, or the round button next to any length to capture that length (the length buttons themselves only choose the window). Assign a pad, footswitch or key. With Link set to All or Sel, that one mapping drives every linked device.
- With **Link: Sel**, the selected track decides who captures, so one set of mappings covers every instrument.
- On a single footswitch mapped to CAPTURE: tap = capture, tap again while it waits = capture now, double-tap = take it back. **Undo** can also be mapped on its own.

## 4. Calibrate the latency (one click, once per interface or buffer size)
The **Latency** box makes up for the delay of the round trip through your audio interface. **Don't use the "Overall Latency" Live shows in Settings → Audio.** On the dev computer Live showed 7.42 ms, but the real offset was 56.75 ms, because input and output go through different devices there.

1. On any input track with Capture Audio, open **Setup** and press **Calibrate** (next to Latency).
2. **Make some sound for about 10 seconds** while it runs: tap the mic, mute-strum, play anything with clear hits. A noisy input is usually enough on its own, but silence isn't.
3. The device starts the transport if needed and arms the track. It switches off any plugins before it, so it hears the raw input. Then it has Live record 2 bars natively, lines that recording up against what it heard, and sets **Latency**. Afterwards it puts everything back: it deletes the test clip, disarms the track, switches the plugins back on, restores the launch quantization and stops the transport if it was stopped.
4. With **Link** set to All or Sel, the value is copied to every linked device, which is what you want when they share an interface. Set Link to Off on a device if it uses a different interface, and calibrate that one separately.
5. Save your template: File → Save Live Set As Default Set…, or Save Live Set As Template….

The readout shows the result, for example "Calibrated: Latency 56.76 ms (match 1.00)". If there wasn't enough sound, or the result doesn't make sense, it says so and leaves Latency unchanged. Just try again while making more noise. Calibrate again whenever you change the buffer size or the interface.

**Doing it by hand (fallback):** set Latency to 0, session-record 4+ bars on the track, then press "2 bars" (End: Last bar) right after the recording stops. Run `python3 tools/measure_latency.py "<Live's recording.wav>" "<the capture.wav>" <tempo>`. Live's recording is in the set's (or Temp Project's) `Samples/Recorded` folder, and the capture is in `User Library/Samples/Captured Audio`.

## 5. Check it
With the transport running, play a couple of bars and tap **2 bars**:
- The button should read **✓ DONE**, a new layer track should appear (`<track> L1`), and the loop should start in time.
- Turn the new clip's warp markers on: there should be one on every bar line.
- If the loop sounds early or late against the click, press Calibrate again (step 4).
- If the status line says it couldn't write the file, run `./install.sh` again (the capture folder is missing).

## Keeping computers in sync
- **Get updates:** `git pull && ./install.sh`, then reload the device. Open a new set, or delete the device and add it again. Sets keep their device settings by parameter name.
- **Change the device:** edit `src/capture_audio.js` (the logic and display) or `src/build.py` (the patch and layout). Then run `python3 src/build.py "device/Capture Audio.amxd"`, then `./install.sh`, test, and commit. See `docs/DEVELOPER.md`.
- **What stays per computer:** the Latency value and Monitor via choices, saved inside each computer's template, and that computer's own captures folder. Captures aren't in git; use File → Collect All and Save to put them into a project.
