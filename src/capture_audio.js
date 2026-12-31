// Capture Audio — retroactive, grid-aligned audio capture for Ableton Live.
// Lives inside a v8 object in the Capture Audio.amxd device.
//
// Signal side (in the patch): the track's audio (L,R) plus a "beat position" signal
// are written continuously into a 3-channel ring buffer by record~ @loop 1.
// The beat-position channel holds (song beat mod 64) + beat phase, built from
// plugphasor~ (sample-accurate phase) and plugsync~ (coarse beat count), so every
// stored audio sample knows exactly where on Live's grid it was heard.
//
// On capture we walk backwards through that channel to find the sample indices of
// the bar lines we want, copy the audio between them into a second buffer~,
// write a WAV, drop it into a clip slot, and pin warp markers on every bar line.

// The same script also runs Capture Notes (a MIDI effect): build.py puts `var MODE = "midi";` above
// this file. In MIDI mode the ring buffer only keeps the beat clock, incoming notes are logged with their
// beat position, and a capture writes those notes into a new MIDI clip. Everything else is shared.
var MODE = (typeof MODE !== "undefined" && MODE === "midi") ? "midi" : "audio";
var IS_MIDI = MODE === "midi";
var KIND = IS_MIDI ? "Capture Notes" : "Capture Audio";
var CAP_DEVICE_RE = /^Capture (Audio|Notes)/;

autowatch = 0;
inlets = 1;
outlets = 2; // 0: control messages (routed in the patch), 1: bang -> snapshot~ (write head)

var RING_SECONDS = IS_MIDI ? 8 : 150;   // MIDI: the ring only provides the beat clock
var BAR_CHOICES = [1, 2, 4, 8, 16];
var END_NAMES = ["auto", "last", "next"];
var DEST_NAMES = IS_MIDI ? ["this", "free", "newfx"] : ["this", "free", "new", "newfx"];   // a MIDI layer is a copy of the track (it needs the instrument)
var BUS = "capaudio_bus";
var MOD = 64;
var DEFAULT_HOME = "/Users/justinwolfe";
var SUBFOLDER = "/Music/Ableton/User Library/Samples/Captured Audio";

var JSTHIS = this;
var sr = 0;
var uid = "capaudio" + Math.floor(Math.random() * 2147483647).toString(36);
var ringName = uid + "_ring";
var outName = uid + "_out";
var named = false;
var deviceReady = false;
var RING = null, OUT = null;
var headFrac = null;
var waitTask = null;
var lastPress = 0;
var handledJobs = {};

var P = { bars: 4, endMode: 0, dest: 2, link: 1, launch: 1, latencyMs: 0, hear: 0, group: 1, snap: 1, pad: 2 };

var LOGFILE = DEFAULT_HOME + SUBFOLDER + "/.capture_audio_log.txt";
var DEBUGLOG = false; // set true to append log lines to .capture_audio_log.txt in the capture folder
function log() {
    var line = "[" + KIND + "] " + Array.prototype.slice.call(arguments).join(" ");
    post(line + "\n");
    if (!DEBUGLOG) return;
    try {
        var f = new File(LOGFILE, "readwrite", "TEXT");
        if (f.isopen) { f.position = f.eof; f.writeline(new Date().toISOString() + " " + uid + " " + line); f.close(); }
    } catch (e) { }
}
function status(s) {
    VIEW.status = s; VIEW.statusT = Date.now();
    log("status:", s);
    try { outlet(0, "status", "set", s); } catch (e) { log("status outlet error", e); }
    if (VIEW.work) workSettle(String(s));
    winNote(String(s));
}

// ---- progress: VIEW.work is set while a capture (or an undo) is being made, so the display and
// the CAPTURE button can say so. Every way a capture ends goes through status(), which settles it:
// "Captured…"/"Undone…" (success, their flash is set by the caller), "Cancelled"/"…skipped…" (quietly),
// anything else = it failed, shown as "Not captured" with the reason.
function workStart(phase, sub, extra) {
    VIEW.work = { t: Date.now(), phase: phase, sub: sub };
    if (extra) for (var k in extra) VIEW.work[k] = extra[k];
    try { var st = viewState(); updateCapButton(st); mgraphics.redraw(); } catch (e) { }
    winSoon();
}
function workPhase(phase, sub) {
    if (!VIEW.work) workStart(phase, sub);
    else { VIEW.work.phase = phase; VIEW.work.sub = sub; }
    try { updateCapButton(viewState()); mgraphics.redraw(); } catch (e) { }
}
function workSettle(s) {
    if (/^(Writing|Waiting|Sent|Calibrat)/.test(s)) return;      // still on the way
    var w = VIEW.work; VIEW.work = null;
    if (/^(Captured|Undone|Cancelled)/.test(s) || /skipped/.test(s)) return;
    VIEW.flash = { kind: "failed", t: Date.now(), text: w && w.undo ? "Undo failed" : "Not captured", sub: s, btn: "NOT SAVED" };
    MINE = { k: 5, t: Date.now(), layer: "-" };
}
// Live can freeze for a few seconds while it makes or removes a track, and the device can't redraw
// meanwhile. So say what's about to happen first, give the display a moment to show it, then do it.
var BEFORE_SLOW_MS = 150;

// Tasks must stay referenced until they fire, or the v8 garbage collector can drop them.
var liveTasks = {};
var taskSeq = 0;
function later(ms, fn) {
    var id = ++taskSeq;
    var t = new Task(function () {
        delete liveTasks[id];
        try { fn(); } catch (e) { log("task error", e, e && e.stack); }
    }, JSTHIS);
    liveTasks[id] = t;
    t.schedule(ms);
    return t;
}

// ---------------------------------------------------------------- setup

function ensureNames() {
    if (named) return;
    named = true;
    outlet(0, "ring", "name", ringName);
    outlet(0, "out", "name", outName);
    outlet(0, "out", "format", "float32");
    RING = new Buffer(ringName);
    OUT = new Buffer(outName);
}

function samplerate(v) {
    if (!(v > 0)) return;
    if (v === sr) return;
    sr = v;
    ensureNames();
    outlet(0, "ring", "sizeinsamps", Math.round(sr * RING_SECONDS));
    outlet(0, "rec", "set", ringName);
    outlet(0, "rec", "reset");
    outlet(0, "rec", "loop", 1);
    outlet(0, "rec", 1);
    log("ring buffer", RING_SECONDS + "s @", sr);
    if (!deviceReady) ready();
}

function ready() {
    log("ready()");
    deviceReady = true; SONG.readyT = Date.now();
    ensureNames();
    keepListening();
    status("Ready. Play, then hit CAPTURE or a length.");
    if (IS_MIDI) noteEpoch();
    startView();
    if (!lengthsReady) later(300, function () { lengthsReady = true; syncLengths(true); });
    if (!SHARE.started) { SHARE.started = true; later(700, shareStartup); }
}

// The device can only capture what reaches it, so keep this (input) track monitoring "In".
// What you actually hear is decided by the Monitor via switch (hear), not by Live's monitor setting.
function keepListening() {
    if (IS_MIDI) return;
    try {
        var src = sourceTrack();
        if (!src.api || src.index < 0) return;
        if (!isAudioTrack(src.api) || hasNoInput(src.api)) return;
        if (getNum(src.api, "current_monitoring_state") !== 0) {
            src.api.set("current_monitoring_state", 0);
            log("set", src.name, "to monitor In");
        }
    } catch (e) { log("keepListening", e); }
}

// ---------------------------------------------------------------- params

// The capture length. Three ways in: the length buttons ("lengthbtn <bars> <value>"), the hidden Bars value
// ("bars <index>": the set loading, Push, automation) and the round capture buttons (quick). Setting it
// captures nothing.
function setLength(nb) {
    barsNotFree();
    if (nb !== P.bars) {
        P.bars = nb;
        VIEW.sel = null;                // a new length replaces bars picked in the timeline
        lastInteractT = Date.now();
        outlet(0, "barsparam", BAR_CHOICES.indexOf(nb));
        shareChanged("bars", BAR_CHOICES.indexOf(nb));      // every device in the set follows
        if (WINSEL && !WINSEL.shift) { messnamed(BUS, "wselect", 0, 0, 0, 0); dropSel(); }      // ... or in the window
        lengthChanged();
    }
    syncLengths();
}
// The length is new, set here or by another device: show it at once. Moved bars keep their end; the device
// whose Move control holds them resizes them for the whole set.
function lengthChanged() {
    if (MOVE.mine && WINSEL && WINSEL.shift) shiftTo(WINSEL.E, SONG.num * 4 / SONG.den);
    winSoon();
}
function bars(i) { setLength(BAR_CHOICES[clampInt(i, 0, BAR_CHOICES.length - 1)]); }
var LENLIT = {}, lengthsReady = false;
function lengthbtn(nb, v) {
    nb = +nb; v = +v ? 1 : 0;
    LENLIT[nb] = v;
    if (!lengthsReady) return;          // values arriving while the set loads: Bars decides
    if (v) { if (nb !== P.bars) setLength(nb); }
    else if (nb === P.bars) { barsNotFree(); later(20, syncLengths); }     // clicked the lit one: it stays lit
}
// exactly one length button lit
function syncLengths(all) {
    if (!lengthsReady) return;
    for (var k = 0; k < BAR_CHOICES.length; k++) {
        var nb = BAR_CHOICES[k], want = nb === P.bars ? 1 : 0;
        if (all !== true && LENLIT[nb] === want) continue;
        LENLIT[nb] = want;
        outlet(0, "tp", "script", "send", "Length " + nb, want);
    }
}
// one-tap capture buttons: "quick <bars> <value>"
// Some footswitches send only "on" when pressed, never "off". Live passes a mapped button's value to the
// device only when it changes, so after the first press every later one would be lost. Each button is
// therefore switched back off right after a press (its "off" is ignored by the handlers below).
function releaseButton(varname) {
    later(60, function () { try { outlet(0, "tp", "script", "send", varname, 0); } catch (e) { } });
}

function quick(nb, v) {
    if (v === 0 || v === "0") return;
    releaseButton("Capture " + nb);
    nb = clampInt(nb, 1, 64);
    var k = BAR_CHOICES.indexOf(nb);
    if (k >= 0) setLength(nb);
    pressed(1, nb);
}
function endmode(i) { P.endMode = clampInt(i, 0, 2); }
function dest(i) { P.dest = clampInt(i, 0, DEST_NAMES.length - 1); }
function hear(i) {
    P.hear = clampInt(i, 0, 1);
    outlet(0, "gain", P.hear === 0 ? 1 : 0);
    shareChanged("monitor", P.hear);
}
function launch(v) { v = v ? 1 : 0; var ch = v !== P.launch; P.launch = v; if (ch) shareChanged("launch", v); }

// Setup overlay: rarely-changed settings live behind the Setup button (like LFO's overlay)
var OVERLAY = ["ovPanel", "ovTitle", "ovLatL", "Latency", "Calibrate", "ovLinkL", "Link mode",
               "ovLaunchL", "Launch", "ovSnapL", "Snap", "ovPadL", "Padding", "ovHelp",
               "Own Latency", "Own Link", "Own Launch", "Own Snap", "Own Pad"].concat(IS_MIDI ? [] : ["ovMonL", "Monitor", "Own Monitor"]);
var setupOpen = 0;
function setup(v) {
    setupOpen = v ? 1 : 0;
    for (var i = 0; i < OVERLAY.length; i++) {
        outlet(0, "tp", "script", "sendbox", OVERLAY[i], "hidden", setupOpen ? 0 : 1);
        if (setupOpen) outlet(0, "tp", "script", "bringtofront", OVERLAY[i]);
    }
}
var deviceOn = 1;
function enabled(v) { deviceOn = v ? 1 : 0; }
// Snap: 0 off, 1 nearest (ties round up), 2 always up, 3 always down
function snap(v) { v = clampInt(v, 0, 3); var ch = v !== P.snap; P.snap = v; if (ch) shareChanged("snap", v); }
// Padding: extra bars kept in the clip on each side of the loop (outside its markers), so a window that
// is a bit off can be fixed by dragging the loop. Menu: Off / 1 / 2 / 4 / 8 bars (P.pad holds bars).
var PAD_BARS = [0, 1, 2, 4, 8];
function padding(v) { var b = PAD_BARS[clampInt(v, 0, PAD_BARS.length - 1)]; var ch = b !== P.pad; P.pad = b; if (ch) shareChanged("pad", PAD_BARS.indexOf(b)); }   // (not "pad": that name is the date helper below)

// Snap a bar count to a musical length (1, 2, 4, 8, 16) using the Snap mode.
var SNAP_LENGTHS = [1, 2, 4, 8, 16];
function snapBars(n, mode) {
    var L = SNAP_LENGTHS, i;
    if (mode === 2) { for (i = 0; i < L.length; i++) if (L[i] >= n) return L[i]; return L[L.length - 1]; }
    if (mode === 3) { for (i = L.length - 1; i >= 0; i--) if (L[i] <= n) return L[i]; return L[0]; }
    var best = L[0];
    for (i = 0; i < L.length; i++) {
        var c = L[i];
        if (Math.abs(c - n) < Math.abs(best - n) || (Math.abs(c - n) === Math.abs(best - n) && c > best)) best = c;
    }
    return best;
}
// Link: 0 Off (only this device, only its own buttons), 1 All (every linked device captures),
// 2 Sel (only the device on the selected track captures, whichever button was pressed).
// All/Sel is one setting shared by every linked device: changing it on one changes it on the others.
var GROUP_NAMES = ["off", "all", "selected"];
function link(v) {
    v = clampInt(v, 0, 3);                  // 0 off, 1 all, 2 selected track, 3 auto (whoever was playing)
    if (v === P.group) return;
    P.group = v;
    shareChanged("link", v);
}
function groupmode(origin, v) {             // from devices built before shared settings
    v = clampInt(v, 1, 2);
    if (origin === uid || P.group === 0 || P.group === v || SHARE.own.link) return;
    P.group = v;
    outlet(0, "linkparam", v);
}

// is the selected track this device's track, or one of its layer tracks?
function selectedIsMine() {
    var src = sourceTrack();
    if (src.index < 0) return false;
    var sel = live("live_set view selected_track");
    var sp = sel.unquotedpath || String(sel.path).replace(/"/g, "");
    var m = /^live_set tracks (\d+)$/.exec(sp);
    if (!m) return false;
    var si = +m[1];
    if (si === src.index) return true;
    if (si < src.index) return false;
    for (var i = src.index + 1; i <= si; i++) {
        var t = live("live_set tracks " + i);
        if (!isLayer(t)) return false;
    }
    return true;
}

// does any track in the set run a linked Capture Audio that would take a "selected" capture?
function selectedHasDevice() {
    var sel = live("live_set view selected_track");
    var sp = sel.unquotedpath || String(sel.path).replace(/"/g, "");
    var m = /^live_set tracks (\d+)$/.exec(sp);
    if (!m) return false;
    for (var i = +m[1]; i >= 0; i--) {
        var t = live("live_set tracks " + i);
        var n = t.getcount("devices");
        for (var k = 0; k < n; k++) if (CAP_DEVICE_RE.test(getStr(live("live_set tracks " + i + " devices " + k), "name"))) return true;
        if (!hasNoInput(t)) return false;  // walked past the layer block
    }
    return false;
}
function latency(ms) {
    var v = +ms || 0, ch = Math.abs(v - P.latencyMs) > 1e-6;
    P.latencyMs = v;
    if (ch) shareChanged("latency", v);
}
function head(v) { headFrac = v; }

function clampInt(v, lo, hi) {
    v = Math.round(+v || 0);
    return v < lo ? lo : (v > hi ? hi : v);
}

// ---------------------------------------------------------------- helpers

// ---- LiveAPI objects are never thrown away.
// Each one is slow for Max to free: when V8 garbage-collects it, Max makes a round trip into Live, on Live's
// main thread. A few a second add up to tens of thousands in a day, and then one collection freezes Live for
// minutes. (Dropping one without setting its id to 0 also leaves its listener in Live for good.)
// So there is a small pool of real objects that get pointed at new paths. live(path) returns a light handle on
// one of them; about 5 s later the object goes back to the pool and the handle goes dead: it answers 0 and does
// nothing, so code that kept one too long can't touch the wrong track. (Nothing is taken back while calibrating.)
var HELD = [], POOL = [], HOLD_MS = 5000, sweepT = 0, liveMade = 0;
class Live {
    constructor(o) { this.o = o; }
    get(k) { return this.o ? this.o.get(k) : [0]; }
    set(...a) { if (this.o) this.o.set(...a); }
    call(...a) { return this.o ? this.o.call(...a) : 0; }
    getcount(k) { return this.o ? this.o.getcount(k) : 0; }
    get id() { return this.o ? this.o.id : 0; }
    get path() { return this.o ? this.o.path : ""; }
    get unquotedpath() { return this.o ? this.o.unquotedpath : ""; }
}
function live(path) {
    var o = POOL.pop();
    if (o) o.path = path;
    else { o = new LiveAPI(path); liveMade++; }
    var h = new Live(o);
    HELD.push([Date.now(), h]);
    return h;
}
// for code that comes back to an object after a wait: keep it for this long as well
function keepLive(h, ms) {
    for (var i = HELD.length - 1; i >= 0; i--) if (HELD[i][1] === h) { HELD[i][0] = Math.max(HELD[i][0], Date.now() + ms); return h; }
    return h;
}
function releaseLive() {
    var now = Date.now();
    if (now - sweepT < 1000 || calBusy) return;
    sweepT = now;
    HELD = HELD.filter(function (e) {
        if (now - e[0] <= HOLD_MS) return true;
        var o = e[1].o;
        e[1].o = null;
        try { o.id = 0; POOL.push(o); } catch (x) { log("release", x); }
        return false;
    });
}

function arr(x) {
    if (x === undefined || x === null) return [];
    if (typeof x === "number") return [x];
    return x;
}
function getNum(api, prop) {
    var r = api.get(prop);
    if (r && r.length !== undefined) return +r[0];
    return +r;
}
function getStr(api, prop) {
    var r = api.get(prop);
    if (r && r.length !== undefined && typeof r !== "string") return String(r.join(" "));
    return String(r);
}

function timing() {
    var song = live("live_set");
    var num = getNum(song, "signature_numerator") || 4;
    var den = getNum(song, "signature_denominator") || 4;
    return {
        song: song,
        tempo: getNum(song, "tempo"),
        barLen: num * 4 / den,
        playing: getNum(song, "is_playing") ? true : false,
        cst: getNum(song, "current_song_time"),
        quant: getNum(song, "clip_trigger_quantization")
    };
}

function frames() { return RING.framecount(); }

function mod(a, n) { return ((a % n) + n) % n; }

// read `cnt` samples of channel `ch` (1-based) ending just before unnormalized index `end`
function readBack(ch, end, cnt) {
    var F = frames();
    var start = end - cnt;
    var s = mod(start, F);
    if (s + cnt <= F) return arr(RING.peek(ch, s, cnt));
    var first = F - s;
    var a = arr(RING.peek(ch, s, first));
    var b = arr(RING.peek(ch, 0, cnt - first));
    var out = new Array(cnt);
    for (var i = 0; i < first; i++) out[i] = a[i];
    for (var j = 0; j < cnt - first; j++) out[first + j] = b[j];
    return out;
}

function readHead() {
    headFrac = null;
    outlet(1, "bang"); // snapshot~ answers synchronously via head()
    if (headFrac === null || !(headFrac > 0)) return null;
    var F = frames();
    return Math.min(F - 1, Math.floor(headFrac * F));
}

function unwrap(v, ref) { return v + MOD * Math.round((ref - v) / MOD); }

// newest written sample and its absolute beat position
function newest(info) {
    if (!RING) return null;
    var h = readHead();
    if (h === null) return null;
    var idx = h - 1;
    var v = arr(RING.peek(3, mod(idx, frames()), 1))[0];
    return { idx: idx, v: v, pos: unwrap(v, info.cst) };
}

// ---------------------------------------------------------------- trigger

// CAPTURE gestures (also from a footswitch):
//   tap                      -> capture (or commit the timeline selection, if there is one)
//   tap again while waiting  -> capture now, ending at the bar line just passed
//   double-tap (< 450 ms)    -> take it back: cancel a waiting capture, or undo the one just made
var DOUBLE_TAP_MS = 400;
var tapTask = null;     // a single tap waits this long to see whether a second one follows
function pressed(v, nb) {
    if (v === 0 || v === "0") return;
    releaseButton("Capture");
    var now = Date.now();
    if (now - lastPress < 60) return;            // contact bounce
    lastPress = now;
    if (nb !== undefined) { trigger(nb); return; }  // one-tap length buttons act at once
    if (tapTask) { tapTask.cancel(); tapTask = null; takeBack(); return; }
    // Decide the bar lines now, from the moment of the press, then act once the double-tap window closes.
    var Eauto, Enow;
    try {
        var info = timing(), n = newest(info);
        if (n) {
            var musical = n.pos - latencyBeats(info);
            Eauto = predictEnd(musical, info.barLen, info.playing, P.bars);
            Enow = Math.floor(musical / info.barLen + 1e-6) * info.barLen;
        }
    } catch (e) { }
    VIEW.tapAt = now;
    tapTask = later(DOUBLE_TAP_MS, function () {
        tapTask = null;
        if (VIEW.pending && VIEW.pendingJob) { captureNow(Enow); return; }
        if (VIEW.sel) { commitSelection(); return; }
        if (winSel()) { commitWinSel(); return; }
        if (askFree(function () { trigger(undefined, Eauto); })) return;       // stopped, and something was played since
        trigger(undefined, Eauto);
    });
}

// mappable Undo button
function undo(v) { if (v === 0 || v === "0") return; releaseButton("Undo Capture"); takeBack(); }

function takeBack() {
    if (VIEW.pendingJob) {
        var id = VIEW.pendingJob.id;
        cancelJob(id);
        messnamed(BUS, "canceljob", uid, id);
        status("Cancelled");
        VIEW.flash = { kind: "undone", t: Date.now(), text: "Cancelled", sub: "Nothing was captured", btn: "CANCELLED" };
        return;
    }
    // The last capture may have been made by other tracks only (Link: Sel or Auto), so go by the last
    // press this device knows about, and let whichever devices captured for it undo theirs.
    var id2 = JOB && !JOB.undone ? JOB.id : LAST ? LAST.job : null;
    FREE.done = 0;
    if (!id2) { status("Nothing to undo"); return; }
    if (JOB && JOB.id === id2) JOB.undone = true;
    var mine = LAST && LAST.job === id2;
    ABORT[id2] = 1;                     // in case its clip isn't placed yet
    if (!mine && JOB && JOB.id === id2 && (JOB.mode === 0 || (JOB.mode === 3 && !autoNames(1)))) {
        status("Nothing to undo: the last press captured nothing, skipped");
        VIEW.flash = { kind: "failed", t: Date.now(), text: "Nothing to undo", sub: "The last press captured nothing", btn: "NOTHING" };
        return;
    }
    if (mine) undoLast(id2);
    messnamed(BUS, "undojob", uid, id2);
    if (!mine) {
        var who = autoNames(2);
        status("Undone on the tracks that captured");
        VIEW.flash = { kind: "undone", t: Date.now(), text: "Undone", sub: who ? "Removed " + who : "On the tracks that captured" };
    }
}

function cancelJob(id) {
    if (VIEW.pendingJob && VIEW.pendingJob.id === id) {
        if (waitTask) { waitTask.cancel(); waitTask = null; }
        VIEW.pending = null; VIEW.pendingJob = null;
        if (JOB && JOB.id === id) JOB.undone = true;
    }
    ABORT[id] = 1;
}
function canceljob(origin, id) { if (origin !== uid) cancelJob(id); }
function undojob(origin, id) {
    if (origin === uid) return;
    if (JOB && JOB.id === id) JOB.undone = true;
    cancelJob(id);
    if (LAST && LAST.job === id) undoLast(id);
}

// tap while waiting: don't wait, end at the bar line that already passed
function captureNow(Eat) {
    var j = VIEW.pendingJob;
    if (!j) return;
    var E = Eat;
    if (E === undefined) {
        var info = timing(), n = newest(info);
        if (!n) return;
        E = Math.floor((n.pos - latencyBeats(info)) / j.barLen + 1e-6) * j.barLen;
    }
    cancelJob(j.id);
    messnamed(BUS, "canceljob", uid, j.id);
    if (E <= j.E - j.bars * j.barLen) { status("Too early: no complete bar yet"); return; }
    trigger(j.bars, E);
}

var LAST = null;     // the clip this device made last: { job, slotPath, clipName, trackPath, trackName, created }
var ABORT = {};

// Where that clip is now. Track numbers shift when a linked device (or you) adds or removes a track to the
// left, so the number is only a first guess: what counts is the track's name and the clip's.
function findLast(L) {
    var slot = /clip_slots \d+$/.exec(L.slotPath)[0];
    var has = function (tp) { var c = live(tp + " " + slot + " clip"); return +c.id !== 0 && getStr(c, "name").indexOf(L.clipName) >= 0; };
    var at = function (tp) { return { trackPath: tp, slotPath: tp + " " + slot, index: +/tracks (\d+)$/.exec(tp)[1] }; };
    if (getStr(live(L.trackPath), "name") === L.trackName && has(L.trackPath)) return at(L.trackPath);
    var n = live("live_set").getcount("tracks"), others = [];
    for (var i = 0; i < n; i++) {
        var tp = "live_set tracks " + i;
        if (!has(tp)) continue;
        if (getStr(live(tp), "name") === L.trackName) return at(tp);
        others.push(tp);
    }
    // the track was renamed: only if there is no doubt which clip it is (linked captures share a clip name)
    return others.length === 1 && !L.linked ? at(others[0]) : null;
}
function undoLast(id) {
    var L = LAST;
    if (!L || (id && L.job !== id)) return;
    LAST = null;
    L.linked = !!(JOB && JOB.id === L.job && JOB.mode > 0);
    try {
        var f = findLast(L);
        if (!f) { status("Nothing to undo (clip already gone)"); return; }
        var t = live(f.trackPath), clipsOnTrack = 0, ns = t.getcount("clip_slots");
        for (var k = 0; k < ns; k++) if (getNum(live(f.trackPath + " clip_slots " + k), "has_clip")) clipsOnTrack++;
        if (L.created && getStr(t, "name") === L.trackName && clipsOnTrack === 1) {
            workStart("Undoing", "Removing " + L.trackName + "  \u00b7  Live may pause for a moment", { undo: true });
            later(BEFORE_SLOW_MS, function () {
                try {
                    var g = findLast(L);           // again: a linked device may have removed its layer meanwhile
                    if (!g || getStr(live(g.trackPath), "name") !== L.trackName) { status("Undo failed: can't find " + L.trackName); return; }
                    live("live_set").call("delete_track", g.index);
                    status("Undone: removed " + L.trackName);
                    VIEW.flash = { kind: "undone", t: Date.now(), text: "Undone", sub: "Removed " + L.trackName };
                } catch (e) { status("Undo failed: " + e); }
            });
            return;
        } else {
            live(f.slotPath).call("delete_clip");
            status("Undone: removed the clip from " + L.trackName);
        }
        VIEW.flash = { kind: "undone", t: Date.now(), text: "Undone", sub: VIEW.status.replace(/^Undone: r/, "R") };
    } catch (e) { status("Undo failed: " + e); }
}
function bang() { pressed(1); }
function capture() { pressed(1); }

// where a capture pressed now would end (beats), given the newest musical position
// Where a capture of nb bars, pressed at `musical`, ends.
// Auto thinks in phrases of the capture's own length, counted from the song's bar 1 (4 bars: 1-4,
// 5-8, 9-12 ...): pressed in the first half of a phrase, it takes the phrase that just finished (so a
// press a bar or two late still gets the 4 bars you played); pressed in the second half, it waits for
// the phrase you're in to finish. Last bar / Next bar: the bar line just passed / the next one.
function predictEnd(musical, bl, playing, nb) {
    var lastLine = Math.floor(musical / bl + 1e-6) * bl;
    var mode = END_NAMES[P.endMode];
    var E;
    if (mode === "last") E = lastLine;
    else if (mode === "next") E = lastLine + bl;
    else {
        var len = (nb || P.bars) * bl;
        var lastPhrase = Math.floor(musical / len + 1e-6) * len;
        var early = musical - lastPhrase <= len / 2 + 1e-6;
        if (!playing) E = early ? lastPhrase : lastLine;        // stopped: never wait
        else E = early && lastPhrase - len >= -1e-6 ? lastPhrase : lastPhrase + len;
        if (E - len < -1e-6 && !playing) E = lastLine;           // before the first full phrase
    }
    if (!playing && E > musical) E = lastLine;
    return E;
}

function trigger(nbOverride, eOverride, onlyHere) {
    if (!deviceReady || !sr || !RING) { status("Not ready (is Live's audio engine on?)"); return; }
    keepListening();
    var info = timing();
    var n = newest(info);
    if (!n) { status("No audio yet: is the audio engine running?"); return; }
    var latB = latencyBeats(info);
    var musical = n.pos - latB;
    var bl = info.barLen;
    var nb = nbOverride || P.bars;
    var E = eOverride !== undefined ? eOverride : predictEnd(musical, bl, info.playing, nb);
    var job = { origin: uid, id: uid + "_" + now36(), E: E, bars: nb, barLen: bl, mode: P.group, force: P.group !== 3 };
    if (P.group === 3 && onlyHere) { job.mode = 0; job.force = true; }     // bars picked by hand: just this track
    handledJobs[job.id] = 1; dropSel();
    noteJob(job.id, job.mode, nb);
    if (job.mode > 0) messnamed(BUS, "job", job.origin, job.id, job.E, job.bars, job.barLen, P.group);
    if (P.group === 2 && !selectedIsMine()) {
        status(selectedHasDevice() ? "Sent to the selected track" : "Selected track has no capture device (Link: Sel)");
        return;
    }
    schedule(job);
}

function now36() { return Date.now().toString(36); }

// global capture from another (linked) device
function job(origin, id, E, nb, bl, mode) {
    if (origin === uid || handledJobs[id]) return;
    dropSel();
    if (P.group === 0) return;
    mode = mode === undefined ? 1 : +mode;
    noteJob(id, mode, +nb);
    if (mode === 2 && !selectedIsMine()) return;
    handledJobs[id] = 1;
    schedule({ origin: origin, id: id, E: +E, bars: +nb, barLen: +bl, mode: mode, force: mode === 2 });
}

function schedule(j) {
    log("job: bars", j.bars, "ending at bar", Math.round(j.E / j.barLen) + 1, "(E beat", j.E, ")");
    if (waitTask) { waitTask.cancel(); waitTask = null; }
    var info = timing();
    var n = newest(info);
    if (!n) { status("No audio yet"); return; }
    var latB = latencyBeats(info);
    var need = j.E + latB + 0.01;
    var d = need - n.pos;
    if (d <= 0) { doCapture(j); return; }
    if (!info.playing) { status("Transport stopped before that bar line"); return; }
    var ms = d * 60000 / info.tempo + 80;
    VIEW.pending = { S: j.E - j.bars * j.barLen, E: j.E };
    VIEW.pendingJob = j;
    status("Waiting for the bar line... (" + j.bars + " bar" + (j.bars > 1 ? "s" : "") + ")");
    waitTask = later(ms, function () { waitTask = null; doCapture(j); });
}

// ---------------------------------------------------------------- capture

function doCapture(j) {
    VIEW.pending = null; VIEW.pendingJob = null;
    if (ABORT[j.id]) return;
    workStart("Saving " + plural(j.bars), IS_MIDI ? "Collecting notes" : "Writing audio",
              { S: j.E - j.bars * j.barLen, E: j.E });
    try {
        doCaptureInner(j);
    } catch (e) {
        status("Error: " + e);
        log(e && e.stack ? e.stack : e);
    }
}


// Walk back from the newest sample and find the ring index of each target beat (targets descending).
function walkTargets(info, n, targets) {
    var F = frames();
    var found = new Array(targets.length);
    var ti = 0;
    var pos = n.pos, prevV = n.v, idx = n.idx; // idx: unnormalized index of sample at `pos`
    var steps = 0;
    var maxSteps = F - Math.round(sr * 0.5);
    var inc = info.tempo / 60 / sr;   // expected beats per sample
    var maxJump = 0.25;               // forward jumps up to this are real time (host vector hiccups)
    var CH = 16384;
    var done = false, moved = idx;    // moved: where the song was last seen moving
    // exact hit on newest sample
    while (ti < targets.length && Math.abs(pos - targets[ti]) < 1e-9) { found[ti++] = idx; }
    while (!done && steps < maxSteps) {
        var cnt = Math.min(CH, maxSteps - steps);
        var a = readBack(3, idx, cnt); // samples idx-cnt .. idx-1
        for (var q = cnt - 1; q >= 0; q--) {
            var v = a[q];
            var d = prevV - v;
            if (d < -MOD / 2) d += MOD; else if (d > MOD / 2) d -= MOD;
            if (!(d >= 0 && d < maxJump)) d = 0; // relocation / loop wrap: no musical time passes
            var newPos = pos - d;
            var curIdx = idx - (cnt - q);
            if (d > 0) moved = curIdx;
            while (ti < targets.length && newPos < targets[ti]) {
                // target lies between this sample and the next (later) one: count back from the later one
                var back = Math.round((pos - targets[ti]) / inc);
                var fi = curIdx + 1 - back;
                if (fi < curIdx) fi = curIdx;
                found[ti] = fi;
                ti++;
            }
            if (ti >= targets.length) { done = true; break; }
            pos = newPos; prevV = v;
        }
        idx -= cnt; steps += cnt;
    }
    // bars that begin right where playback was started (nothing before them to cross the line)
    while (ti < targets.length && pos - targets[ti] < 0.02) found[ti++] = moved;
    return { found: found, done: ti >= targets.length, pos: pos };
}

function doCaptureInner(j) {
    if (IS_MIDI) { doCaptureNotes(j); return; }
    var info = timing();
    var n = newest(info);
    if (!n) { status("No audio yet"); return; }
    var F = frames();
    var latB = latencyBeats(info);

    // bar lines from E back to S (descending), shifted by input latency, then the padding bars before S
    var padBars = P.pad;
    var targets = [];
    for (var k = 0; k <= j.bars + padBars; k++) targets.push(j.E - k * j.barLen + latB);
    if (n.pos < targets[0] - 1e-6) { status("That bar line hasn't been reached yet"); return; }

    var w = walkTargets(info, n, targets);
    var found = w.found, pos = w.pos;
    var nWin = j.bars + 1;                       // targets[0..j.bars] are the window itself
    for (var k2 = 0; k2 < nWin; k2++) if (found[k2] === undefined) {
        var have = Math.floor((n.pos - pos) / j.barLen);
        status("Only ~" + Math.max(0, have) + " bars of history at this tempo. Try fewer bars.");
        return;
    }
    var preBars = 0;                             // padding before: as many whole bars as the history holds
    var barSamps = j.barLen * 60 / info.tempo * sr;   // and not across a stop: the time spent stopped would come along
    while (preBars < padBars && found[nWin + preBars] !== undefined && found[nWin + preBars - 1] - found[nWin + preBars] < 1.25 * barSamps) preBars++;

    var winStart = found[j.bars];
    var endIdx = found[0];
    if (endIdx - winStart <= 0) { status("Nothing to capture (transport stopped?)"); return; }
    var startIdx = found[j.bars + preBars];
    // padding after: what has already been recorded past the end line, up to the same length
    var postSamps = Math.max(0, Math.min(Math.round(padBars * j.barLen * 60 / info.tempo * sr), n.idx + 1 - endIdx));
    if (postSamps < 0.01 * sr) postSamps = 0;    // a sliver after the loop would only get in the way of its last bar line
    var len = endIdx + postSamps - startIdx;

    if (j.mode === 3 && !j.force) {
        var J = judgeLevels(windowLevels(winStart, endIdx), 0.1, learnedFloor());
        log("auto:", J.on ? "capture" : "skip", J.why, "floor", J.floor.toFixed(1), "thr", J.thr.toFixed(1), "sec", J.sec.toFixed(1));
        tellVerdict(j.id, J.on ? 1 : 0);
        if (!J.on) { status("Not playing here (" + J.why + "), skipped"); return; }
    } else tellVerdict(j.id, 1);

    // copy audio (loudness is judged on the window only)
    OUT.send("sizeinsamps", len);
    var peak = 0;
    for (var ch = 1; ch <= 2; ch++) {
        var o = 0;
        while (o < len) {
            var c = Math.min(65536, len - o);
            var data = readBack(ch, startIdx + o + c, c);
            for (var z = 0; z < data.length; z++) {
                var gi = startIdx + o + z;
                if (gi >= winStart && gi < endIdx) { var av = Math.abs(data[z]); if (av > peak) peak = av; }
            }
            OUT.poke(ch, o, data);
            o += c;
        }
    }
    if (peak < 0.0003 && !j.force) { status("Silent here, skipped (linked capture)"); return; }

    // warp markers: one per bar line, in seconds from file start; beat 0 = the window's start,
    // padding bars before it get negative beats (Live keeps them outside the loop)
    var markers = [];
    for (var b = -preBars; b <= j.bars; b++) {
        var fi = found[j.bars - b];
        markers.push({ beat: b * j.barLen, sec: (fi - startIdx) / sr });
    }

    // where the end of the file falls on the grid (the padding after the loop)
    var tailBeat = j.bars * j.barLen + postSamps / sr * info.tempo / 60;

    VIEW.last = { S: j.E - j.bars * j.barLen, E: j.E, t: Date.now(), bars: j.bars };
    var meta = { job: j.id, bars: j.bars, barLen: j.barLen, S: j.E - j.bars * j.barLen, E: j.E, len: len, peak: peak,
                 tailBeat: tailBeat, fileSec: len / sr };
    var trk = sourceTrack();
    var fname = safe(trk.name) + " " + stamp() + " " + j.bars + "bar.wav";
    var path = folder() + "/" + fname;
    OUT.send("writewave", path);
    status("Writing " + fname);
    afterWrite(path, markers, meta, 0);
}

function afterWrite(path, markers, meta, tries) {
    later(tries === 0 ? 30 : 50, function () {
        var f = new File(path, "read");
        var ok = f.isopen && f.eof > 44;
        if (f.isopen) f.close();
        if (!ok) {
            if (tries < 40) { afterWrite(path, markers, meta, tries + 1); return; }
            status("Couldn't write the file. Does this folder exist? " + folder() + " (install.sh creates it)");
            return;
        }
        try { placeClip(path, markers, meta); }
        catch (e) { status("Error placing clip: " + e); log(e && e.stack ? e.stack : e); }
    });
}

// ---------------------------------------------------------------- Live set

// Latency (samples) of the devices that sit before this one in its chain(s).
// Live's delay compensation doesn't shift the transport we see, so we add it ourselves.
function chainLatencySamples() {
    var d = live("this_device");
    var p = d.unquotedpath || String(d.path).replace(/"/g, "");
    var parts = p.split(" ");
    var total = 0;
    for (var i = 0; i < parts.length - 1; i++) {
        if (parts[i] !== "devices") continue;
        var k = +parts[i + 1];
        var prefix = parts.slice(0, i).join(" ");
        for (var j = 0; j < k; j++) {
            try {
                var sib = live(prefix + " devices " + j);
                if (getNum(sib, "is_active") === 0) continue;
                var l = getNum(sib, "latency_in_samples");
                if (l > 0) total += l;
            } catch (e) { }
        }
    }
    return total;
}

var chainCache = { t: 0, v: 0 };
function latencyBeats(info, cached) {
    var autoSamps = 0;
    if (IS_MIDI) autoSamps = 0;
    else if (cached && Date.now() - chainCache.t < 5000) autoSamps = chainCache.v;
    else { try { autoSamps = chainLatencySamples(); } catch (e) { } chainCache = { t: Date.now(), v: autoSamps }; }
    return (P.latencyMs / 1000 + autoSamps / sr) * info.tempo / 60;
}

function sourceTrack() {
    var d = live("this_device");
    var p = d.unquotedpath || String(d.path).replace(/"/g, "");
    var m = /^live_set (tracks|return_tracks) (\d+)/.exec(p);
    if (!m) return { path: null, index: -1, name: "Capture" };
    var tp = "live_set " + m[1] + " " + m[2];
    var t = live(tp);
    return { path: tp, index: m[1] === "tracks" ? +m[2] : -1, name: getStr(t, "name"), api: t };
}

function isAudioTrack(t) {
    return getNum(t, "has_audio_input") === 1 && getNum(t, "has_midi_input") === 0 && getNum(t, "is_foldable") === 0;
}
function isMidiTrack(t) {
    return getNum(t, "has_midi_input") === 1 && getNum(t, "is_foldable") === 0;
}
function isMyKind(t) { return IS_MIDI ? isMidiTrack(t) : isAudioTrack(t); }
// a playback layer of this device's input: same kind of track, input set to No Input
function isLayer(t) { return isMyKind(t) && hasNoInput(t); }

// dry: only say where the clip would go and whether a track has to be made ({ name, create })
function destTrack(src, dry) {
    var mode = DEST_NAMES[P.dest];
    if (mode === "this" || src.index < 0) return dry ? { name: src.name, create: false } : src;
    var song = live("live_set");
    var count = song.getcount("tracks");
    // The block of playback tracks (audio, input = No Input) directly to the right of this track
    // holds its loop layers. Tracks with a live input (your other instruments) end the block.
    // New layer: an empty layer track that's already there is used first (leftmost), so Live
    // doesn't have to make a track mid-take; a new one is made only when none is left.
    var layers = 0, empty = null;
    for (var i = src.index + 1; i < count; i++) {
        var p = "live_set tracks " + i;
        var tr = live(p);
        if (!isLayer(tr)) break;
        layers++;
        if (mode === "free" && getNum(tr, "playing_slot_index") < 0 && getNum(tr, "fired_slot_index") < 0)
            return dry ? { name: getStr(tr, "name"), create: false } : { path: p, index: i, name: getStr(tr, "name"), api: tr };
        if (!empty && mode !== "free" && isEmptyLayer(tr, mode === "newfx")) empty = { path: p, index: i, name: getStr(tr, "name"), api: tr };
    }
    if (dry) return empty ? { name: empty.name, create: false } : { name: src.name + " L" + (layers + 1), create: true };
    if (empty) {
        try { if (getNum(empty.api, "current_monitoring_state") !== 1) empty.api.set("current_monitoring_state", 1); } catch (e) { }  // Auto: plays its clips
        return empty;
    }
    var name = src.name + " L" + (layers + 1);
    if (mode === "newfx") return newFxLayer(src, name);
    return newLayer(src, name, src.index + layers + 1);
}

// Say where the clip is going. If Live has to make a track for it, show that and come back a moment
// later (returns true: the caller stops and `again` runs then).
function announceDest(src, meta, again) {
    meta.planned = true;
    var plan;
    try { plan = destTrack(src, true); } catch (e) { return false; }
    if (!plan.create) { workPhase("Saving " + amount(meta), "\u2192 " + plan.name); return false; }
    workPhase("Making a new layer", plan.name + "  \u00b7  Live may pause for a moment");
    later(BEFORE_SLOW_MS, function () {
        try { again(); } catch (e) { status("Error placing clip: " + e); log(e && e.stack ? e.stack : e); }
    });
    return true;
}

// A layer with no clips at all, of the right make: with plugins for "New layer + FX" and for MIDI
// (a MIDI layer needs its instrument), without for a plain audio "New layer".
function isEmptyLayer(t, withDevices) {
    var n = t.getcount("clip_slots"), tp = t.unquotedpath || String(t.path).replace(/"/g, "");
    for (var k = 0; k < n; k++) if (getNum(live(tp + " clip_slots " + k), "has_clip")) return false;
    return (t.getcount("devices") > 0) === !!withDevices;
}

// a plain playback track at the end of this track's layer block, routed like it
function newLayer(src, name, idx) {
    var song = live("live_set");
    song.call("create_audio_track", idx);
    var p = "live_set tracks " + idx;
    var t = live(p);
    t.set("name", name);
    try { t.set("color", getNum(src.api, "color")); } catch (e) { }
    setNoInput(t);
    copyOutput(src.api, t);
    try { t.set("current_monitoring_state", 1); } catch (e) { } // Auto
    return { path: p, index: idx, name: name, api: t, created: true };
}

// a copy of the input track (same plugins), turned into a playback track
function newFxLayer(src, name) {
    var song = live("live_set");
    song.call("duplicate_track", src.index);
    var idx = src.index + 1;
    var p = "live_set tracks " + idx;
    var t = live(p);
    t.set("name", name);
    // drop capture devices on the copy (and anything inside its racks is left alone)
    var n = t.getcount("devices");
    for (var i = n - 1; i >= 0; i--) {
        var d = live(p + " devices " + i);
        if (CAP_DEVICE_RE.test(getStr(d, "name"))) t.call("delete_device", i);
    }
    var ns = t.getcount("clip_slots");
    for (var k = 0; k < ns; k++) {
        var cs = live(p + " clip_slots " + k);
        if (getNum(cs, "has_clip")) cs.call("delete_clip");
    }
    try { t.set("arm", 0); } catch (e) { }
    setNoInput(t);
    try { t.set("current_monitoring_state", 1); } catch (e) { }
    return { path: p, index: idx, name: name, api: t, created: true };
}

function routingList(t, prop) {
    var s = getStr(t, prop);
    var i = s.indexOf("{");
    try { var o = JSON.parse(s.slice(i)); return o[prop] || o; } catch (e) { return null; }
}

function copyOutput(fromT, toT) {
    try {
        var cur = routingList(fromT, "output_routing_type");
        var avail = routingList(toT, "available_output_routing_types") || [];
        for (var k = 0; k < avail.length; k++) {
            if (cur && avail[k].display_name === cur.display_name) { toT.set("output_routing_type", avail[k]); break; }
        }
        var curc = routingList(fromT, "output_routing_channel");
        var availc = routingList(toT, "available_output_routing_channels") || [];
        for (var m = 0; m < availc.length; m++) {
            if (curc && availc[m].display_name === curc.display_name) { toT.set("output_routing_channel", availc[m]); break; }
        }
    } catch (e) { log("copyOutput", e); }
}

function hasNoInput(t) {
    return /No Input/.test(getStr(t, "input_routing_type"));
}

function setNoInput(t) {
    if (hasNoInput(t)) return;
    var list = routingList(t, "available_input_routing_types") || [];
    for (var k = 0; k < list.length; k++) {
        if (list[k].display_name === "No Input") { t.set("input_routing_type", list[k]); break; }
    }
    if (!hasNoInput(t)) log("couldn't set No Input on", getStr(t, "name"));
}

function pickSlot(trk) {
    var song = live("live_set");
    var nScenes = song.getcount("scenes");
    var sel = live("live_set view selected_scene");
    var sp = sel.unquotedpath || String(sel.path).replace(/"/g, "");
    var m = /scenes (\d+)/.exec(sp);
    var start = m ? +m[1] : 0;
    var order = [];
    for (var i = start; i < nScenes; i++) order.push(i);
    for (var i2 = 0; i2 < start; i2++) order.push(i2);
    for (var k = 0; k < order.length; k++) {
        var p = trk.path + " clip_slots " + order[k];
        var s = live(p);
        if (getNum(s, "has_clip") === 0) return { path: p, index: order[k] };
    }
    song.call("create_scene", -1);
    var idx = song.getcount("scenes") - 1;
    return { path: trk.path + " clip_slots " + idx, index: idx };
}

function placeClip(path, markers, meta) {
    if (ABORT[meta.job]) { status("Cancelled"); return; }
    var src = sourceTrack();
    if (!src.path) { status("Device must be on a track"); return; }
    if (!meta.planned && announceDest(src, meta, function () { placeClip(path, markers, meta); })) return;
    var prevSel = live("live_set view selected_track");
    var prevSelId = +prevSel.id;
    var nTracks = live("live_set").getcount("tracks");
    var trk = destTrack(src);
    // Live selects a track it just created; put the selection back so "Link: Sel" keeps targeting you
    if (prevSelId && live("live_set").getcount("tracks") !== nTracks) {
        try { live("live_set view").set("selected_track", "id", prevSelId); } catch (e) { log("restore selection", e); }
    }
    var slot = pickSlot(trk);
    var s = live(slot.path);
    s.call("create_audio_clip", path);
    var clip = live(slot.path + " clip");
    if (!clip.id || +clip.id === 0) { status("Live refused the clip (" + path + ")"); return; }

    var wmOk = true;
    if (meta.free) {                               // raw, as if you had recorded it: no warping, no loop
        clip.set("warping", 0);
        clip.set("looping", 0);
        clip.set("start_marker", 0);
        clip.set("end_marker", meta.fileSec);
    } else {
        var L = meta.bars * meta.barLen;
        clip.set("warping", 1);
        wmOk = setWarpMarkers(clip, markers, meta);
        clip.set("looping", 1);
        clip.set("loop_end", L);
        clip.set("loop_start", 0);
        clip.set("end_marker", L);
        clip.set("start_marker", 0);
    }
    var clipName = amount(meta, true) + " " + clockStr();
    clip.set("name", clipName);
    LAST = { job: meta.job, slotPath: slot.path, clipName: clipName, trackPath: trk.path, trackName: trk.name, created: !!trk.created };
    VIEW.flash = { kind: "captured", t: Date.now(), text: "Captured " + amount(meta),
                   sub: "\u2192 " + trk.name + "  \u00b7  double-tap or Undo to take it back" };
    if (!wmOk) VIEW.flash = { kind: "failed", t: Date.now(), text: "Check the timing", btn: "CHECK",
                              sub: "Clip made on " + trk.name + ", but Live refused its bar lines" };
    tellVerdict(meta.job, 2, trk.name);

    var launched = "";
    if (P.launch && !meta.free) {
        launched = launchInPhase(clip, meta);
        try { if (getNum(trk.api || live(trk.path), "current_monitoring_state") === 0) launched += " (track is set to monitor In, so you won't hear it)"; } catch (e) { }
    }
    status("Captured " + amount(meta) + " -> " + trk.name +
        " slot " + (slot.index + 1) + (wmOk ? "" : " (warp check!)") + launched);
}

// Live keeps a marker of its own at the end of the file (it can't be removed). Put it on the beat where
// the file really ends, or the padding after the loop would be stretched.
function fixTail(clip, markers, meta) {
    try {
        var last = markers[markers.length - 1];
        var cur = readMarkers(clip) || [], m = null;
        for (var i = 0; i < cur.length; i++) {               // the end-of-file marker (not the shadow just after it)
            if (cur[i].sample_time < meta.fileSec - 0.05) continue;
            if (!m || cur[i].beat_time < m.beat_time) m = cur[i];
        }
        if (m) {
            // nothing after the loop: Live's marker is the last bar line
            var want = meta.fileSec - last.sec < 1e-3 ? last.beat : Math.max(meta.tailBeat, last.beat + 1 / 32);
            if (Math.abs(m.beat_time - want) > 1e-4) clip.call("move_warp_marker", m.beat_time, want - m.beat_time);
        }
        log("tail markers:", JSON.stringify(readMarkers(clip)));
    } catch (e) { log("fixTail", e); }
}

function readMarkers(clip) {
    var r = clip.get("warp_markers");
    var s = r && r.length !== undefined && typeof r !== "string" ? r.join(" ") : String(r);
    var i = s.indexOf("{");
    if (i < 0) return null;
    try {
        var o = JSON.parse(s.slice(i));
        return o.warp_markers || o;
    } catch (e) { return null; }
}

function markersMatch(clip, markers) {
    var cur = readMarkers(clip);
    if (!cur || !cur.length) return false;
    var hits = 0;
    for (var i = 0; i < markers.length; i++) {
        for (var j = 0; j < cur.length; j++) {
            if (Math.abs(cur[j].beat_time - markers[i].beat) < 1e-4 &&
                Math.abs(cur[j].sample_time - markers[i].sec) < 1e-4) { hits++; break; }
        }
    }
    return hits === markers.length;
}

function addMarker(clip, beat, sec) {
    try { clip.call("add_warp_marker", { beat_time: beat, sample_time: sec }); } catch (e) { }
}

function setWarpMarkers(clip, markers, meta) {
    var cur = readMarkers(clip) || [], i;
    // Live warps a new clip with a marker at the start and one at the end of the file, except when the file is
    // longer than about a minute: then there is only {beat 0, start of file} (plus the shadow marker after it).
    var hasEnd = cur.some(function (m) { return m.sample_time > meta.fileSec - 0.05; });
    if (cur.length && !hasEnd) setLongMarkers(clip, cur, markers, meta);
    else {
        // Remove whatever Live guessed, then pin each bar line. Live's end-of-file marker can't be removed,
        // and Live refuses a marker that would make the stretch after it faster than 999 BPM, so that
        // marker is first put where the file really ends (otherwise the last bar line won't stick when
        // there's little audio after the loop).
        for (i = 0; i < cur.length; i++) { try { clip.call("remove_warp_marker", cur[i].beat_time); } catch (e) { } }
        fixTail(clip, markers, meta);
        for (i = 0; i < markers.length; i++) if (meta.fileSec - markers[i].sec > 1e-3) addMarker(clip, markers[i].beat, markers[i].sec);
        fixTail(clip, markers, meta);
    }
    if (markersMatch(clip, markers)) return true;
    log("warp markers didn't stick; current:", JSON.stringify(readMarkers(clip)));
    return false;
}

// Long file: Live refuses a bar line that comes before beat 0 while its only marker says the file starts
// there. So move that marker to where the file really starts (the padding before the loop has negative
// beats), then add the bar lines from left to right, and one at the end of the file.
function setLongMarkers(clip, cur, markers, meta) {
    var z = cur[0], first = markers[0], last = markers[markers.length - 1];
    for (var i = 1; i < cur.length; i++) if (cur[i].sample_time < z.sample_time) z = cur[i];
    if (Math.abs(z.beat_time - first.beat) > 1e-6) clip.call("move_warp_marker", z.beat_time, first.beat - z.beat_time);
    for (var k = 1; k < markers.length; k++) addMarker(clip, markers[k].beat, markers[k].sec);
    if (meta.tailBeat > last.beat + 1 / 32) addMarker(clip, meta.tailBeat, meta.fileSec);
}

var QUANT_BEATS = [0, 32, 16, 8, 4, 2, 1, 1, 0.5, 0.5, 0.25, 0.25, 0.125, 0.125];

function launchInPhase(clip, meta) {
    // Start the new loop exactly where the song is: enter at the right bar of the phrase.
    var info = timing();
    var L = meta.bars * meta.barLen;
    var q = QUANT_BEATS[info.quant] || 0;
    if (q === 4) q = info.barLen; // "1 Bar" follows the time signature
    var now = info.cst;
    var T = q > 0 ? Math.ceil((now + 0.05) / q) * q : now;
    var off = mod(T - meta.S, L);
    if (off > L - 1e-6) off = 0;
    if (!info.playing) { clip.call("fire"); return ", launched"; }
    if (off > 1e-6) clip.set("start_marker", off);
    clip.call("fire");
    if (off > 1e-6) {
        // once it's running, put the start marker back to the top and make sure the phase is still right
        var wait = Math.max(50, (T - now + 0.5) * 60000 / info.tempo);
        keepLive(clip, wait + 1000);            // up to 8 bars, with a slow launch setting
        later(wait, function () { resetStart(clip, meta, 0, off); });
        return ", playing (enters at beat " + (Math.round(off * 100) / 100 + 1) + ")";
    }
    return ", playing";
}

function resetStart(clip, meta, step, off) {
    var L = meta.bars * meta.barLen;
    if (step === 0) {
        if (!getNum(clip, "is_playing")) { clip.set("start_marker", 0); return; }
        // Moving the start marker shifts playback by the same amount; undo that in the same tick.
        clip.set("start_marker", 0);
        clip.call("move_playing_pos", off);
        later(500, function () { resetStart(clip, meta, 1, off); });
        return;
    }
    var song = live("live_set");
    var cst = getNum(song, "current_song_time");
    var pp = getNum(clip, "playing_position");
    var want = mod(cst - meta.S, L);
    var err = mod(want - pp + L / 2, L) - L / 2;
    if (Math.abs(err) > 0.005) {
        clip.call("move_playing_pos", err);
        log("phase corrected by", err);
    }
}

// ---------------------------------------------------------------- files

// Captures go to <your User Library>/Samples/Captured Audio. The User Library is found from where this
// device was loaded (…/User Library/Presets/…), so any user name or library location works.
function folder() {
    try {
        var fp = String(JSTHIS.patcher.filepath || "").replace(/^[^:\/]*:(?=\/)/, "");
        var i = fp.indexOf("/Presets/");
        if (i > 0 && /User Library/.test(fp.slice(0, i))) return fp.slice(0, i) + "/Samples/Captured Audio";
        var m = /^(\/Users\/[^\/]+)\//.exec(fp);
        if (m) return m[1] + SUBFOLDER;
    } catch (e) { }
    return DEFAULT_HOME + SUBFOLDER;
}

function safe(s) {
    s = String(s || "Capture").replace(/[^A-Za-z0-9 _\-]/g, "").replace(/\s+/g, " ").trim();
    return s.length ? s.slice(0, 40) : "Capture";
}
function pad(n) { return (n < 10 ? "0" : "") + n; }
function stamp() {
    var d = new Date();
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + "-" + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
}
function clockStr() {
    var d = new Date();
    return pad(d.getHours()) + ":" + pad(d.getMinutes()) + ":" + pad(d.getSeconds());
}

// ---------------------------------------------------------------- debug

function dump(v) {
    if (v === 0 || v === "0") return;
    log("dump()");
    try { dumpInner(); } catch (e) { log("dump error", e, e && e.stack); }
}
function dumpInner() {
    var info = timing();
    var n = newest(info);
    log("sr", sr, "frames", RING ? frames() : -1, "head", headFrac, "tempo", info.tempo, "cst", info.cst,
        "chainLatency", chainLatencySamples(), "newest", n ? n.pos : null, "headIdx", n ? n.idx : null, "P", JSON.stringify(P), "folder", folder());

}
log("script loaded");

function anything() {
    log("unhandled message:", messagename, Array.prototype.slice.call(arguments).join(" "));
}

// ================================================================ display (v8ui)
// A live timeline: your input's waveform laid on Live's bar grid (already shifted by latency, so it sits
// where it will be cut), the "now" line, where a capture would end, brackets for each length, and the
// pending / just-captured region. Hover a bar to preview a capture from there; click to take it.

mgraphics.init();
mgraphics.relative_coords = 0;
mgraphics.autofill = 0;

var VIEW = {
    status: "Starting...", statusT: 0, pending: null, last: null,
    hoverX: -1, playing: false, now: 0, E: 0, bl: 4, tempo: 120, ok: false
};
var NB = 8192;                          // peak buckets: 1/16 beat each, 512 bars of history slots
var peakVal = new Float32Array(NB);
var peakKey = new Float64Array(NB).fill(-1e9);
var readIdx = null;                     // unnormalized ring index we've scanned up to
var viewTask = null, viewSong = null;
var WINDOW_BARS = 17;                   // bars shown (16 back + the bar in progress)

function startView() {
    if (viewTask) return;
    viewSong = new LiveAPI("live_set");
    viewTask = new Task(viewFrame, JSTHIS);
    viewTask.interval = 40;             // the clock ticks at 25 fps; frames are skipped when there's nothing to show
    viewTask.repeat();
}

// ---- song state. Live tells us when tempo, time signature, play state or the selected track change
// (observers), instead of the display asking 25 times a second. Song position comes from our own beat
// clock (the ring's beat channel); Live's current_song_time is only read about once a second, and right
// away when the transport starts/stops or the position jumps, as the reference for unwrapping it.
var SONG = { ok: false, tempo: 120, num: 4, den: 4, playing: false, cst: 0, cstT: 0, resync: true, selDirty: true, obs: [], readyT: 0, playT: 0, checkT: 0, bad: 0 };
// Objects made while Live is still loading the device never report anything, so wait a little, and
// compare with Live every 5 s: if the observers have gone deaf, make new ones.
function songObservers() {
    if (SONG.ok) return true;
    if (!deviceReady || Date.now() - SONG.readyT < 1500) return false;
    if (!viewSong || +viewSong.id === 0) { viewSong = new LiveAPI("live_set"); if (+viewSong.id === 0) return false; }
    SONG.tempo = getNum(viewSong, "tempo");
    SONG.num = getNum(viewSong, "signature_numerator") || 4;
    SONG.den = getNum(viewSong, "signature_denominator") || 4;
    SONG.playing = getNum(viewSong, "is_playing") ? true : false;
    var watch = function (path, prop, fn) {
        var o = new LiveAPI(function (args) {
            try { var a = arr(args); if (a[0] === prop) fn(a[1], a); } catch (e) { }
        }, path);
        o.property = prop;
        SONG.obs.push(o);               // keep a reference, or the observer is collected
    };
    watch("live_set", "tempo", function (v) { if (+v > 0) SONG.tempo = +v; });
    watch("live_set", "signature_numerator", function (v) { if (+v > 0) SONG.num = +v; });
    watch("live_set", "signature_denominator", function (v) { if (+v > 0) SONG.den = +v; });
    watch("live_set", "is_playing", function (v) { SONG.playing = +v ? true : false; SONG.resync = true; FREE.stop = Date.now(); FREE.off = false; FREE.span = null; FREE.done = 0; if (SONG.playing) { SONG.playT = Date.now(); dropSel(); } });
    watch("live_set view", "selected_track", function () { SONG.selDirty = true; });
    SONG.ok = true;
    return true;
}
function checkObservers() {
    if (!SONG.ok) { songObservers(); return; }
    if (Date.now() - SONG.checkT < 5000) return;
    SONG.checkT = Date.now();
    var p = getNum(viewSong, "is_playing") ? true : false;
    if (p === SONG.playing) { SONG.bad = 0; return; }
    if (++SONG.bad < 2) { SONG.checkT -= 4000; return; }   // could be the moment it changed: look again in a second
    log("observers restarted");
    for (var i = 0; i < SONG.obs.length; i++) try { SONG.obs[i].id = 0; } catch (e) { }
    SONG.obs = []; SONG.ok = false; SONG.bad = 0; SONG.resync = true;
    songObservers();
}
function resyncSongTime() {
    SONG.cst = getNum(viewSong, "current_song_time"); SONG.cstT = Date.now(); SONG.resync = false;
}
function songTimeRef() {               // estimate of current_song_time now, good to well within ±32 beats
    return SONG.cst + (SONG.playing ? (Date.now() - SONG.cstT) * SONG.tempo / 60000 : 0);
}

// ---- frame pacing. Max only paints the display while it's on screen, so a paint in the last 400 ms
// means visible. Hidden: no display work at all (a 1 Hz check notices when it's shown again, and the
// waveform is caught up from the recording). Visible: 25 fps while playing, busy or under the mouse,
// 8 fps when stopped and idle.
var lastPaintT = 0, lastFrameT = 0, lastInteractT = 0;
function viewFrame() {
    var now = Date.now();
    releaseLive();
    try { checkObservers(); } catch (e) { }
    var visible = now - lastPaintT < 400;
    var busy = VIEW.work || VIEW.pending || VIEW.drag || (VIEW.flash && now - VIEW.flash.t < 5000) || now - lastInteractT < 1500;
    var interval = !visible ? 1000 : (SONG.playing || busy) ? 40 : 120;
    if (now - lastFrameT < interval - 5) return;
    lastFrameT = now;
    try { freeTick(); } catch (e) { }
    if (visible || IS_MIDI) { try { updatePeaks(visible); } catch (e) { } }   // MIDI: keep watching for position jumps
    if (visible) { try { updateCapButton(viewState()); } catch (e) { } }
    mgraphics.redraw();                // if we're on screen this paints (and marks us visible)
}

function updatePeaks(visible) {
    if (!RING || !sr) { VIEW.ok = false; return; }
    // LiveAPI objects made before Live finished loading the device are dead (id 0): observers start once it's alive
    if (!songObservers()) { VIEW.ok = false; return; }
    if (SONG.resync || Date.now() - SONG.cstT > 1000) resyncSongTime();
    var info = { tempo: SONG.tempo, cst: songTimeRef(), playing: SONG.playing };
    var num = SONG.num, den = SONG.den;
    if (info.playing && !VIEW.playing && VIEW.sel) VIEW.sel = null;   // a selection is for stopped/paused review
    VIEW.bl = num * 4 / den; VIEW.tempo = info.tempo; VIEW.playing = info.playing;
    VIEW.cst = SONG.cst; VIEW.cstT = SONG.cstT;
    if (IS_MIDI) {
        var raw = rawNow();
        if (raw === null) { VIEW.ok = false; return; }
        watchJumps(raw, info.playing);
        VIEW.now = raw - latencyBeats(info, true);
        VIEW.E = predictEnd(VIEW.now, VIEW.bl, info.playing, P.bars);
        updateSelMine();
        VIEW.ok = true;
        return;
    }
    var h = readHead();
    if (h === null) { VIEW.ok = false; return; }
    var F = frames();
    // Where we are now (newest sample). A jump in song position (relocating, looping) means the
    // reference is stale: read Live's position again before unwrapping anything.
    var latB = latencyBeats(info, true);
    var vNew = arr(RING.peek(3, mod(h - 1, F), 1))[0];
    var rawNew = unwrap(vNew, info.cst);
    if (VIEW.rawPrev !== undefined) {
        var expect = info.playing ? (Date.now() - VIEW.rawPrevT) * info.tempo / 60000 : 0;
        if (Math.abs(rawNew - VIEW.rawPrev - expect) > 2) { resyncSongTime(); info.cst = songTimeRef(); rawNew = unwrap(vNew, info.cst); readIdx = null; }
    }
    VIEW.rawPrev = rawNew; VIEW.rawPrevT = Date.now();
    VIEW.now = rawNew - latB;
    // waveform peaks: scan what's new. After being hidden (or at start) go back over the shown window,
    // a few seconds of recording per frame, so the display fills in without a hiccup.
    var winSamps = Math.round(WINDOW_BARS * VIEW.bl * 60 / Math.max(20, info.tempo) * sr);
    if (readIdx === null || h - readIdx > winSamps || h < readIdx - F / 2) readIdx = h - Math.min(winSamps, F - sr);
    if (h < readIdx) readIdx -= F;      // ring wrapped since last frame
    var end = Math.min(h, readIdx + sr * 4);
    var cnt = end - readIdx;
    if (cnt > 0) {
        var a = readBack(1, end, cnt), b = readBack(2, end, cnt), p = readBack(3, end, cnt);
        var ref = info.cst - (h - end) / sr * (info.playing ? info.tempo / 60 : 0);   // song time near these samples
        for (var i = 0; i < cnt; i++) {
            var pos = unwrap(p[i], ref) - latB;
            var key = Math.floor(pos * 16);
            var slot = mod(key, NB);
            var v = Math.max(Math.abs(a[i]), Math.abs(b[i]));
            if (peakKey[slot] !== key) { peakKey[slot] = key; peakVal[slot] = v; }
            else if (v > peakVal[slot]) peakVal[slot] = v;
        }
    }
    readIdx = end;
    VIEW.E = predictEnd(VIEW.now, VIEW.bl, info.playing, P.bars);
    updateSelMine();
    VIEW.ok = true;
}

// "Link: Sel" dimming: worked out again when the selection changes (observer), or every 2 s
// (tracks can be added or moved without the selection changing)
function updateSelMine() {
    if (P.group !== 2) { VIEW.selMine = true; return; }
    if (!SONG.selDirty && Date.now() - (VIEW.selT || 0) < 2000) return;
    SONG.selDirty = false; VIEW.selT = Date.now();
    try { VIEW.selMine = selectedIsMine(); } catch (e) { VIEW.selMine = true; }
}

function rgba(c, a) { mgraphics.set_source_rgba(c[0], c[1], c[2], a === undefined ? (c[3] === undefined ? 1 : c[3]) : a); }

// Live theme colors (follow light/dark/high-contrast themes); fallbacks only if a name isn't available
function tc(name, fb) {
    try { var c = max.getcolor(name); if (c && c.length >= 3 && !(c[0] === 0 && c[1] === 0 && c[2] === 0 && c[3] === 0)) return c; } catch (e) { }
    return fb;
}
var themeCache = null, themeT = 0;
function themeColors() {
    if (themeCache && Date.now() - themeT < 1000) return themeCache;     // theme changes show up within a second
    themeT = Date.now();
    return (themeCache = themeColorsNow());
}
function themeColorsNow() {
    return {
        bg: tc("live_lcd_bg", [0.10, 0.105, 0.11, 1]),
        text: tc("live_lcd_title", [0.86, 0.87, 0.88, 1]),
        wave: tc("live_lcd_control_fg", [0.70, 0.72, 0.74, 1]),
        acc: tc("live_control_selection", [1.0, 0.63, 0.20, 1]),
        alt: tc("live_lcd_control_fg_alt", [0.40, 0.65, 1.0, 1]),
        dim: tc("live_lcd_control_fg_zombie", [0.45, 0.46, 0.48, 1])
    };
}

var FONT = "Ableton Sans Medium", FONT_B = "Ableton Sans Bold";
var HEAD = 34;          // header band (readout) height
var capText = "";

function plural(n) { return n + " bar" + (n === 1 ? "" : "s"); }
function barNo(beat, bl) { return Math.round(beat / bl) + 1; }
function destName() { return (IS_MIDI ? ["this track", "free layer", "new layer"] : ["this track", "free layer", "new layer", "new layer + FX"])[P.dest] || "new layer"; }

// what the device is doing, in one place (drives the readout and the CAPTURE button text)
function barRange(S, E, bl, cap) {
    var a = barNo(S, bl), b = barNo(E, bl) - 1;
    return a >= b ? (cap ? "Bar " : "bar ") + a : (cap ? "Bars " : "bars ") + a + "\u2013" + b;
}
function viewState() {
    var now = Date.now(), bl = VIEW.bl;
    if (!VIEW.ok) return { big: "Starting", small: VIEW.status || "" , btn: "CAPTURE" };
    var ws = winSel();
    if (ws && ws.shift) {
        if (P.group === 2 && VIEW.selMine === false) ws = null;          // falls through to "Inactive"
        else if (!VIEW.sel && !VIEW.pending && !VIEW.work && !(VIEW.flash && now - VIEW.flash.t < 1500)) {
            var ago = Math.round((VIEW.E - ws.E) / bl);
            return { big: plural(ws.n) + "  " + barRange(ws.S, ws.E, bl, false).replace(/^bars? /, ""),
                     small: (ago > 0 ? plural(ago) + " earlier" : "Moved") + "  \u00b7  CAPTURE takes these", btn: "CAPTURE " + ws.n };
        } else ws = null;
    }
    if (ws && !VIEW.sel && !VIEW.pending && !VIEW.work && !(VIEW.flash && now - VIEW.flash.t < 3000))
        return { big: "Selection \u00b7 " + plural(ws.n), small: barRange(ws.S, ws.E, bl, true) + "  \u00b7  picked in the window" + (ws.mine ? "" : ", not this track"), btn: "CAPTURE SEL", inactive: !ws.mine };
    var fr = !VIEW.sel && !ws && !VIEW.work && !VIEW.pending && !(VIEW.flash && now - VIEW.flash.t < 3000) ? freeShown() : null;
    if (fr) return { big: "Free take  " + mmss(fr.sec), small: (fr.mine ? "Played with the transport stopped" : "On " + fr.who) + "  \u00b7  click here for bars",
                     btn: "CAPTURE " + mmss(fr.sec), free: fr };
    if (P.group === 2 && VIEW.selMine === false && !VIEW.pending)
        return { big: "Inactive", small: "Track not selected (Link: Sel)", btn: "CAPTURE " + P.bars, inactive: true };
    if (VIEW.work && now - VIEW.work.t > 45000) VIEW.work = null;      // never stay stuck
    if (VIEW.work) {
        var dots = ["", ".", "..", "..."][Math.floor(now / 350) % 4];
        return { big: VIEW.work.phase + dots, small: VIEW.work.sub, btn: VIEW.work.undo ? "UNDOING\u2026" : "SAVING\u2026", working: true };
    }
    var flashMs = VIEW.flash && VIEW.flash.kind === "failed" ? 5000 : 3000;
    if (VIEW.flash && now - VIEW.flash.t < flashMs)
        return { big: (VIEW.flash.kind === "captured" ? "\u2713 " : "") + VIEW.flash.text, small: VIEW.flash.sub || VIEW.status, btn: VIEW.flash.btn || (VIEW.flash.kind === "captured" ? "\u2713 DONE" : "UNDONE"), flash: VIEW.flash.kind };
    if (VIEW.pending) {
        var left = Math.max(0, VIEW.pending.E - VIEW.now);
        var beats = Math.ceil(left - 1e-3), bars = Math.ceil(left / bl - 1e-3);
        var howLong = beats <= bl ? beats + (beats === 1 ? " beat" : " beats") : bars + " bars";   // a phrase can be bars away
        return { big: "Waiting \u00b7 " + howLong,
                 small: barRange(VIEW.pending.S, VIEW.pending.E, bl, true) + "  \u00b7  tap: now  \u00b7  double-tap: cancel",
                 btn: "WAIT \u00b7 " + (beats <= bl ? beats : bars + " BARS"), waiting: true };
    }
    if (VIEW.sel) {
        var sl = VIEW.sel;
        return { big: (VIEW.playing ? "Selection \u00b7 " : "Review \u00b7 ") + plural(sl.n),
                 small: barRange(sl.S, sl.E, bl, true) + (sl.raw && sl.raw !== sl.n ? " (snapped from " + sl.raw + ")" : "") + "  \u00b7  CAPTURE or double-click to make the clip",
                 btn: "CAPTURE SEL" };
    }
    if (!VIEW.playing) return { big: "Review", small: freeShown(true) ? "Transport stopped  \u00b7  click here for the free take" : "Transport stopped \u00b7 click or drag bars to select", btn: "CAPTURE " + P.bars, review: true };
    var E = VIEW.E, S = E - P.bars * bl;
    var recent = VIEW.status && now - VIEW.statusT < 5000 && !(VIEW.flash && VIEW.statusT < VIEW.flash.t + 500);
    return { big: plural(P.bars) + "  " + barRange(S, E, bl, false).replace(/^bars? /, ""),
             small: recent ? VIEW.status : "\u2192 " + destName() + (E > VIEW.now + 1e-6 ? "  \u00b7  waits for bar " + barNo(E, bl) : ""),
             btn: "CAPTURE " + P.bars };
}

function updateCapButton(st) {
    if (st.btn !== capText) { capText = st.btn; outlet(0, "captext", "text", st.btn); outlet(0, "captext", "texton", st.btn); }
}

// longest prefix of s (plus "…") that fits in w pixels; remembered, since the same lines repeat every frame
var fitCache = {}, fitCount = 0;
function fitText(g, s, w) {
    var key = w + "|" + s;
    if (fitCache[key] !== undefined) return fitCache[key];
    var out = s;
    if (g.text_measure(s)[0] > w) {
        var lo = 0, hi = s.length;                 // binary search instead of trimming 2 characters at a time
        while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (g.text_measure(s.slice(0, mid) + "\u2026")[0] <= w) lo = mid; else hi = mid - 1; }
        out = s.slice(0, lo) + "\u2026";
    }
    if (++fitCount > 200) { fitCache = {}; fitCount = 0; }
    return (fitCache[key] = out);
}

function paint() {
    lastPaintT = Date.now();
    var r = JSTHIS.box.rect, W = r[2] - r[0], H = r[3] - r[1];
    var g = mgraphics, C = themeColors();
    var st = viewState();
    rgba(C.bg); g.rectangle(0, 0, W, H); g.fill();

    // header readout: big state line + one small line
    g.select_font_face(FONT_B); g.set_font_size(15);
    rgba(st.waiting || st.working || st.flash === "captured" ? C.acc : C.text);
    g.move_to(8, 17); g.show_text(st.big);
    g.select_font_face(FONT); g.set_font_size(9.5);
    var small = fitText(g, String(st.small || ""), W - 16);
    rgba(C.text, 0.72); g.move_to(8, 30); g.show_text(small);
    if (!VIEW.ok) return;
    var kept = JOB && JOB.free && !SONG.playing && (st.working || st.flash) ? { S: JOB.S, E: JOB.E } : null;    // the free take being saved, or just saved
    if (st.free || kept) { paintFree(g, C, st.free || kept, W, H); return; }

    var bl = VIEW.bl, top = HEAD + 4, bot = H - 14, mid = (top + bot) / 2, amp = (bot - top) / 2 - 1;
    var right = VIEW.now + 0.6 * bl, left = right - WINDOW_BARS * bl, ppb = W / (right - left);
    var X = function (beat) { return (beat - left) * ppb; };
    var nowX = X(VIEW.now), E = VIEW.E, S = E - P.bars * bl;
    var SEL = VIEW.sel || (winSel() && winSel().mine ? winSel() : null), hov = SEL || VIEW.drag ? null : hoverTarget(left, ppb);

    // the region a press would take (or the selection, or the waiting capture)
    var W0 = VIEW.work && VIEW.work.S !== undefined ? VIEW.work : null;   // being saved right now
    var regS = W0 ? W0.S : SEL ? SEL.S : hov ? hov.S : VIEW.pending ? VIEW.pending.S : S;
    var regE = W0 ? W0.E : SEL ? SEL.E : VIEW.pending ? VIEW.pending.E : E;
    var regC = SEL && !W0 ? C.alt : C.acc;
    var regA = SEL ? 0.28 : VIEW.pending ? 0.18 + 0.10 * Math.sin(Date.now() / 120) : hov ? 0.24 : 0.16;
    if (!st.inactive) { rgba(regC, regA); g.rectangle(X(regS), top, Math.max(0, X(regE) - X(regS)), bot - top); g.fill(); }
    if (W0 || st.working) {
        // indeterminate progress: a band sweeping through the region being saved, and a bar along the top
        var x0 = W0 ? X(regS) : 0, x1 = W0 ? X(regE) : W, span = Math.max(1, x1 - x0), ph = (Date.now() % 1100) / 1100;
        var bw = Math.max(12, span * 0.22), bx = x0 - bw + ph * (span + bw);
        rgba(C.acc, 0.30); g.rectangle(Math.max(x0, bx), top, Math.max(0, Math.min(x1, bx + bw) - Math.max(x0, bx)), bot - top); g.fill();
        rgba(C.acc, 0.9); g.rectangle(Math.max(0, (ph * (W + 60)) - 60), HEAD, 60, 2); g.fill();
    }
    if (st.flash === "captured" && VIEW.last) {
        var f = 1 - (Date.now() - VIEW.flash.t) / 1600;
        rgba(C.acc, 0.45 * f); g.rectangle(X(VIEW.last.S), top, X(VIEW.last.E) - X(VIEW.last.S), bot - top); g.fill();
    }

    // grid + bar numbers (bottom). Each kind of line is one path with one stroke: far fewer draw calls.
    g.set_line_width(1);
    var barXs = [];
    for (var pass = 0; pass < 2; pass++) {               // 0: beat lines, 1: bar lines
        if (pass === 0 && ppb < 9) continue;
        var any = false;
        for (var b = Math.ceil(left); b <= right; b++) {
            var isBar = Math.abs(b / bl - Math.round(b / bl)) < 1e-6;
            if (isBar !== (pass === 1)) continue;
            var x = Math.round(X(b)) + 0.5;
            g.move_to(x, top); g.line_to(x, bot); any = true;
            if (isBar) barXs.push([x, Math.round(b / bl) + 1]);
        }
        if (any) { rgba(C.text, pass ? 0.22 : 0.08); g.stroke(); }
    }
    g.set_font_size(8.5); rgba(C.text, 0.5);
    for (var bi = 0; bi < barXs.length; bi++) {
        var bn = barXs[bi][1];
        if (ppb * bl > 24 || bn % 2 === 1) { g.move_to(barXs[bi][0] + 2, H - 3); g.show_text(String(bn)); }
    }

    if (IS_MIDI) drawNotes(g, C, X, left, right, top, bot, regS, regE, st);
    // waveform: brighter inside the region
    var colW = Math.max(1, ppb / 16);
    var k0 = Math.floor(left * 16), k1 = IS_MIDI ? k0 - 1 : Math.floor(Math.min(VIEW.now, right) * 16);   // MIDI draws notes instead
    // Peaks are kept per 1/16 beat, but at this zoom several fall on the same pixels: combine them into
    // 2-pixel columns first (at most ~175 rectangles instead of ~1100 overlapping ones), then draw the
    // columns outside / inside the region as one path each.
    var PX = 2, ncol = Math.ceil(W / PX) + 1, colV = new Float32Array(ncol), colIn = new Uint8Array(ncol);
    for (var k = k0; k <= k1; k++) {
        var slot = mod(k, NB);
        if (peakKey[slot] !== k) continue;
        var ci = Math.floor(X(k / 16) / PX);
        if (ci < 0 || ci >= ncol) continue;
        if (peakVal[slot] > colV[ci]) colV[ci] = peakVal[slot];
        if (k / 16 >= regS && k / 16 < regE && !st.inactive) colIn[ci] = 1;
    }
    for (var pass2 = 0; pass2 < 2; pass2++) {
        var anyCol = false;
        for (var c = 0; c < ncol; c++) {
            if (colIn[c] !== pass2) continue;
            var v = Math.min(1, Math.sqrt(colV[c]) * 1.15);
            if (v < 0.01) continue;
            g.rectangle(c * PX, mid - v * amp, PX, Math.max(1, 2 * v * amp)); anyCol = true;
        }
        if (anyCol) { rgba(C.wave, pass2 ? 1 : 0.42); g.fill(); }
    }

    // where each length would start: thin ticks along the top of the lane (current one taller, accent)
    if (!SEL && !st.inactive) for (var q = 0; q < BAR_CHOICES.length; q++) {
        // each length has its own phrase end with End: auto
        var nb = BAR_CHOICES[q], sx = Math.round(X(predictEnd(VIEW.now, bl, VIEW.playing, nb) - nb * bl)) + 0.5;
        if (sx < 0) continue;
        var cur = nb === P.bars;
        rgba(cur ? C.acc : C.text, cur ? 1 : 0.45); g.set_line_width(cur ? 2 : 1);
        g.move_to(sx, top); g.line_to(sx, top + (cur ? 8 : 5)); g.stroke();
    }

    // selection handles
    if (SEL) {
        rgba(C.alt); g.set_line_width(2);
        [X(SEL.S), X(SEL.E)].forEach(function (hx) { g.move_to(hx, top); g.line_to(hx, bot); g.stroke(); g.rectangle(hx - 3, top - 4, 6, 5); g.fill(); });
    }

    // end line: solid = instant, dashed = waits for the bar line
    if (!SEL && !st.inactive) {
        var ex = Math.round(X(VIEW.pending ? VIEW.pending.E : E)) + 0.5;
        rgba(C.acc); g.set_line_width(2);
        if ((VIEW.pending ? VIEW.pending.E : E) <= VIEW.now + 1e-6) { g.move_to(ex, top - 2); g.line_to(ex, bot); g.stroke(); }
        else for (var y = top - 2; y < bot; y += 6) { g.move_to(ex, y); g.line_to(ex, Math.min(bot, y + 3)); g.stroke(); }
    }

    // now line as a playhead (dimmed while stopped)
    rgba(C.text, VIEW.playing ? 0.95 : 0.35); g.set_line_width(VIEW.playing ? 2 : 1);
    g.move_to(nowX, top); g.line_to(nowX, bot); g.stroke();
    g.move_to(nowX - 4, top - 5); g.line_to(nowX + 4, top - 5); g.line_to(nowX, top); g.close_path(); g.fill();

    // badges for settings that change what a capture does (only when not default)
    var badges = [];
    if (P.group === 0) badges.push("Link off"); else if (P.group === 2) badges.push("Link: Sel"); else if (P.group === 3) badges.push("Auto: " + (autoLive() ? "playing" : "quiet"));
    if (P.hear === 1 && !IS_MIDI) badges.push("Monitor: interface");
    if (!P.launch) badges.push("No launch");
    if (!P.pad) badges.push("No padding");
    if (P.latencyMs === 0 && !IS_MIDI) badges.push("Not calibrated");
    if (badges.length) {
        var bt = badges.join("  \u00b7  "); g.set_font_size(8.5);
        var bw = g.text_measure(bt)[0];
        rgba(C.bg, 0.85); g.rectangle(W - bw - 10, H - 13, bw + 8, 12); g.fill();
        rgba(C.text, 0.6); g.move_to(W - bw - 6, H - 3); g.show_text(bt);
    }

    if (st.inactive || !deviceOn) { rgba(C.bg, 0.55); g.rectangle(0, HEAD, W, H - HEAD); g.fill(); }
}

// hovering a bar earlier than the end line previews "capture from this bar"
function hoverTarget(left, ppb) {
    if (VIEW.hoverX < 0 || VIEW.pending) return null;
    var beat = left + VIEW.hoverX / ppb, bl = VIEW.bl;
    var S = Math.floor(beat / bl + 1e-6) * bl;
    var n = Math.round((VIEW.E - S) / bl);
    if (n < 1 || n > 64) return null;
    var raw = n;
    if (P.snap) { n = snapBars(n, P.snap); S = VIEW.E - n * bl; }
    return { S: S, n: n, raw: raw };
}

function viewGeom() {
    var r = JSTHIS.box.rect, W = r[2] - r[0];
    var right = VIEW.now + 0.6 * VIEW.bl, left = right - WINDOW_BARS * VIEW.bl;
    return { left: left, ppb: W / (right - left) };
}

// Mouse: clicking and dragging only SELECT bars. Nothing is created until you press CAPTURE
// (or its mapped pedal/key) or double-click the selection. Click empty space right of "now" to clear.
// Selections are in song bars, so they stay put while the transport is stopped; starting the
// transport clears them so a pedal press during playing never commits a stale selection.
function onidle(x, y) { VIEW.hoverX = x; lastInteractT = Date.now(); }
function onidleout() { VIEW.hoverX = -1; }

function beatAtX(x) { var gm = viewGeom(); return gm.left + x / gm.ppb; }

function selectionFromClick(x) {
    var bl = VIEW.bl, beat = beatAtX(x);
    if (beat >= VIEW.now) return null;                       // clicked the future area: clear
    var S = Math.floor(beat / bl + 1e-6) * bl, E = VIEW.E;
    var n = Math.round((E - S) / bl);
    if (n < 1) { E = S + bl; n = 1; }                        // clicked inside the bar in progress
    var raw = n;
    if (P.snap) { n = snapBars(n, P.snap); S = E - n * bl; }
    return { S: S, E: E, n: n, raw: raw };
}

function selectionFromDrag(x0, x1) {
    var bl = VIEW.bl, b0 = beatAtX(x0), b1 = beatAtX(x1);
    var maxE = Math.ceil(VIEW.now / bl - 1e-6) * bl;          // up to the end of the bar in progress
    b0 = Math.min(b0, maxE - 1e-6); b1 = Math.min(b1, maxE - 1e-6);
    var lo = Math.min(b0, b1), hi = Math.max(b0, b1);
    var S = Math.floor(lo / bl + 1e-6) * bl, E = Math.ceil(hi / bl - 1e-6) * bl;
    if (E <= S) E = S + bl;
    var n = Math.round((E - S) / bl), raw = n;
    if (P.snap) {
        n = snapBars(n, P.snap);
        if (b1 >= b0) E = S + n * bl;                         // dragging right: keep the left edge
        else S = E - n * bl;                                   // dragging left: keep the right edge
    }
    return { S: S, E: E, n: n, raw: raw };
}

function onclick(x, y) {
    lastInteractT = Date.now();
    if (!VIEW.ok) return;
    if (y < HEAD && freeShown(true)) { messnamed(BUS, "freeoff", FREE.off ? 0 : 1); freeoff(FREE.off ? 0 : 1); return; }
    if (freeShown() && !VIEW.sel && !winSel()) return;       // the lane shows time, not bars
    VIEW.drag = { x0: x, moved: false };
    if (winSel()) { dropSel(); messnamed(BUS, "wselect", 0, 0, 0, 0); }   // the latest selection counts
    var b = beatAtX(x);
    if (VIEW.sel && b >= VIEW.sel.S && b < VIEW.sel.E) return;   // clicking inside keeps it (so double-click commits it)
    VIEW.sel = selectionFromClick(x);
}
function ondrag(x, y, but) {
    if (!VIEW.ok || !VIEW.drag) return;
    if (Math.abs(x - VIEW.drag.x0) > 3) VIEW.drag.moved = true;
    if (VIEW.drag.moved) VIEW.sel = selectionFromDrag(VIEW.drag.x0, x);
    if (!but) VIEW.drag = null;                               // mouse released
}
function ondblclick(x, y) {
    if (!VIEW.ok || y < HEAD) return;
    if (freeShown() && !VIEW.sel) { lastPress = 0; pressed(1); return; }
    if (!VIEW.sel) VIEW.sel = selectionFromClick(x);
    if (VIEW.sel) { lastPress = 0; commitSelection(); }
}

function commitSelection() {
    var sel = VIEW.sel;
    if (!sel) return;
    VIEW.sel = null;
    trigger(sel.n, sel.E, true);
}

// ================================================================ one-click latency calibration
// Calibrate: Live records 2 bars of this track's input natively (Live compensates its own recordings
// for interface latency). We line that recording up against what this device heard over the same bars;
// the offset is the Latency value. Plugins before the device are switched off during the measurement so
// both sides hear the same raw input, then everything is put back the way it was.

var CAL = null, calName = uid + "_cal", calBusy = false;
var CAL_BARS = 2;

function calibrate(v) {
    if (v === 0 || v === "0") return;
    releaseButton("Calibrate");
    if (calBusy) { status("Calibration already running"); return; }
    if (!deviceReady || !sr || !RING) { status("Not ready (is Live's audio engine on?)"); return; }
    var src = sourceTrack();
    if (!src.api || src.index < 0 || !isMyKind(src.api) || hasNoInput(src.api)) { status(IS_MIDI ? "Calibrate needs a MIDI track with a live input" : "Calibrate needs an audio track with a live input"); return; }
    var m = /devices (\d+)$/.exec(live("this_device").unquotedpath || "");
    var myIdx = m ? +m[1] : 0;
    var song = live("live_set");
    var st = {
        src: src, song: song, myIdx: myIdx,
        wasPlaying: getNum(song, "is_playing") === 1,
        wasArmed: getNum(src.api, "arm") === 1,
        quant: getNum(song, "clip_trigger_quantization"),
        midiQuant: IS_MIDI ? getNum(song, "midi_recording_quantization") : 0,
        devs: [], slot: null, R0: null, t0: Date.now()
    };
    calBusy = true;
    status(IS_MIDI ? "Calibrating: play some notes in time with the click for a few seconds..." : "Calibrating: make some sound for a few seconds (tap the mic, mute-strum)...");
    try {
        // plugins before this device off, so the device hears the same raw input Live records
        for (var i = 0; i < myIdx; i++) {
            var pp = live(src.path + " devices " + i + " parameters 0");
            var on = getNum(pp, "value");
            st.devs.push({ p: pp, on: on });
            if (on) pp.set("value", 0);
        }
        if (st.quant === 0) song.set("clip_trigger_quantization", 4);   // recordings must start on a bar line
        if (IS_MIDI && st.midiQuant !== 0) song.set("midi_recording_quantization", 0);   // compare against unquantized notes
        if (!st.wasArmed) src.api.set("arm", 1);
        if (!st.wasPlaying) song.call("start_playing");
        var slot = pickSlot(src);
        st.slot = live(slot.path);
        st.slotPath = slot.path;
        later(400, function () { st.slot.call("fire"); calWaitStart(st); });
    } catch (e) { calFinish(st, "Calibration failed: " + e); }
}

function calWaitStart(st) {
    if (Date.now() - st.t0 > 20000) { calFinish(st, "Calibration timed out waiting for Live to record"); return; }
    if (getNum(st.slot, "is_recording") === 1) {
        var info = timing();
        st.bl = info.barLen;
        st.R0 = Math.floor(info.cst / st.bl + 1e-6) * st.bl;   // recording began on this bar line
        log("cal recording detected at cst", info.cst, "R0", st.R0);
        later(100, function () { calWaitEnd(st); });
        return;
    }
    later(80, function () { calWaitStart(st); });
}

function calWaitEnd(st) {
    var info = timing();
    if (info.cst >= st.R0 + CAL_BARS * st.bl + 0.1 && !st.stopSent) {
        st.stopSent = true;
        st.slot.call("fire");            // ends the recording at the next launch point
    }
    if (st.stopSent && getNum(st.slot, "is_recording") === 0 && getNum(st.slot, "has_clip") === 1) {
        var clip = live(st.slotPath + " clip");
        try { clip.call("stop"); } catch (e) { }
        st.recBeats = getNum(clip, "length");
        if (IS_MIDI) { st.recNotes = clipNotes(clip, st.recBeats); calMeasureNotes(st); return; }
        st.path = getStr(clip, "file_path").replace(/^file_path\s*/, "");
        later(400, function () { calLoad(st, 0); });
        return;
    }
    if (Date.now() - st.t0 > 60000) { calFinish(st, "Calibration timed out"); return; }
    later(100, function () { calWaitEnd(st); });
}

function calLoad(st, tries) {
    if (tries === 0) {
        if (!CAL) { outlet(0, "cal", "name", calName); CAL = new Buffer(calName); }
        outlet(0, "cal", "replace", st.path);
    }
    var fc = CAL.framecount();
    if (fc > sr * 0.5 && fc === st.lastFc) { calMeasure(st); return; }
    st.lastFc = fc;
    if (tries > 50) { calFinish(st, "Couldn't read Live's recording"); return; }
    later(150, function () { calLoad(st, tries + 1); });
}

function calMeasure(st) {
    try {
        var info = timing();
        var n = newest(info);
        var bl = st.bl;
        // one full bar inside the recording (its 2nd bar), as this device heard it, with no latency applied
        var B0 = st.R0 + bl;
        var w = walkTargets(info, n, [B0 + bl, B0]);
        if (!w.done) { calFinish(st, "Calibration: not enough history in the buffer"); return; }
        var i0 = w.found[1], len = w.found[0] - w.found[1];
        var seg = hpf(readBack(1, i0 + len, len));
        var rec = hpf(arr(CAL.peek(1, 0, CAL.framecount())));
        var r = xcorrBest(rec, seg);
        var barS = sr * 60 / info.tempo * bl;
        var dev = r.pos - Math.round(r.pos / barS) * barS;            // distance from the nearest bar line
        log("cal R0", st.R0, "B0", B0, "bl", bl, "recBeats", st.recBeats, "recFrames", CAL.framecount(), "segLen", len, "i0", i0, "newestPos", n.pos, "pos", r.pos, "barS", barS, "dev", dev, "q", r.quality, "path", st.path);
        var ms = Math.round(-dev / sr * 1000 * 100) / 100;
        if (!(r.quality > 0.5)) { calFinish(st, "Calibration: not enough sound to measure (match " + r.quality.toFixed(2) + "). Make some noise and try again. Latency unchanged."); return; }
        // sanity: the match must sit on the bar we took it from, and the result must be plausible
        if (Math.round(r.pos / barS) !== Math.round((B0 - st.R0) / bl) || ms < -50 || ms > 500) {
            calFinish(st, "Calibration couldn't line the recording up (" + ms.toFixed(1) + " ms). Try again. Latency unchanged.");
            return;
        }
        P.latencyMs = ms;
        outlet(0, "latparam", ms);
        calFinish(st, "Calibrated: Latency " + ms.toFixed(2) + " ms (match " + r.quality.toFixed(2) + ")" + (SHARE.own.latency ? ", this track only" : ", shared with all Capture Audio"));
    } catch (e) { calFinish(st, "Calibration failed: " + e); }
}

// put everything back: delete the test recording, arm, plugins, quantization, transport
function calFinish(st, msg) {
    try { if (st.slot && getNum(st.slot, "is_recording") === 1) { st.slot.call("stop"); } } catch (e) { }
    try { if (st.slot && getNum(st.slot, "has_clip") === 1) st.slot.call("delete_clip"); } catch (e) { }   // the slot was empty before we recorded into it
    for (var i = 0; i < (st.devs || []).length; i++) { try { if (st.devs[i].on) st.devs[i].p.set("value", 1); } catch (e) { } }
    try { if (st.quant === 0) st.song.set("clip_trigger_quantization", 0); } catch (e) { }
    try { if (IS_MIDI && st.midiQuant !== 0) st.song.set("midi_recording_quantization", st.midiQuant); } catch (e) { }
    try { if (!st.wasArmed) st.src.api.set("arm", 0); } catch (e) { }
    try { if (!st.wasPlaying) st.song.call("stop_playing"); } catch (e) { }
    calBusy = false;
    status(msg);
}

// another linked device calibrated: same interface, same number
function setlatency(origin, ms, kind) {    // from devices built before shared settings
    if (origin === uid || P.group === 0 || SHARE.own.latency) return;
    if ((kind || "audio") !== MODE) return;     // MIDI and audio latencies are different numbers
    P.latencyMs = +ms;
    outlet(0, "latparam", +ms);
}

function hpf(x) {  // first difference: removes hum and DC so the match follows the transients
    var y = new Float64Array(x.length);
    for (var i = 1; i < x.length; i++) y[i] = x[i] - x[i - 1];
    return y;
}

// where does `seg` best match inside `rec`? (FFT cross-correlation)
function xcorrBest(rec, seg) {
    var n = 1;
    while (n < rec.length + seg.length) n <<= 1;
    var ar = new Float64Array(n), ai = new Float64Array(n), br = new Float64Array(n), bi = new Float64Array(n);
    ar.set(rec); br.set(seg);
    fft(ar, ai, false); fft(br, bi, false);
    for (var k = 0; k < n; k++) {             // A * conj(B)
        var re = ar[k] * br[k] + ai[k] * bi[k], im = ai[k] * br[k] - ar[k] * bi[k];
        ar[k] = re; ai[k] = im;
    }
    fft(ar, ai, true);
    var best = -1e300, pos = 0, last = rec.length - seg.length;
    for (var p = 0; p <= last; p++) if (ar[p] > best) { best = ar[p]; pos = p; }
    var es = 0, er = 0;
    for (var q = 0; q < seg.length; q++) { es += seg[q] * seg[q]; er += rec[pos + q] * rec[pos + q]; }
    return { pos: pos, quality: best / (Math.sqrt(es * er) || 1) };
}

function fft(re, im, inverse) {
    var n = re.length, i, j, k, len;
    for (i = 1, j = 0; i < n; i++) {
        var bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) { var t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (len = 2; len <= n; len <<= 1) {
        var ang = 2 * Math.PI / len * (inverse ? 1 : -1), wr = Math.cos(ang), wi = Math.sin(ang);
        for (i = 0; i < n; i += len) {
            var cr = 1, ci = 0;
            for (k = 0; k < len / 2; k++) {
                var ur = re[i + k], ui = im[i + k];
                var vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
                var vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
                re[i + k] = ur + vr; im[i + k] = ui + vi;
                re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
                var ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
            }
        }
    }
    if (inverse) for (i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

// ================================================================ Capture Notes (MIDI mode)
// Every incoming MIDI message is stamped with the beat position of the newest sample in the ring (read
// through snapshot~ at that moment, so it is accurate to one signal vector). Notes are kept as
// { s: start beat, e: end beat or null while held, p: pitch, v: velocity, q: sequence number }. Beat
// positions are raw (as the device heard them); Latency is subtracted when drawing and capturing, so
// recalibrating also corrects notes already played. The sustain pedal is folded into note lengths.
// When the song position jumps (stop and restart elsewhere, a loop brace, relocating), notes from
// before the jump are dropped from captures, because their beat positions belong to an earlier pass.

var NOTES = [];               // in arrival order
var ACTIVE = {};              // "ch:pitch" -> [notes held]
var SUSTAIN = {};             // ch -> true while the pedal is down
var SUSTAINED = {};           // ch -> [notes released while the pedal was down]
var noteSeq = 0, cutSeq = 0, epochRaw = null;
var MAX_NOTES = 20000;
var mbuf = [], mstat = 0;
var lastRaw = null, lastRawT = 0, lastRawPlaying = false;

function cstGuess() {
    if (VIEW.cstT) return VIEW.cst + (VIEW.playing ? (Date.now() - VIEW.cstT) * VIEW.tempo / 60000 : 0);
    return getNum(live("live_set"), "current_song_time");
}
// raw beat position now (newest sample in the ring), or null
function rawNow() {
    if (!RING || !sr) return null;
    var h = readHead();
    if (h === null) return null;
    var v = arr(RING.peek(3, mod(h - 1, frames()), 1))[0];
    return unwrap(v, cstGuess());
}
// a new pass over the song: earlier notes can't be captured any more
function noteEpoch(raw) {
    cutSeq = noteSeq; LANE.reset = true;
    epochRaw = raw === undefined ? rawNow() : raw;
}
// Off screen the position is only looked at once a second, so playback may have started somewhere else a
// moment ago: history starts there, and notes played since belong to the new pass.
function noteJump(raw) {
    var since = SONG.playing && SONG.playT > lastRawT ? (Date.now() - SONG.playT) * VIEW.tempo / 60000 : 0;
    noteEpoch(raw - since);
    if (!since) return;
    for (var i = NOTES.length - 1; i >= 0 && NOTES[i].t >= SONG.playT; i--) {
        var n = NOTES[i], d = unwrap(n.s, raw) - n.s;
        if (n.s + d < raw - since - 0.3 || n.s + d > raw + 0.3) break;
        n.s += d; if (n.e !== null) n.e += d;
        cutSeq = n.q;
    }
}
// called from the display task: watch for jumps in song position
function watchJumps(raw, playing) {
    if (raw === null) return;
    if (epochRaw === null) epochRaw = raw;        // history starts when the clock first runs
    if (lastRaw !== null) {
        // it was playing for some of the time since the last look, if it is or was playing
        var dt = (Date.now() - lastRawT) / 1000, expect = playing || lastRawPlaying ? dt * VIEW.tempo / 60 : 0;
        if (raw < lastRaw - 0.25 || raw > lastRaw + expect + 1) noteJump(raw);
    }
    lastRaw = raw; lastRawT = Date.now(); lastRawPlaying = playing;
}

// raw MIDI byte, and the beat (0-64) the patch read off the clock the moment it arrived. Reading the clock
// here instead would be late whenever Live is busy: notes played while it makes a track would bunch up.
var mbeat, mphase;            // mphase: where the ring was recording at that moment (0-1), a clock that runs while stopped
function mb(b, beat, phase) {
    b = +b; mbeat = beat; mphase = phase;
    if (b >= 0xF8) return;                         // realtime: ignore
    if (b >= 0x80) { mstat = b; mbuf = []; if (b >= 0xF0) mstat = 0; return; }
    if (!mstat) return;
    mbuf.push(b);
    var type = mstat & 0xF0, need = (type === 0xC0 || type === 0xD0) ? 1 : 2;
    if (mbuf.length < need) return;
    var d = mbuf; mbuf = [];                       // running status: keep mstat
    midiEvent(type, mstat & 0x0F, d[0], d[1]);
}

function midiEvent(type, ch, a, b) {
    if (type !== 0x90 && type !== 0x80 && !(type === 0xB0 && a === 64)) return;
    if (SONG.ok && SONG.resync) {                  // playback just started: maybe somewhere else in the song
        resyncSongTime();
        VIEW.cst = SONG.cst; VIEW.cstT = SONG.cstT; VIEW.tempo = SONG.tempo; VIEW.playing = SONG.playing;
        watchJumps(rawNow(), SONG.playing);
    }
    var t = mbeat === undefined ? rawNow() : unwrap(+mbeat, cstGuess());
    if (t === null) return;
    if (type === 0x90 && b > 0) {
        var n = { s: t, e: null, p: a, v: b, q: noteSeq++, t: Date.now(), w: noteTime(), we: null, free: SONG.ok && !SONG.playing };
        NOTES.push(n);
        var k = ch + ":" + a;
        (ACTIVE[k] = ACTIVE[k] || []).push(n);
        if (NOTES.length > MAX_NOTES) NOTES.splice(0, NOTES.length - MAX_NOTES);
        return;
    }
    if (type === 0xB0) {                           // sustain pedal
        if (b >= 64) { SUSTAIN[ch] = true; return; }
        SUSTAIN[ch] = false;
        var held = SUSTAINED[ch] || [];
        for (var i = 0; i < held.length; i++) if (held[i].e === null) { held[i].e = t; held[i].we = noteTime(); }
        SUSTAINED[ch] = [];
        return;
    }
    var key = ch + ":" + a, list = ACTIVE[key];    // note off
    if (!list || !list.length) return;
    var note = list.shift();
    if (SUSTAIN[ch]) (SUSTAINED[ch] = SUSTAINED[ch] || []).push(note);
    else { note.e = t; note.we = noteTime(); }
}

var EARLY = 0.125;   // notes played up to a 1/32 note early still belong to the bar they lead into

// the notes of window [S, E) (musical beats, latency applied), relative to S
// padB: padding in beats on each side. Notes there go into the clip outside its loop
// (negative times before it, past the loop end after it), at their real lengths.
function notesIn(S, E, latB, padB, nowM) {
    var out = [], inWin = 0, lo = S - (padB || 0), hi = E + (padB || 0);
    for (var i = 0; i < NOTES.length; i++) {
        var n = NOTES[i];
        if (n.q < cutSeq || n.free) continue;
        var s = n.s - latB;
        if (s < lo - EARLY || s >= hi - EARLY) continue;
        var win = s >= S - EARLY && s < E - EARLY;
        if (win) inWin++;
        var e = n.e === null ? Math.min(nowM, hi) : n.e - latB;
        if (!padB && e > E) e = E;               // no padding: cut at the end line, as before
        var st = (win && s < S) ? 0 : s - S;     // a hair early onto the first beat
        out.push({ pitch: n.p, start_time: st, duration: Math.max(1 / 64, e - S - st), velocity: n.v, mute: 0 });
    }
    out.inWindow = inWin;
    return out;
}

function doCaptureNotes(j) {
    var info = timing();
    var raw = rawNow();
    if (raw === null) { status("No clock yet: is the audio engine running?"); return; }
    var latB = latencyBeats(info);
    var S = j.E - j.bars * j.barLen;
    if (raw - latB < j.E - 1e-6) { status("That bar line hasn't been reached yet"); return; }
    if (j.mode === 3 && !j.force) {
        var playedN = notesIn(S, j.E, latB, 0, raw - latB).inWindow;
        tellVerdict(j.id, playedN ? 1 : 0);
        if (!playedN) { status("Not playing here (no notes), skipped"); return; }
    }
    if (epochRaw !== null && S + latB < epochRaw - EARLY - 1e-6) {
        var have = Math.floor((j.E - (epochRaw - latB)) / j.barLen);
        status("Only ~" + Math.max(0, have) + " bars of notes so far (the device just loaded, or the song position jumped). Try fewer bars.");
        return;
    }
    var notes = notesIn(S, j.E, latB, P.pad * j.barLen, raw - latB);   // notes from before a jump are already excluded
    if (j.mode === 3 && j.force) tellVerdict(j.id, notes.inWindow ? 1 : 0);
    if (!notes.inWindow) { status(j.force ? "No notes in those bars" : "No notes here, skipped (linked capture)"); return; }
    VIEW.last = { S: S, E: j.E, t: Date.now(), bars: j.bars };
    placeNotes(notes, { job: j.id, bars: j.bars, barLen: j.barLen, S: S, E: j.E });
}

function placeNotes(notes, meta) {
    if (ABORT[meta.job]) { status("Cancelled"); return; }
    var src = sourceTrack();
    if (!src.path) { status("Device must be on a track"); return; }
    if (!meta.planned && announceDest(src, meta, function () { placeNotes(notes, meta); })) return;
    var prevSelId = +live("live_set view selected_track").id;
    var nTracks = live("live_set").getcount("tracks");
    var wasArmed = getNum(src.api, "arm");
    var trk = destTrack(src);
    if (prevSelId && live("live_set").getcount("tracks") !== nTracks) {
        try { live("live_set view").set("selected_track", "id", prevSelId); } catch (e) { log("restore selection", e); }
    }
    // copying the track (exclusive arm / auto-arm) can disarm it: keep your keyboard connected
    var rearm = function () { try { if (wasArmed) { var me = sourceTrack().api; if (!getNum(me, "arm")) me.set("arm", 1); }   /* looked up again: making the track may have taken long */ } catch (e) { log("re-arm", e); } };
    rearm(); later(300, rearm); later(1200, rearm);   // Live applies the copy's arm/selection changes a moment later
    var L = meta.bars * meta.barLen;
    var slot = pickSlot(trk);
    var s = live(slot.path);
    s.call("create_clip", L);
    var clip = live(slot.path + " clip");
    if (!clip.id || +clip.id === 0) { status("Live refused the clip"); return; }
    clip.call("add_new_notes", { notes: notes });
    if (meta.free) clip.set("looping", 0);
    else {
        clip.set("looping", 1);
        clip.set("loop_end", L);
        clip.set("loop_start", 0);
    }
    clip.set("end_marker", L);
    clip.set("start_marker", 0);
    var clipName = amount(meta, true) + " " + clockStr();
    clip.set("name", clipName);
    LAST = { job: meta.job, slotPath: slot.path, clipName: clipName, trackPath: trk.path, trackName: trk.name, created: !!trk.created };
    VIEW.flash = { kind: "captured", t: Date.now(), text: "Captured " + amount(meta),
                   sub: "\u2192 " + trk.name + "  \u00b7  " + notes.inWindow + " note" + (notes.inWindow === 1 ? "" : "s") + "  \u00b7  double-tap or Undo to take it back" };
    tellVerdict(meta.job, 2, trk.name);
    var launched = P.launch && !meta.free ? launchInPhase(clip, meta) : "";
    status("Captured " + amount(meta) + " (" + notes.inWindow + " notes) -> " + trk.name + " slot " + (slot.index + 1) + launched);
}

// notes of a MIDI clip as [{pitch, start_time, ...}]
function clipNotes(clip, len) {
    var r = clip.call("get_notes_extended", 0, 128, 0, len);
    var txt = r && r.length !== undefined && typeof r !== "string" ? r.join(" ") : String(r);
    var i = txt.indexOf("{");
    if (i >= 0) { try { return JSON.parse(txt.slice(i)).notes || []; } catch (e) { log("notes json", e, txt.slice(0, 200)); } }
    return [];
}

// MIDI: Live's recording (clip time 0 = bar line R0) against the device's raw note stamps.
// Latency = the median of (device stamp - Live's position) over matching notes.
function calMeasureNotes(st) {
    try {
        var info = timing(), rec = st.recNotes || [], diffs = [];
        for (var i = 0; i < rec.length; i++) {
            var want = st.R0 + rec[i].start_time, best = null;
            for (var k = NOTES.length - 1; k >= 0; k--) {
                var n = NOTES[k];
                if (n.p !== rec[i].pitch) continue;
                var d = n.s - want;
                if (Math.abs(d) < 0.5 && (best === null || Math.abs(d) < Math.abs(best))) best = d;
            }
            if (best !== null) diffs.push(best);
        }
        log("cal midi: recorded", rec.length, "matched", diffs.length, JSON.stringify(diffs.slice(0, 20)));
        if (diffs.length < 3) { calFinish(st, "Calibration: play at least a few notes while it records (" + diffs.length + " matched). Latency unchanged."); return; }
        diffs.sort(function (a, b) { return a - b; });
        var med = diffs[Math.floor(diffs.length / 2)];
        var ms = Math.round(med * 60000 / info.tempo * 100) / 100;
        var spread = (diffs[Math.floor(diffs.length * 0.75)] - diffs[Math.floor(diffs.length * 0.25)]) * 60000 / info.tempo;
        if (ms < -50 || ms > 300) { calFinish(st, "Calibration result doesn't make sense (" + ms.toFixed(1) + " ms). Latency unchanged."); return; }
        P.latencyMs = ms;
        outlet(0, "latparam", ms);
        calFinish(st, "Calibrated: Latency " + ms.toFixed(2) + " ms (" + diffs.length + " notes, spread " + spread.toFixed(1) + " ms)" + (SHARE.own.latency ? ", this track only" : ", shared with all Capture Notes"));
    } catch (e) { calFinish(st, "Calibration failed: " + e); }
}

// MIDI view: a small piano roll of the notes heard (latency applied), pitch range fitted to what's visible
function drawNotes(g, C, X, left, right, top, bot, regS, regE, st) {
    var latB = latencyBeats({ tempo: VIEW.tempo }, true), vis = [], lo = 128, hi = -1;
    for (var i = NOTES.length - 1; i >= 0; i--) {
        var n = NOTES[i];
        if (n.q < cutSeq) break;
        if (n.free) continue;
        var s = n.s - latB, e = n.e === null ? VIEW.now : n.e - latB;
        if (e < left) { if (s < left - 64) break; continue; }
        if (s > right) continue;
        vis.push([s, e, n.p, n.v]);
        if (n.p < lo) lo = n.p;
        if (n.p > hi) hi = n.p;
    }
    if (!vis.length) {
        g.set_font_size(9); rgba(C.text, 0.35);
        g.move_to(8, (top + bot) / 2 + 3); g.show_text("Play some notes: they'll show up here on the grid");
        return;
    }
    lo -= 2; hi += 2;
    if (hi - lo < 12) { var c = (hi + lo) / 2; lo = c - 6; hi = c + 6; }
    var rowH = (bot - top - 4) / (hi - lo + 1), hgt = Math.max(1.5, Math.min(6, rowH - 0.5));
    for (var k = 0; k < vis.length; k++) {
        var v = vis[k], y = bot - 2 - (v[2] - lo + 1) * rowH + (rowH - hgt) / 2;
        var inside = v[0] >= regS - EARLY && v[0] < regE - EARLY && !st.inactive;
        rgba(inside ? C.acc : C.wave, inside ? 0.55 + 0.45 * v[3] / 127 : 0.35 + 0.25 * v[3] / 127);
        g.rectangle(X(v[0]), y, Math.max(1.5, X(v[1]) - X(v[0])), hgt); g.fill();
    }
}


// ================================================================ shared settings
// The Setup page's settings are shared by every Capture device in the set unless a track overrides one
// ("Own" switch next to it). Latency and Monitor via are shared only between devices of the same kind
// (audio / MIDI). Each device keeps its own copy of every value (saved with the set as usual) and
// devices tell each other about changes over the bus:
//   shared <origin> <kind> <key> <value>         a shared setting changed on one device
//   hello <origin> <kind> <req>                  "tell me your settings" -> each device answers with
//   state <target> <req> <from> <kind> <est> <values> <own flags>   (one each per SHARE_KEYS)
// est = "established": the device was already set up when the set loaded, or has been running > 3 s.
// Startup (shareStartup, 0.7 s after load):
//  - established peers exist: take their shared values for every setting this device doesn't own
//    (a device added to the set, or brought in from another set, joins the set's settings);
//  - none (the set is loading): a device that was already set up does nothing; a device from before
//    shared settings (first load after the update) compares with the others loading with it: the value
//    most devices have becomes shared, and a device that differs keeps its value as "Own".
// "bars", the capture length, is shared too, always: it has no Own switch. Keep it last: devices from before
// it send and expect only the first six.
var SHARE_KEYS = ["latency", "monitor", "link", "launch", "snap", "pad", "bars"];
var SHARE_VARNAME = { latency: "Latency", monitor: "Monitor", link: "Link mode", launch: "Launch", snap: "Snap", pad: "Padding", bars: "Bars" };
var SHARE_DEFAULT = { latency: IS_MIDI ? 0 : 56.75, monitor: 0, link: 1, launch: 1, snap: 1, pad: 2, bars: 2 };
var SHARE = { started: false, ready: false, readyT: 0, cfg: 0, cfgAtLoad: null, collect: null,
              own: { latency: 0, monitor: 0, link: 0, launch: 0, snap: 0, pad: 0, bars: 0 } };

function shareApplies(key) { return !(IS_MIDI && key === "monitor"); }
function shareByKind(key) { return key === "latency" || key === "monitor"; }
function shareCur(key) {
    switch (key) {
        case "latency": return P.latencyMs;
        case "monitor": return P.hear;
        case "link": return P.group;
        case "launch": return P.launch;
        case "snap": return P.snap;
        case "pad": return Math.max(0, PAD_BARS.indexOf(P.pad));
        case "bars": return Math.max(0, BAR_CHOICES.indexOf(P.bars));
    }
    return 0;
}
function shareEq(key, a, b) { return key === "latency" ? Math.abs(+a - +b) < 0.005 : Math.round(+a) === Math.round(+b); }

// a param's value changed here (by you, or by calibration)
function shareChanged(key, v) {
    if (!SHARE.ready || SHARE.own[key] || !shareApplies(key)) return;
    messnamed(BUS, "shared", uid, MODE, key, v);
}
// another device changed a shared setting
function shared(origin, kind, key, v) {
    if (origin === uid || !SHARE.ready || SHARE.own[key] === undefined || SHARE.own[key] || !shareApplies(key)) return;
    if (shareByKind(key) && kind !== MODE) return;
    shareApply(key, v);
}
// set our own value (and its control) without echoing it back to the others
function shareApply(key, v) {
    if (shareEq(key, v, shareCur(key))) return;
    switch (key) {
        case "latency": P.latencyMs = +v; break;
        case "monitor": P.hear = clampInt(v, 0, 1); outlet(0, "gain", P.hear === 0 ? 1 : 0); break;
        case "link": P.group = clampInt(v, 0, 3); break;
        case "launch": P.launch = +v ? 1 : 0; break;
        case "snap": P.snap = clampInt(v, 0, 3); break;
        case "pad": P.pad = PAD_BARS[clampInt(v, 0, PAD_BARS.length - 1)]; break;
        case "bars": P.bars = BAR_CHOICES[clampInt(v, 0, BAR_CHOICES.length - 1)]; VIEW.sel = null; syncLengths(); lengthChanged(); break;
    }
    outlet(0, "tp", "script", "send", SHARE_VARNAME[key], +v);   // the control's own output then matches P: no echo
}

// "Own" switches: 1 = this track keeps its own value, 0 = follow the shared value
function own(key, v) {
    if (SHARE.own[key] === undefined) return;
    v = +v ? 1 : 0;
    if (SHARE.own[key] === v) return;
    SHARE.own[key] = v;
    if (!SHARE.ready || v) return;
    // back to shared: pick up what the others have
    collectStates(function (states) {
        var val = shareMajority(states, key, true);
        if (val !== null) shareApply(key, val);
    });
}
function setOwn(key, v) { SHARE.own[key] = v ? 1 : 0; outlet(0, "tp", "script", "send", "Own " + (key === "pad" ? "Pad" : key.charAt(0).toUpperCase() + key.slice(1)), v ? 1 : 0); }
function sharecfg(v) { SHARE.cfg = +v ? 1 : 0; if (SHARE.cfgAtLoad === null && !SHARE.started) SHARE.cfgAtLoad = SHARE.cfg; }

function collectStates(cb) {
    var req = uid + "_" + (Date.now() % 1000000);
    SHARE.collect = { id: req, states: [] };
    messnamed(BUS, "hello", uid, MODE, req);
    later(600, function () { var c = SHARE.collect; SHARE.collect = null; cb(c && c.id === req ? c.states : []); });
}
function hello(origin, kind, req) {
    if (origin === uid) return;
    later(5 + Math.floor(Math.random() * 30), function () {
        var est = SHARE.ready && Date.now() - SHARE.readyT > 3000 ? 2 : SHARE.cfgAtLoad === 1 ? 1 : 0;   // 2: up and running
        var a = ["state", origin, req, uid, MODE, est];
        for (var i = 0; i < SHARE_KEYS.length; i++) a.push(shareCur(SHARE_KEYS[i]));
        for (var k = 0; k < SHARE_KEYS.length; k++) a.push(SHARE.own[SHARE_KEYS[k]] ? 1 : 0);
        messnamed.apply(null, [BUS].concat(a));
    });
}
function state(target, req, from, kind, est) {
    if (target !== uid || !SHARE.collect || SHARE.collect.id !== req) return;
    var a = Array.prototype.slice.call(arguments), vals = {}, owns = {};
    var n = Math.min(SHARE_KEYS.length, Math.floor((a.length - 5) / 2)), m = Math.floor((a.length - 5) / 2);
    for (var i = 0; i < n; i++) { vals[SHARE_KEYS[i]] = +a[5 + i]; owns[SHARE_KEYS[i]] = +a[5 + m + i]; }
    SHARE.collect.states.push({ from: from, kind: kind, est: +est, vals: vals, own: owns });
}

// the value most devices share for a key (only devices it applies to, not ones that own it).
// estOnly: only established devices. Ties: the default value if it's among them, else the smallest.
function shareMajority(states, key, estOnly) {
    var counts = [];
    for (var i = 0; i < states.length; i++) {
        var st = states[i];
        if (estOnly && !st.est) continue;
        if (st.own[key]) continue;
        if (shareByKind(key) && st.kind !== MODE) continue;
        if (key === "monitor" && st.kind === "midi") continue;
        var v = st.vals[key], hit = null;
        if (v === undefined) continue;       // a device from before this setting was shared
        for (var c = 0; c < counts.length; c++) if (shareEq(key, counts[c].v, v)) hit = counts[c];
        if (hit) hit.n++; else counts.push({ v: v, n: 1 });
    }
    if (!counts.length) return null;
    var best = null;
    for (var c2 = 0; c2 < counts.length; c2++) {
        var x = counts[c2];
        if (!best || x.n > best.n) { best = x; continue; }
        if (x.n === best.n) {
            var xd = shareEq(key, x.v, SHARE_DEFAULT[key]), bd = shareEq(key, best.v, SHARE_DEFAULT[key]);
            if (xd && !bd) best = x; else if (xd === bd && x.v < best.v) best = x;
        }
    }
    return best.v;
}

// The length has no Own, so the devices must all land on one value. Joining devices that are up and running:
// take theirs. A set loading (its devices may have been saved with different lengths): the one most have,
// and once more when everything has loaded, since a device may not have heard from all the others the first
// time. Returns true when there was a running set to join.
function agreeLength(states, final) {
    var running = states.filter(function (x) { return x.est === 2; }), join = running.length > 0 && !final;
    var self = { from: uid, kind: MODE, est: 1, vals: { bars: shareCur("bars") }, own: {} };
    var v = shareMajority(join ? running : states.concat([self]), "bars", false);
    if (v !== null) shareApply("bars", v);
    return join;
}

function shareStartup() {
    if (SHARE.cfgAtLoad === null) SHARE.cfgAtLoad = SHARE.cfg;
    collectStates(function (states) {
        var est = states.filter(function (x) { return x.est; });
        for (var i = 0; i < SHARE_KEYS.length; i++) {
            var key = SHARE_KEYS[i];
            if (!shareApplies(key) || key === "bars") continue;      // bars: agreeLength
            if (est.length) {
                if (SHARE.own[key]) continue;
                var v = shareMajority(states, key, true);
                if (v !== null) shareApply(key, v);
            } else if (!SHARE.cfgAtLoad) {
                var self = { from: uid, kind: MODE, est: 0, vals: {}, own: {} };
                for (var k = 0; k < SHARE_KEYS.length; k++) { self.vals[SHARE_KEYS[k]] = shareCur(SHARE_KEYS[k]); self.own[SHARE_KEYS[k]] = 0; }
                var m = shareMajority(states.concat([self]), key, false);
                if (m !== null && !shareEq(key, m, shareCur(key))) setOwn(key, 1);
            }
        }
        if (!agreeLength(states)) later(5000, function () { collectStates(function (all) { agreeLength(all, true); }); });
        SHARE.cfg = 1;
        outlet(0, "tp", "script", "send", "Shared setup", 1);
        SHARE.ready = true; SHARE.readyT = Date.now();
        var owned = SHARE_KEYS.filter(function (k) { return SHARE.own[k] && shareApplies(k); });
        log("shared settings ready; peers", states.length, "established", est.length, "own", owned.join(","));
    });
}


// ================================================================ Link: Auto (who was playing?)
// In Auto a press reaches every linked device and each decides for itself whether its track had
// something worth keeping. Capture Notes: any note in the window. Capture Audio: judgeLevels() on the
// window's loudness curve, against this track's own noise floor.
//
// The floor is learned: the patch sends the input's RMS every 100 ms (`lev`), and the quietest moments
// of the last 5 minutes are what "not playing" sounds like here. That matters because floors differ
// hugely: a humming bass input idles at -38 dB, louder than a guitar strummed into a nearby vocal mic.
var LEV_N = 3000, LEV = new Float32Array(LEV_N), levI = 0, levCount = 0;
function toDb(x) { return x > 1e-7 ? 20 * Math.log(x) / Math.LN10 : -140; }
function lev(x) {
    var i = levI;
    LEV[i] = toDb(+x); levI = (levI + 1) % LEV_N; levTotal++; if (levCount < LEV_N) levCount++;
    try { levStamp(i); } catch (e) { LEVP[i] = NaN; }
    levTime(i);
}
// Where in the song each level was heard (beats, before latency), for the window's lanes. NaN = stopped.
// Never calls into Live except for one position read every 5 s.
var LEVP = new Float64Array(LEV_N).fill(NaN), levTotal = 0;
var LANE = { reset: true, sent: 0, last: null, lastT: 0, run: false, gap: null };
function levStamp(i) {
    LEVP[i] = NaN;
    if (!RING || !sr || !SONG.ok) return;      // (observers are started from viewFrame, not here)
    if (!SONG.playing) { LANE.run = false; return; }
    if (SONG.resync || Date.now() - SONG.cstT > 5000) resyncSongTime();
    var h = readHead();
    if (h === null) return;
    var raw = unwrap(arr(RING.peek(3, mod(h - 1, frames()), 1))[0], songTimeRef()), t = Date.now(), step = SONG.tempo / 600;
    if (LANE.last !== null) {
        var d = raw - LANE.last - (LANE.run ? (t - LANE.lastT) * SONG.tempo / 60000 : 0);
        if (Math.abs(d) > 0.6) levJump(d);
        else if (LANE.run) {
            // Live froze (it was making a track): the levels it held back now arrive all at once. Spread them out.
            var moved = raw - LANE.last;
            if (moved > 1.8 * step) LANE.gap = { n: levTotal - 1, p: LANE.last };
            else if (LANE.gap && moved < 0.3 * step) {
                var c = levTotal - LANE.gap.n;
                for (var k = 1; k <= c; k++) LEVP[mod(i - c + k, LEV_N)] = LANE.gap.p + (raw - LANE.gap.p) * k / c - step;
                LANE.reset = true; LANE.lastT = t; LANE.last = raw;
                return;
            } else LANE.gap = null;
        }
    }
    LEVP[i] = raw - step;                    // the 100 ms that just ended
    LANE.last = raw; LANE.lastT = t; LANE.run = true;
}
// The song position jumped. A capture reads straight back through the recording, so after a jump of whole
// bars (a loop brace) what came before still lines up: move it along. After any other jump it doesn't.
function levJump(d) {
    var bl = SONG.num * 4 / SONG.den, k = Math.round(d / bl) * bl;
    if (Math.abs(d - k) < 0.3) for (var i = 0; i < LEV_N; i++) LEVP[i] += k;
    else LEVP.fill(NaN);
    LANE.reset = true; LANE.gap = null;
}
function percentile(a, p) {
    var b = Array.prototype.slice.call(a).sort(function (x, y) { return x - y; });
    return b.length ? b[Math.max(0, Math.min(b.length - 1, Math.floor(p * b.length)))] : -140;
}
var FLOOR_GUESS = -30;    // until there's a minute of history, don't take loud playing for the floor
function learnedFloor() {
    if (levCount < 30) return null;
    var f = percentile(LEV.subarray(0, levCount), 0.02);
    return levCount < 600 ? Math.min(f, FLOOR_GUESS) : f;
}

var AUTO_MARGIN = 8;      // dB above the floor that counts as playing
var AUTO_MIN = -42;       // dB RMS: quieter than this is bleed, handling or room, whatever the floor
var AUTO_SEC = 0.5;       // that much of it in the window (real captures: playing >= 4 s, bleed <= 0.3 s)
// levels: dB RMS per dt seconds across the window; floor: learned floor or null.
// Returns { on, why, floor, thr, sec }.
function judgeLevels(levels, dt, floor) {
    var own = percentile(levels, 0.05), hi = percentile(levels, 0.95);
    var top = -140; for (var t = 0; t < levels.length; t++) if (levels[t] > top) top = levels[t];
    var fl = floor === null || floor === undefined ? Math.min(own, FLOOR_GUESS) : Math.min(floor, own);
    var thr = Math.max(fl + AUTO_MARGIN, AUTO_MIN);
    // the end of a note from before the window, ringing out into it, isn't playing in it
    var i0 = 0, low = levels[0];
    if (levels[0] > thr) {
        while (i0 < levels.length && levels[i0] > thr && levels[i0] < low + 4) { if (levels[i0] < low) low = levels[i0]; i0++; }
        if (i0 >= levels.length || levels[i0] > thr || i0 > levels.length / 2) i0 = 0;   // it was held or played on: counts
    }
    var sec = 0, loud = 0;
    for (var i = i0; i < levels.length; i++) { if (levels[i] > thr) sec += dt; if (levels[i] > thr + 12) loud += dt; }
    var r = { on: false, why: "", floor: fl, thr: thr, sec: sec };
    if (top - own < 2.5 && top < -20) r.why = "steady hum or noise";        // no playing is this even
    else if (sec >= AUTO_SEC - 1e-6 || loud >= 0.1 - 1e-6) { r.on = true; r.why = "playing"; }
    else r.why = hi > fl + AUTO_MARGIN ? "too quiet" : "only its noise floor";
    return r;
}

// RMS (dB) per 100 ms of the ring between two sample indices (louder channel)
function windowLevels(from, to) {
    var w = Math.round(sr / 10), out = [];
    for (var a = from; a + w <= to; a += w) {
        var m = 0;
        for (var ch = 1; ch <= 2; ch++) {
            var d = readBack(ch, a + w, w), e = 0;
            for (var i = 0; i < d.length; i++) e += d[i] * d[i];
            if (e > m) m = e;
        }
        out.push(toDb(Math.sqrt(m / w)));
    }
    return out;
}

// Would this track be captured right now? For the badge; from the 100 ms levels, so it costs nothing.
var autoLiveC = { t: 0, on: false };
function autoLive() {
    if (Date.now() - autoLiveC.t < 500) return autoLiveC.on;
    autoLiveC.t = Date.now();
    if (SONG.ok && !SONG.playing && FREE.span && !FREE.off) return (autoLiveC.on = true);
    var bl = SONG.ok ? SONG.num * 4 / SONG.den : VIEW.bl, tempo = SONG.ok ? SONG.tempo : VIEW.tempo, beats = P.bars * bl;
    if (IS_MIDI) {
        autoLiveC.on = false;
        for (var i = NOTES.length - 1; i >= 0 && !autoLiveC.on; i--) {
            if (NOTES[i].q < cutSeq || NOTES[i].s < VIEW.now - beats) break;
            if (NOTES[i].free) continue;
            autoLiveC.on = true;
        }
        return autoLiveC.on;
    }
    var n = Math.min(levCount, Math.round(beats * 600 / tempo)), a = [];
    for (var k = 1; k <= levCount && a.length < n; k++) {       // stopped: only what was heard while it played, like the bars
        var li = mod(levI - k, LEV_N);
        if (!SONG.ok || SONG.playing || !isNaN(LEVP[li])) a.push(LEV[li]);
    }
    a.reverse();
    autoLiveC.on = a.length > 5 && judgeLevels(a, 0.1, learnedFloor()).on;
    return autoLiveC.on;
}

// ---- what happened, across devices. Every device hears every verdict, so whichever one you're looking
// at (or pressed) can say which tracks were captured, even if it had nothing itself.
//   verdict <job> <device> <0 skipped | 1 capturing | 2 clip placed> <layer or track name>
var JOB = null;      // the last press: { id, mode, bars, t, got: {device: {v, name, n}}, undone }
function noteJob(id, mode, nb) {
    if (JOB && JOB.id === id) return;
    JOB = { id: id, mode: mode, bars: nb, t: Date.now(), got: {}, order: 0, undone: false };
}
function tellVerdict(id, v, name) {
    if (!JOB || JOB.id !== id || JOB.mode !== 3) return;
    var nm = name || sourceTrack().name;
    // later: a press reaches the devices one after another, and each judges at once when the bars are
    // already in; the others have to know about the press before they hear the answers
    later(30, function () { messnamed(BUS, "verdict", id, uid, v, nm); });
}
function autoNames(minV) {
    if (!JOB) return "";
    var a = [];
    for (var k in JOB.got) if (JOB.got[k].v >= minV) a.push(JOB.got[k]);
    return a.sort(function (x, y) { return x.n - y.n; }).map(function (x) { return x.name; }).join(", ");
}
function verdict(id, from, v, name) {
    if (!JOB || JOB.id !== id || JOB.undone || (P.group === 0 && !JOB.hand)) return;
    v = +v;
    var g = JOB.got[from] || (JOB.got[from] = { n: JOB.order++ });
    g.v = v; g.name = String(name);
    if (v === 2) {
        VIEW.flash = { kind: "captured", t: Date.now(), text: "Captured " + amount(JOB),
                       sub: "\u2192 " + autoNames(2) + "  \u00b7  double-tap or Undo to take it back" };
    } else if (v === 0 && !JOB.check) {
        // nobody at all? (everyone judges the same bars, so the answers arrive together)
        JOB.check = true;
        later(1500, function () {
            if (!JOB || JOB.id !== id || JOB.undone || autoNames(1)) return;
            VIEW.flash = { kind: "failed", t: Date.now(), text: JOB.free ? "Nothing to keep" : JOB.hand ? "Nothing in those bars" : "Nobody was playing", btn: "NOTHING",
                           sub: JOB.hand ? "Try other bars or tracks" : "Drag over bars, then CAPTURE, to keep them anyway" };
        });
    }
}


// ================================================================ the floating window (drawn by window.js)
// One window for the whole set, in whichever device opened it last. While it's open its device sends
// `watch` every 2 s, and every device that hears it reports a `row` about itself 5 times a second (2 when
// stopped). Nobody reports when no window is open, so it costs nothing then.
var WIN = { open: false }, WATCH = { until: 0, on: false, name: "", idx: 0, nameT: 0, soon: false };
var MINE = null;                         // this track's last result: { k: 3 captured | 4 undone | 5 failed, t, layer }

function windowbtn(v) {
    if (v === 0 || v === "0") return;
    releaseButton("Window");
    // One window for the set: any device's button closes the open one, or opens it again where it was
    // last (Max keeps a window's place per device, so the device that had it opens it, if it's still there).
    if (WIN.open) { closeWindow(); return; }
    if (WHO.open && Date.now() - WHO.t < 5000) { messnamed(BUS, "wcmd", WHO.open, "close"); return; }
    WHO.open = null;
    if (!WHO.last || WHO.last === uid) { openWindow(); return; }
    messnamed(BUS, "wcmd", WHO.last, "open");
    later(100, function () { if (!WHO.open) openWindow(); });   // nobody answered
}
var WHO = { open: null, last: null, t: 0 };   // which device shows the window, and when it was last heard from
function heardWindow(origin) { WHO.open = WHO.last = origin; WHO.t = Date.now(); }
function openWindow() {
    WIN.open = true; WIN.flash = VIEW.flash;
    messnamed(BUS, "winopen", uid);
    outlet(0, "wtp", "state", 1, uid);
    if (!WIN.set) {
        WIN.set = true;
        outlet(0, "wtp", "tp", "window", "flags", "float"); outlet(0, "wtp", "tp", "window", "flags", "grow"); outlet(0, "wtp", "tp", "window", "flags", "nozoom");
        outlet(0, "wtp", "tp", "window", "exec");
    }
    outlet(0, "wpc", "open");
    outlet(0, "wtp", "tp", "title", "Capture");
    winBeat();
}
function closeWindow() { outlet(0, "wpc", "close"); winclosed(); }
function winclosed() {                   // also when it's closed with its own close button
    if (!WIN.open) return;
    WIN.open = false; WATCH.until = 0;
    messnamed(BUS, "wingone", uid);
    outlet(0, "wtp", "state", 0, uid);
}
function winopen(origin) {
    LANE.reset = true; FREE.sent = 0;
    if (origin !== uid && WIN.open) closeWindow();
    heardWindow(origin);
    if (MOVE.mine && WINSEL) later(60, function () { if (MOVE.mine && WINSEL) messnamed(BUS, "wshift", uid, WINSEL.S, WINSEL.E, WINSEL.n); });
}
function wingone(origin) { if (WHO.open === origin) { WHO.open = null; if (WINSEL && !WINSEL.shift) dropSel(); } }
function winBeat() {
    if (!WIN.open) return;
    messnamed(BUS, "watch", uid);
    later(2000, winBeat);
}
function watch(origin) {                 // the window's heartbeat: also how a device added later hears of it
    heardWindow(origin);
    WATCH.until = Date.now() + 5000;
    if (!WATCH.on) { WATCH.on = true; WATCH.nameT = 0; rowTick(); }
}
function rowTick() {
    if (Date.now() > WATCH.until) { WATCH.on = false; return; }
    try { sendRow(); } catch (e) { log("row", e); }
    later(SONG.playing || VIEW.pending || VIEW.work ? 200 : 500, rowTick);
}
function winSoon() {                     // something changed: tell the window now, before Live can freeze
    if (!WATCH.on || WATCH.soon) return;
    WATCH.soon = true;
    later(1, function () { WATCH.soon = false; try { sendRow(); } catch (e) { } });
}
function winNote(s) {
    var m = / -> (.+) slot \d+/.exec(s);
    if (/^Captured/.test(s) && m) MINE = { k: 3, t: Date.now(), layer: m[1] };
    else if (/^Undone: removed/.test(s)) MINE = { k: 4, t: Date.now(), layer: "-" };
    else if (/^Waiting/.test(s)) MINE = null;
    winSoon();
}
function sendRow() {
    if (!songObservers()) return;
    var now = Date.now();
    if (now - WATCH.nameT > 5000) { var t = sourceTrack(); WATCH.name = t.name; WATCH.idx = t.index; WATCH.nameT = now; }
    updateSelMine();
    var level = -140;
    if (IS_MIDI) { for (var k in ACTIVE) if (ACTIVE[k].length) level = -10; }
    else if (levCount) level = LEV[mod(levI - 1, LEV_N)];
    var pj = VIEW.pendingJob, phase = VIEW.work ? 2 : pj ? 1 : MINE && now - MINE.t < 4000 ? MINE.k : 0;
    messnamed(BUS, "row", uid, WATCH.name || "-", MODE, WATCH.idx, autoLive() ? 1 : 0, Math.round(level * 10) / 10, phase,
              pj ? pj.E : 0, pj ? pj.bars : JOB ? JOB.bars : P.bars, P.group === 2 && VIEW.selMine === false ? 1 : 0, MINE ? MINE.layer : "-");
    sendLane();
    sendFree();
    if (!WIN.open) return;
    if (SONG.resync || now - SONG.cstT > 1000) resyncSongTime();
    var info = { tempo: SONG.tempo, cst: songTimeRef(), playing: SONG.playing }, n = newest(info), bl = SONG.num * 4 / SONG.den;
    if (n) {
        var p = n.pos - latencyBeats(info, true), E = predictEnd(p, bl, SONG.playing, P.bars), fr = freeShown(true);
        if (fr && fr.mine) fr.who = (WATCH.name || "-") + (fr.who ? ", " + fr.who : "");
        messnamed(BUS, "wpos", uid, p, SONG.tempo, SONG.playing ? 1 : 0, bl, P.bars, E - P.bars * bl, E, P.group, P.snap,
                  fr ? toBus(fr.S) : 0, fr ? toBus(fr.E) : 0, FREE.off ? 1 : 0, toBus(now), fr && fr.who || "-");
    }
    if (VIEW.flash && VIEW.flash !== WIN.flash) { WIN.flash = VIEW.flash; messnamed(BUS, "wsay", uid, VIEW.flash.kind, VIEW.flash.text, VIEW.flash.sub || "-"); }
}
// from the window
function wcmd(target, cmd, v) {
    if (target !== uid) return;
    if (cmd === "open") { if (!WIN.open) openWindow(); return; }
    if (cmd === "close") { closeWindow(); return; }
    if (cmd === "cap") pressed(1);
    else if (cmd === "capsel") { if (winSel()) commitWinSel(); }
    else if (cmd === "undo") takeBack();
    else if (cmd === "len") setLength(+v);
    winSoon();
}
function wsel(target) {                  // a click on this track's row selects the track
    if (target !== uid) return;
    var t = sourceTrack();
    if (t.api) live("live_set view").set("selected_track", "id", t.api.id);
}
// What this track played, for its lane in the window: only what's new since last time, or everything in
// view after `reset`. Numbers only: every new word sent through Max stays in memory for good.
//   lane  <device> <reset> <beats per level> <beat dB> ...             audio
//   notes <device> <reset> <id pitch start length velocity> ...        MIDI (length -1: still held)
var LANE_BARS = 18;
function sendLane() {
    var span = LANE_BARS * SONG.num * 4 / SONG.den, latB = latencyBeats({ tempo: SONG.tempo }, true), first = LANE.reset, a = [], i;
    var rnd = function (x) { return Math.round(x * 1000) / 1000; };
    LANE.reset = false;
    var send = function (sel, head, size) {
        for (var k = 0; k < a.length || first; k += size) {
            messnamed.apply(null, [BUS, sel, uid, first ? 1 : 0].concat(head, a.slice(k, k + size)));
            first = false;
        }
    };
    if (IS_MIDI) {
        var raw = rawNow();
        if (raw === null) { LANE.reset = first; return; }
        for (i = NOTES.length - 1; i >= 0; i--) {
            var n = NOTES[i];
            if (n.q < cutSeq || n.s < raw - span - 64) break;
            if (n.free) continue;
            if ((n.e === null ? raw : n.e) < raw - span) continue;
            var st = n.e === null ? 1 : 2;
            if (!first && n.w === st) continue;
            n.w = st;
            a.push(n.q, n.p, rnd(n.s - latB), n.e === null ? -1 : rnd(Math.max(0, n.e - n.s)), n.v);
        }
        send("notes", [], 200);
        return;
    }
    var from = first ? levTotal - levCount : Math.max(LANE.sent, levTotal - levCount), lo = LANE.last === null ? 0 : LANE.last - span;
    for (i = from; i < levTotal; i++) {
        var p = LEVP[i % LEV_N];
        if (p >= lo) a.push(rnd(p - latB), Math.round(LEV[i % LEV_N]));   // NaN (stopped) fails the test
    }
    LANE.sent = levTotal;
    send("lane", [rnd(SONG.tempo / 600)], 200);
}

// Bars and tracks picked by hand in the window. Every device knows about it, so any CAPTURE button, pad or
// pedal takes it. soft: picked on the ruler (all tracks), so tracks that weren't playing are left out.
var WINSEL = null;       // { S, E, n, soft, devs, mine }
function wselect(S, E, n, soft) {
    if (!+n) { dropSel(); return; }
    var devs = Array.prototype.slice.call(arguments, 4).map(String);
    WINSEL = { S: +S, E: +E, n: +n, soft: +soft, devs: devs, mine: devs.indexOf(uid) >= 0 };
    VIEW.sel = null;
}
function winSel() { return WINSEL && (WINSEL.shift || (WHO.open && Date.now() - WHO.t < 6000)) ? WINSEL : null; }
function dropSel() { WINSEL = null; moveHome(); }

// ---- Move: slide the bars a press would take, earlier or later (a knob, an endless encoder, Push).
// The control says how many bars before now: 0 = now, -3 = three bars earlier. Live turns both kinds of
// encoder into plain values, so one control does for both, given two things:
//   - the picked bars stay put while the song moves on, so their distance grows; the control is kept equal to
//     that distance (moveTick), and the next click of an endless encoder starts from what you see;
//   - when they're captured or dropped it goes back to 0. (A fixed knob then simply says again where it
//     points as soon as it's turned: its position always means "this many bars before now".)
// The shifted bars belong to the whole set, and a press treats them like any other: Link decides who captures.
var MOVE_MAX = 16, MOVE = { v: 0, mine: false, t: 0 };
function setMove(v) { if (MOVE.v === v) return; MOVE.v = v; try { outlet(0, "tp", "script", "send", "Move", v); } catch (e) { } }
function moveHome() {
    MOVE.mine = false;
    if (MOVE.v !== 0) later(5, function () { if (!MOVE.mine) setMove(0); });
}
// where a press now would end. An encoder can send 100 messages a second, so ask Live for the song position
// once a second at most. (Not rawNow(): off screen, its idea of the position can be from before a restart.)
function moveBase() {
    if (!SONG.ok) return null;
    if (SONG.resync || Date.now() - SONG.cstT > 1000) resyncSongTime();
    var h = RING && sr ? readHead() : null, bl = SONG.num * 4 / SONG.den;
    if (h === null) return null;
    var raw = unwrap(arr(RING.peek(3, mod(h - 1, frames()), 1))[0], songTimeRef());
    return { E: predictEnd(raw - (MOVE.latB || 0), bl, SONG.playing, P.bars), bl: bl };
}
function moveparam(v) {
    v = +v;
    if (Math.abs(v - MOVE.v) < 1e-4) return;                            // our own setMove coming back
    if (!deviceReady || Date.now() - SONG.readyT < 2000) { MOVE.v = v; moveHome(); return; }   // stored with the set
    MOVE.v = v;
    if (!MOVE.mine) MOVE.latB = latencyBeats({ tempo: SONG.tempo });
    var b = moveBase();
    if (!b) { moveHome(); return; }
    var k = Math.min(Math.round(-v), MOVE_MAX, Math.floor(b.E / b.bl - P.bars + 1e-6));      // not before bar 1
    if (k <= 0) {
        if (WINSEL && WINSEL.shift) { WINSEL = null; MOVE.mine = false; messnamed(BUS, "wselect", 0, 0, 0, 0); }
        if (Math.round(-v) > 0) moveHome();         // nothing that early: don't leave the control pointing there
        return;
    }
    shiftTo(b.E - k * b.bl, b.bl);
}
function shiftTo(E, bl) {
    var S = E - P.bars * bl;
    if (S < -1e-6) { S = 0; E = P.bars * bl; }
    if (WINSEL && WINSEL.shift && MOVE.mine && Math.abs(WINSEL.E - E) < 1e-6 && WINSEL.n === P.bars) return;
    messnamed(BUS, "wshift", uid, S, E, P.bars);
    wshift(uid, S, E, P.bars);
    if (!MOVE.ticking) { MOVE.ticking = true; later(400, moveTick); }
}
function wshift(origin, S, E, n) {
    if (origin !== uid && MOVE.mine) moveHome();                        // someone else's control took over
    WINSEL = { S: +S, E: +E, n: +n, soft: 0, devs: [], mine: true, shift: true };
    VIEW.sel = null;
    if (origin === uid) MOVE.mine = true;
}
function moveTick() {
    MOVE.ticking = false;
    if (!MOVE.mine || !WINSEL || !WINSEL.shift) return;
    var b = moveBase();
    if (b) {
        var k = Math.round((b.E - WINSEL.E) / b.bl);
        if (k > MOVE_MAX || k < -P.bars) { messnamed(BUS, "wselect", 0, 0, 0, 0); dropSel(); return; }     // out of view, or the song jumped back
        if (k !== Math.round(-MOVE.v)) setMove(k > 0 ? -k : 0);
    }
    MOVE.ticking = true; later(400, moveTick);
}
function commitWinSel() {
    if (WINSEL.shift) { trigger(WINSEL.n, WINSEL.E); return; }
    var w = WINSEL, a = [uid, uid + "_" + now36(), w.E, w.n, (w.E - w.S) / w.n, w.soft].concat(w.devs);
    messnamed.apply(null, [BUS, "wjob"].concat(a));
    wjob.apply(null, a);
}
function wjob(origin, id, E, n, bl, soft) {
    if (handledJobs[id]) return;
    handledJobs[id] = 1; dropSel();
    noteJob(id, 3, +n); JOB.hand = true;
    if (Array.prototype.slice.call(arguments, 6).map(String).indexOf(uid) >= 0)
        schedule({ origin: origin, id: id, E: +E, bars: +n, barLen: +bl, mode: 3, force: !+soft });
}
function row() { }
function lane() { }
function notes() { }
function wpos() { }
function wsay() { }

// ================================================================ free takes: capture with the transport stopped
// The ring never stops recording. What's missing without the transport is a grid, so there are no bars to
// count back: instead, a take is everything played since the transport stopped, back to the last long pause.
// It becomes a plain clip: no warping, no loop, never launched. Linked tracks share one start, so they line up.
//
// Time here is the computer's clock in ms, which all devices share. ANCH ties it to each ring: the sample
// clock is read many times, and the smallest difference is the exact one (reading is only ever late).
var FREE_GAP = 8000, FREE_PRE = 500, FREE_TAIL = 1500, FREE_MIN = 1.5, FREE_MIDI_MAX = 600000;
var FREE = { stop: 0, from: 0, done: 0, off: false, span: null, t: 0, others: {}, ask: null, sent: 0, said: false };
var T0 = 1767225600000;                   // on the bus, times are seconds since 2026-01-01
function toBus(ms) { return ms ? (ms - T0) / 1000 : 0; }
function fromBus(s) { return +s ? +s * 1000 + T0 : 0; }
var ANCH = { F: 0, o: 0, cur: 0, prev: null, t: 0 };
var LEVT = new Float64Array(LEV_N), levLast = { a: 0, w: 0 };

function absNow() {                       // samples recorded so far, on a scale that never wraps
    if (!RING || !sr) return null;
    var h = readHead(); if (h === null) return null;
    var F = frames(), now = Date.now(), est = (now - ANCH.o) * sr / 1000, abs = h + F * Math.round((est - h) / F);
    if (ANCH.F !== F || Math.abs(abs - est) > 0.2 * sr) {         // new ring, or audio was off (sleep, driver change)
        ANCH = { F: F, o: now - h * 1000 / sr, cur: now - h * 1000 / sr, prev: null, t: now };
        FREE.from = now;
        return h;
    }
    var o = now - abs * 1000 / sr;
    if (now - ANCH.t > 10000) { ANCH.prev = ANCH.cur; ANCH.cur = o; ANCH.t = now; } else ANCH.cur = Math.min(ANCH.cur, o);
    ANCH.o = ANCH.prev === null ? ANCH.cur : Math.min(ANCH.prev, ANCH.cur);
    return abs;
}
function absAt(ms) { return Math.round((ms - ANCH.o) * sr / 1000); }
function levTime(i) {                     // when each level was heard; after a freeze they arrive in a heap, 100 ms apart
    var now = Date.now(), wait = now - levLast.a, next = levLast.w + 100;
    levLast.a = now;
    if (levLast.w && now - next < 5000 && now - next > 150 && (wait > 250 || wait < 40)) levLast.w = next; else levLast.w = now;
    LEVT[i] = levLast.w;
    if (SONG.ok) absNow();
}
function noteTime() {
    var a = absNow();
    if (a === null || mphase === undefined) return Date.now();
    var h = +mphase * ANCH.F;
    return ANCH.o + (h + ANCH.F * Math.round((a - h) / ANCH.F)) * 1000 / sr;
}
function freeLatMs() { return latencyBeats({ tempo: 60 }, true) * 1000; }   // at 60 BPM a beat is a second

// what this track played since the transport stopped: { S, E } in ms, or null
function freeSpan() {                     // what's new since the last free take, or if there's nothing new, that one again
    if (!SONG.ok || SONG.playing || !RING || !sr) return null;
    var base = Math.max(FREE.stop, FREE.from);
    return (FREE.done > base && freeSince(FREE.done)) || freeSince(base);
}
function freeSince(from) {
    var now = Date.now(), lat = freeLatMs(), S = null, E = null, i;
    if (IS_MIDI) {
        var count = 0;
        for (i = NOTES.length - 1; i >= 0; i--) {
            var n = NOTES[i], end = n.we === null ? now : n.we;
            if (!n.free || n.w < from || n.w < now - FREE_MIDI_MAX || (S !== null && S - end > FREE_GAP)) break;
            S = n.w; E = E === null ? end : Math.max(E, end); count++;
        }
        return count >= 2 ? { S: S - lat, E: E - lat } : null;            // one stray note isn't a take
    }
    from = Math.max(from, now - (frames() / sr - 2) * 1000);
    var a = [], t = [];
    for (i = 1; i <= levCount; i++) { var k = mod(levI - i, LEV_N); if (LEVT[k] < from + 100) break; a.push(LEV[k]); t.push(LEVT[k]); }
    if (a.length < 6) return null;
    a.reverse(); t.reverse();
    var fl = learnedFloor(), own = percentile(a, 0.05), top = Math.max.apply(null, a);
    var thr = Math.max((fl === null ? Math.min(own, FLOOR_GUESS) : Math.min(fl, own)) + AUTO_MARGIN, AUTO_MIN);
    if (top - own < 2.5 && top < -20) return null;                          // steady hum
    var i0 = 0, low = a[0];                                                 // the last chord ringing out after the stop isn't a take
    while (i0 < a.length && a[i0] > thr && a[i0] < low + 4) { if (a[i0] < low) low = a[i0]; i0++; }
    var sec = 0;
    for (i = a.length - 1; i >= i0; i--) {
        if (a[i] <= thr) continue;
        if (S !== null && S - t[i] > FREE_GAP) break;
        if (E === null) E = t[i];
        S = t[i] - 100; sec += 0.1;
    }
    if (S === null || sec < FREE_MIN - 1e-6) return null;                   // putting the guitar down isn't either
    return { S: Math.max(from, S - FREE_PRE) - lat, E: Math.min(now, E + FREE_TAIL) - lat };
}
function freeTick() {                     // twice a second at most; others hear about it for their displays
    if (!SONG.ok || SONG.playing || IS_MIDI && !NOTES.length) { FREE.span = null; return; }
    if (IS_MIDI) absNow();
    var now = Date.now(); if (now - FREE.t < 480) return;
    FREE.t = now; FREE.span = freeSpan();
    var tell = P.group > 0 && (P.group !== 2 || VIEW.selMine !== false) ? FREE.span : null;
    if (tell || FREE.said) {
        FREE.said = !!tell;
        messnamed(BUS, "fspan", uid, WATCH.name || sourceTrack().name, tell ? toBus(tell.S) : 0, tell ? toBus(tell.E) : 0);
    }
}
function fspan(from, name, S, E) { if (from !== uid) FREE.others[from] = +E ? { name: String(name), S: fromBus(S), E: fromBus(E), t: Date.now() } : null; }
function barsNotFree() { if (freeShown()) { messnamed(BUS, "freeoff", 1); freeoff(1); } }     // choosing a length means bars
function freeoff(v) { FREE.off = +v ? true : false; autoLiveC.t = 0; winSoon(); }

// takes that belong together: from the newest back, until a long pause in all of them
function freeMerge(list) {
    var fresh = list.filter(function (x) { return x.S >= FREE.done - 500; });    // someone played on after the last take
    list = (fresh.length ? fresh : list.slice()).sort(function (x, y) { return y.E - x.E; });
    if (!list.length) return null;
    var m = { S: list[0].S, E: list[0].E, who: [] };
    for (var again = true; again;) {
        again = false;
        for (var i = 0; i < list.length; i++) if (m.who.indexOf(list[i]) < 0 && list[i].E >= m.S - FREE_GAP) { m.who.push(list[i]); if (list[i].S < m.S) m.S = list[i].S; again = true; }
    }
    return m;
}
function freeShown(anyway) {              // what a press would take now, for the readouts; null: bars, as usual
    if (!SONG.ok || SONG.playing || (FREE.off && !anyway)) return null;
    var now = Date.now(), l = [], me = FREE.span ? { S: FREE.span.S, E: FREE.span.E, me: true } : null;
    var mine = P.group !== 2 || VIEW.selMine !== false;
    if (me && mine) l.push(me);
    if (P.group > 0) for (var k in FREE.others) { var o = FREE.others[k]; if (o && now - o.t < 2500) l.push(o); }
    var m = freeMerge(l); if (!m) return null;
    return { S: m.S, E: m.E, sec: Math.max(1, (m.E - m.S) / 1000), mine: m.who.indexOf(me) >= 0, who: m.who.map(function (x) { return x.name; }).filter(Boolean).join(", ") };
}
// a press while stopped: ask the linked devices what they heard, then take the newest take together
function askFree(otherwise) {
    if (!SONG.ok || SONG.playing || FREE.off || !deviceReady) return false;
    var id = uid + "_" + now36(), mode = P.group, own = mode !== 2 || selectedIsMine() ? freeSpan() : null;
    if (mode === 0 && !own) return false;
    var ask = FREE.ask = { id: id, got: own ? [{ from: uid, S: own.S, E: own.E }] : [] };
    if (mode > 0) messnamed(BUS, "freeq", uid, id, mode);
    later(50, function () {
        if (FREE.ask !== ask) return;
        FREE.ask = null;
        var m = freeMerge(ask.got);
        if (!m) { otherwise(); return; }
        var a = [uid, id, toBus(m.S), toBus(m.E), mode].concat(m.who.map(function (x) { return x.from; }));
        messnamed.apply(null, [BUS, "freego"].concat(a));
        freego.apply(null, a);
    });
    return true;
}
function freeq(origin, id, mode) {
    if (origin === uid || P.group === 0 || (+mode === 2 && !selectedIsMine())) return;
    var s = freeSpan();
    if (s) messnamed(BUS, "freea", id, uid, toBus(s.S), toBus(s.E));
}
function freea(id, from, S, E) { if (FREE.ask && FREE.ask.id === id) FREE.ask.got.push({ from: String(from), S: fromBus(S), E: fromBus(E) }); }
function freego(origin, id, S, E, mode) {
    if (handledJobs[id] || (P.group === 0 && origin !== uid)) return;
    handledJobs[id] = 1;
    noteJob(id, 3, 0); JOB.hand = true; JOB.free = +E - +S; JOB.S = fromBus(S); JOB.E = fromBus(E);
    FREE.done = Date.now(); FREE.t = 0;
    if (Array.prototype.slice.call(arguments, 5).map(String).indexOf(uid) < 0) return;
    workStart("Saving free take", IS_MIDI ? "Collecting notes" : "Writing audio", {});
    try { captureFree({ id: id, S: fromBus(S), E: fromBus(E) }); }
    catch (e) { status("Error: " + e); log(e && e.stack ? e.stack : e); }
}
function captureFree(j) {
    var lat = freeLatMs(), head = absNow(), i;
    if (head === null) { status("No audio yet: is the audio engine running?"); return; }
    if (IS_MIDI) {
        var tempo = getNum(live("live_set"), "tempo") || 120, k = tempo / 60000, out = [], now = Date.now();
        for (i = 0; i < NOTES.length; i++) {
            var n = NOTES[i], w = n.w - lat;
            if (!n.free || w < j.S - 5 || w > j.E + 5) continue;
            out.push({ pitch: n.p, start_time: Math.max(0, w - j.S) * k, duration: Math.max(1 / 64, ((n.we === null ? now : n.we) - n.w) * k), velocity: n.v, mute: 0 });
        }
        tellVerdict(j.id, out.length ? 1 : 0);
        if (!out.length) { status("No notes to keep"); return; }
        out.inWindow = out.length;
        placeNotes(out, { job: j.id, bars: 1, barLen: Math.max(1, Math.ceil((j.E - j.S) * k)), free: (j.E - j.S) / 1000 });
        return;
    }
    var a0 = Math.max(absAt(j.S + lat), head - frames() + Math.round(sr * 0.5)), a1 = Math.min(absAt(j.E + lat), head), len = a1 - a0;
    if (len < sr * 0.2) { status("Nothing to capture"); tellVerdict(j.id, 0); return; }
    tellVerdict(j.id, 1);
    OUT.send("sizeinsamps", len);
    for (var ch = 1; ch <= 2; ch++) for (var o = 0; o < len;) { var c = Math.min(65536, len - o); OUT.poke(ch, o, readBack(ch, a0 + o + c, c)); o += c; }
    var fname = safe(sourceTrack().name) + " " + stamp() + " free.wav", path = folder() + "/" + fname;
    OUT.send("writewave", path);
    status("Writing " + fname);
    afterWrite(path, [], { job: j.id, bars: 0, free: len / sr, fileSec: len / sr, len: len }, 0);
}
function mmss(sec) { sec = Math.round(sec); return Math.floor(sec / 60) + ":" + pad(sec % 60); }
function amount(m, name) { return m.free ? (name ? "Free " : "free take ") + mmss(m.free) : plural(m.bars); }

// the lane in time instead of bars: enough to show the take, at least 20 s
function paintFree(g, C, fr, W, H) {
    var now = Date.now(), span = Math.max(20000, Math.min(150000, (now - fr.S) * 1.08)), top = HEAD + 4, bot = H - 14, mid = (top + bot) / 2, amp = (bot - top) / 2 - 1;
    var X = function (ms) { return W - 6 - (now - ms) / span * (W - 6); }, lat = freeLatMs(), i, any;
    rgba(C.acc, 0.16); g.rectangle(Math.max(0, X(fr.S)), top, X(fr.E) - Math.max(0, X(fr.S)), bot - top); g.fill();
    var step = span > 90000 ? 30000 : span > 40000 ? 10000 : 5000;
    g.set_line_width(1); any = false; g.select_font_face(FONT); g.set_font_size(8.5);
    for (i = step; i < span; i += step) { var gx = Math.round(X(now - i)) + 0.5; g.move_to(gx, top); g.line_to(gx, bot); any = true; }
    if (any) { rgba(C.text, 0.15); g.stroke(); }
    rgba(C.text, 0.5);
    for (i = step; i < span - step / 3; i += step) { g.move_to(X(now - i) + 2, H - 3); g.show_text("-" + mmss(i / 1000)); }
    if (IS_MIDI) {
        var vis = [], lo = 128, hi = -1;
        for (i = NOTES.length - 1; i >= 0 && NOTES[i].free && (NOTES[i].we === null ? now : NOTES[i].we) > now - span; i--) { vis.push(NOTES[i]); lo = Math.min(lo, NOTES[i].p); hi = Math.max(hi, NOTES[i].p); }
        if (hi - lo < 12) { var c = (hi + lo) / 2; lo = c - 6; hi = c + 6; }
        var rowH = (bot - top - 4) / (hi - lo + 1), nh = Math.max(1.5, Math.min(6, rowH - 0.5));
        for (i = 0; i < vis.length; i++) { var x0 = X(vis[i].w - lat); g.rectangle(x0, bot - 2 - (vis[i].p - lo + 1) * rowH, Math.max(1.5, X((vis[i].we === null ? now : vis[i].we) - lat) - x0), nh); }
        if (vis.length) { rgba(C.acc); g.fill(); }
    } else {
        var nc = Math.ceil(W / 2), v = new Float32Array(nc), wd = Math.max(1, Math.ceil(100 / span * (W - 6) / 2));
        for (i = 1; i <= levCount; i++) {
            var k = mod(levI - i, LEV_N); if (LEVT[k] < now - span || LEVT[k] < FREE.from) break;
            var ci = Math.floor(X(LEVT[k] - 100 - lat) / 2), a = Math.min(1, Math.sqrt(3 * Math.pow(10, LEV[k] / 20)) * 1.1);
            for (var m = Math.max(0, ci); m < Math.min(nc, ci + wd); m++) if (a > v[m]) v[m] = a;
        }
        for (var pass = 0; pass < 2; pass++) {
            any = false;
            for (var q = 0; q < nc; q++) { var inn = q * 2 >= X(fr.S) - 1 && q * 2 <= X(fr.E); if (inn === (pass === 1) && v[q] > 0.02) { var hh = Math.max(1, 2 * v[q] * amp); g.rectangle(q * 2, mid - hh / 2, 2, hh); any = true; } }
            if (any) { rgba(C.wave, pass ? 1 : 0.42); g.fill(); }
        }
    }
    rgba(C.text, 0.5); g.set_line_width(1); g.move_to(W - 5.5, top); g.line_to(W - 5.5, bot); g.stroke();
}
// the same for the window, in bus time: what's new since last time
//   ftake <device> <reset> <S> <E> <kind 0 audio 1 MIDI> ...   audio: <time dB>   MIDI: <id pitch time length velocity>
function sendFree() {
    if (!SONG.ok || SONG.playing) { FREE.sent = 0; return; }
    var now = Date.now(), first = !FREE.sent, base = Math.max(FREE.stop, FREE.from, now - 150000), from = first ? base : FREE.sent, a = [], i;
    var lat = freeLatMs(), sec = function (ms) { return Math.round(toBus(ms) * 1000) / 1000; };
    if (IS_MIDI) for (i = NOTES.length - 1; i >= 0; i--) {
        var n = NOTES[i];
        if (!n.free || n.w < base) break;
        var st = n.we === null ? 1 : 2;
        if (!first && n.fw === st) continue;
        n.fw = st; a.push(n.q, n.p, sec(n.w - lat), n.we === null ? -1 : (n.we - n.w) / 1000, n.v);
    }
    else for (i = levCount; i >= 1; i--) { var k = mod(levI - i, LEV_N); if (LEVT[k] > from) a.push(sec(LEVT[k] - 100 - lat), Math.round(LEV[k])); }
    FREE.sent = levCount && !IS_MIDI ? LEVT[mod(levI - 1, LEV_N)] : now;
    var sp = FREE.span, head = [sp ? sec(sp.S) : 0, sp ? sec(sp.E) : 0, IS_MIDI ? 1 : 0];
    for (var q = 0; q === 0 || q < a.length; q += 200) { messnamed.apply(null, [BUS, "ftake", uid, first ? 1 : 0].concat(head, a.slice(q, q + 200))); first = false; }
}
function ftake() { }
