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

autowatch = 0;
inlets = 1;
outlets = 2; // 0: control messages (routed in the patch), 1: bang -> snapshot~ (write head)

var RING_SECONDS = 150;
var BAR_CHOICES = [1, 2, 4, 8, 16];
var END_NAMES = ["auto", "last", "next"];
var DEST_NAMES = ["this", "free", "new", "newfx"];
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
var wmStyle = null; // which add_warp_marker calling style works (learned at runtime)

var P = { bars: 4, endMode: 0, dest: 2, link: 1, launch: 1, latencyMs: 0, hear: 0, group: 1, snap: 1 };

var LOGFILE = DEFAULT_HOME + SUBFOLDER + "/.capture_audio_log.txt";
var DEBUGLOG = false; // set true to append log lines to .capture_audio_log.txt in the capture folder
function log() {
    var line = "[Capture Audio] " + Array.prototype.slice.call(arguments).join(" ");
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
}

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
    deviceReady = true;
    ensureNames();
    keepListening();
    status("Ready. Play, then hit CAPTURE or a length.");
    startView();
}

// The device can only capture what reaches it, so keep this (input) track monitoring "In".
// What you actually hear is decided by the Monitor via switch (hear), not by Live's monitor setting.
function keepListening() {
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

function bars(i) { P.bars = BAR_CHOICES[clampInt(i, 0, BAR_CHOICES.length - 1)]; }
// one-tap capture buttons: "quick <bars> <value>"
function quick(nb, v) {
    if (v === 0 || v === "0") return;
    nb = clampInt(nb, 1, 64);
    var k = BAR_CHOICES.indexOf(nb);
    if (k >= 0) { P.bars = nb; outlet(0, "barsparam", k); }
    pressed(1, nb);
}
function endmode(i) { P.endMode = clampInt(i, 0, 2); }
function dest(i) { P.dest = clampInt(i, 0, 3); }
function hear(i) {
    P.hear = clampInt(i, 0, 1);
    outlet(0, "gain", P.hear === 0 ? 1 : 0);
}
function launch(v) { P.launch = v ? 1 : 0; }
// Snap: 0 off, 1 nearest (ties round up), 2 always up, 3 always down
function snap(v) { P.snap = clampInt(v, 0, 3); }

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
    v = clampInt(v, 0, 2);
    if (v === P.group) return;
    P.group = v;
    if (v > 0) messnamed(BUS, "groupmode", uid, v);
}
function groupmode(origin, v) {
    v = clampInt(v, 1, 2);
    if (origin === uid || P.group === 0 || P.group === v) return;
    P.group = v;
    outlet(0, "linkparam", v);
}

// is the selected track this device's track, or one of its layer tracks?
function selectedIsMine() {
    var src = sourceTrack();
    if (src.index < 0) return false;
    var sel = new LiveAPI("live_set view selected_track");
    var sp = sel.unquotedpath || String(sel.path).replace(/"/g, "");
    var m = /^live_set tracks (\d+)$/.exec(sp);
    if (!m) return false;
    var si = +m[1];
    if (si === src.index) return true;
    if (si < src.index) return false;
    for (var i = src.index + 1; i <= si; i++) {
        var t = new LiveAPI("live_set tracks " + i);
        if (!isAudioTrack(t) || !hasNoInput(t)) return false;
    }
    return true;
}

// does any track in the set run a linked Capture Audio that would take a "selected" capture?
function selectedHasDevice() {
    var sel = new LiveAPI("live_set view selected_track");
    var sp = sel.unquotedpath || String(sel.path).replace(/"/g, "");
    var m = /^live_set tracks (\d+)$/.exec(sp);
    if (!m) return false;
    for (var i = +m[1]; i >= 0; i--) {
        var t = new LiveAPI("live_set tracks " + i);
        var n = t.getcount("devices");
        for (var k = 0; k < n; k++) if (/^Capture Audio/.test(getStr(new LiveAPI("live_set tracks " + i + " devices " + k), "name"))) return true;
        if (!isAudioTrack(t) || !hasNoInput(t)) return false;  // walked past the layer block
    }
    return false;
}
function latency(ms) { P.latencyMs = +ms || 0; }
function head(v) { headFrac = v; }

function clampInt(v, lo, hi) {
    v = Math.round(+v || 0);
    return v < lo ? lo : (v > hi ? hi : v);
}

// ---------------------------------------------------------------- helpers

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
    var song = new LiveAPI("live_set");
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

function pressed(v, nb) {
    if (v === 0 || v === "0") return;
    var now = Date.now();
    if (now - lastPress < 250) return;
    lastPress = now;
    if (nb === undefined && VIEW.sel) { commitSelection(); return; }
    trigger(nb);
}
function bang() { pressed(1); }
function capture() { pressed(1); }

// where a capture pressed now would end (beats), given the newest musical position
function predictEnd(musical, bl, playing) {
    var lastLine = Math.floor(musical / bl + 1e-6) * bl;
    var mode = END_NAMES[P.endMode];
    var E;
    if (mode === "last") E = lastLine;
    else if (mode === "next") E = lastLine + bl;
    else E = (musical - lastLine) <= Math.min(1, bl / 2) ? lastLine : lastLine + bl;
    if (!playing && E > musical) E = lastLine;
    return E;
}

function trigger(nbOverride, eOverride) {
    if (!deviceReady || !sr || !RING) { status("Not ready (is Live's audio engine on?)"); return; }
    keepListening();
    var info = timing();
    var n = newest(info);
    if (!n) { status("No audio yet: is the audio engine running?"); return; }
    var latB = latencyBeats(info);
    var musical = n.pos - latB;
    var bl = info.barLen;
    var E = eOverride !== undefined ? eOverride : predictEnd(musical, bl, info.playing);
    var nb = nbOverride || P.bars;
    var job = { origin: uid, id: uid + "_" + now36(), E: E, bars: nb, barLen: bl, mode: P.group, force: true };
    handledJobs[job.id] = 1;
    if (P.group > 0) messnamed(BUS, "job", job.origin, job.id, job.E, job.bars, job.barLen, P.group);
    if (P.group === 2 && !selectedIsMine()) {
        status(selectedHasDevice() ? "Sent to the selected track" : "Selected track has no Capture Audio (Link: Sel)");
        return;
    }
    schedule(job);
}

function now36() { return Date.now().toString(36); }

// global capture from another (linked) device
function job(origin, id, E, nb, bl, mode) {
    if (origin === uid || handledJobs[id]) return;
    if (P.group === 0) return;
    mode = mode === undefined ? 1 : +mode;
    if (mode === 2 && !selectedIsMine()) return;
    handledJobs[id] = 1;
    schedule({ origin: origin, id: id, E: +E, bars: +nb, barLen: +bl, mode: mode, force: mode === 2 });
}

function schedule(j) {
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
    status("Waiting for the bar line... (" + j.bars + " bar" + (j.bars > 1 ? "s" : "") + ")");
    waitTask = later(ms, function () { waitTask = null; doCapture(j); });
}

// ---------------------------------------------------------------- capture

function doCapture(j) {
    VIEW.pending = null;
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
    var done = false;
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
    return { found: found, done: done, pos: pos };
}

function doCaptureInner(j) {
    var info = timing();
    var n = newest(info);
    if (!n) { status("No audio yet"); return; }
    var F = frames();
    var latB = latencyBeats(info);

    // bar lines from E back to S (descending), shifted by input latency
    var targets = [];
    for (var k = 0; k <= j.bars; k++) targets.push(j.E - k * j.barLen + latB);
    if (n.pos < targets[0] - 1e-6) { status("That bar line hasn't been reached yet"); return; }

    var w = walkTargets(info, n, targets);
    var found = w.found, done = w.done, pos = w.pos;
    if (!done) {
        var have = Math.floor((n.pos - pos) / j.barLen);
        status("Only ~" + Math.max(0, have) + " bars of history at this tempo. Try fewer bars.");
        return;
    }

    var startIdx = found[targets.length - 1];
    var endIdx = found[0];
    var len = endIdx - startIdx;
    if (len <= 0) { status("Nothing to capture (transport stopped?)"); return; }

    // copy audio
    OUT.send("sizeinsamps", len);
    var peak = 0;
    for (var ch = 1; ch <= 2; ch++) {
        var o = 0;
        while (o < len) {
            var c = Math.min(65536, len - o);
            var data = readBack(ch, startIdx + o + c, c);
            for (var z = 0; z < data.length; z++) { var av = Math.abs(data[z]); if (av > peak) peak = av; }
            OUT.poke(ch, o, data);
            o += c;
        }
    }
    if (peak < 0.0003 && !j.force) { status("Silent here, skipped (linked capture)"); return; }

    // warp markers: one per bar line, in seconds from file start
    var markers = [];
    for (var b = 0; b <= j.bars; b++) {
        var fi = found[targets.length - 1 - b];
        markers.push({ beat: b * j.barLen, sec: (fi - startIdx) / sr });
    }

    VIEW.last = { S: j.E - j.bars * j.barLen, E: j.E, t: Date.now(), bars: j.bars };
    var meta = { bars: j.bars, barLen: j.barLen, S: j.E - j.bars * j.barLen, E: j.E, len: len, peak: peak };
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
    var d = new LiveAPI("this_device");
    var p = d.unquotedpath || String(d.path).replace(/"/g, "");
    var parts = p.split(" ");
    var total = 0;
    for (var i = 0; i < parts.length - 1; i++) {
        if (parts[i] !== "devices") continue;
        var k = +parts[i + 1];
        var prefix = parts.slice(0, i).join(" ");
        for (var j = 0; j < k; j++) {
            try {
                var sib = new LiveAPI(prefix + " devices " + j);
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
    if (cached && Date.now() - chainCache.t < 2000) autoSamps = chainCache.v;
    else { try { autoSamps = chainLatencySamples(); } catch (e) { } chainCache = { t: Date.now(), v: autoSamps }; }
    return (P.latencyMs / 1000 + autoSamps / sr) * info.tempo / 60;
}

function sourceTrack() {
    var d = new LiveAPI("this_device");
    var p = d.unquotedpath || String(d.path).replace(/"/g, "");
    var m = /^live_set (tracks|return_tracks) (\d+)/.exec(p);
    if (!m) return { path: null, index: -1, name: "Capture" };
    var tp = "live_set " + m[1] + " " + m[2];
    var t = new LiveAPI(tp);
    return { path: tp, index: m[1] === "tracks" ? +m[2] : -1, name: getStr(t, "name"), api: t };
}

function isAudioTrack(t) {
    return getNum(t, "has_audio_input") === 1 && getNum(t, "has_midi_input") === 0 && getNum(t, "is_foldable") === 0;
}

function destTrack(src) {
    var mode = DEST_NAMES[P.dest];
    if (mode === "this" || src.index < 0) return src;
    var song = new LiveAPI("live_set");
    var count = song.getcount("tracks");
    // The block of playback tracks (audio, input = No Input) directly to the right of this track
    // holds its loop layers. Tracks with a live input (your other instruments) end the block.
    var layers = 0;
    for (var i = src.index + 1; i < count; i++) {
        var p = "live_set tracks " + i;
        var tr = new LiveAPI(p);
        if (!isAudioTrack(tr) || !hasNoInput(tr)) break;
        layers++;
        if (mode === "free" && getNum(tr, "playing_slot_index") < 0 && getNum(tr, "fired_slot_index") < 0)
            return { path: p, index: i, name: getStr(tr, "name"), api: tr };
    }
    var name = src.name + " L" + (layers + 1);
    if (mode === "newfx") return newFxLayer(src, name);
    return newLayer(src, name, src.index + layers + 1);
}

// a plain playback track at the end of this track's layer block, routed like it
function newLayer(src, name, idx) {
    var song = new LiveAPI("live_set");
    song.call("create_audio_track", idx);
    var p = "live_set tracks " + idx;
    var t = new LiveAPI(p);
    t.set("name", name);
    try { t.set("color", getNum(src.api, "color")); } catch (e) { }
    setNoInput(t);
    copyOutput(src.api, t);
    try { t.set("current_monitoring_state", 1); } catch (e) { } // Auto
    return { path: p, index: idx, name: name, api: t };
}

// a copy of the input track (same plugins), turned into a playback track
function newFxLayer(src, name) {
    var song = new LiveAPI("live_set");
    song.call("duplicate_track", src.index);
    var idx = src.index + 1;
    var p = "live_set tracks " + idx;
    var t = new LiveAPI(p);
    t.set("name", name);
    // drop capture devices on the copy (and anything inside its racks is left alone)
    var n = t.getcount("devices");
    for (var i = n - 1; i >= 0; i--) {
        var d = new LiveAPI(p + " devices " + i);
        if (/^Capture Audio/.test(getStr(d, "name"))) t.call("delete_device", i);
    }
    var ns = t.getcount("clip_slots");
    for (var k = 0; k < ns; k++) {
        var cs = new LiveAPI(p + " clip_slots " + k);
        if (getNum(cs, "has_clip")) cs.call("delete_clip");
    }
    try { t.set("arm", 0); } catch (e) { }
    setNoInput(t);
    try { t.set("current_monitoring_state", 1); } catch (e) { }
    return { path: p, index: idx, name: name, api: t };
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
    var song = new LiveAPI("live_set");
    var nScenes = song.getcount("scenes");
    var sel = new LiveAPI("live_set view selected_scene");
    var sp = sel.unquotedpath || String(sel.path).replace(/"/g, "");
    var m = /scenes (\d+)/.exec(sp);
    var start = m ? +m[1] : 0;
    var order = [];
    for (var i = start; i < nScenes; i++) order.push(i);
    for (var i2 = 0; i2 < start; i2++) order.push(i2);
    for (var k = 0; k < order.length; k++) {
        var p = trk.path + " clip_slots " + order[k];
        var s = new LiveAPI(p);
        if (getNum(s, "has_clip") === 0) return { path: p, index: order[k] };
    }
    song.call("create_scene", -1);
    var idx = song.getcount("scenes") - 1;
    return { path: trk.path + " clip_slots " + idx, index: idx };
}

function placeClip(path, markers, meta) {
    var src = sourceTrack();
    if (!src.path) { status("Device must be on a track"); return; }
    var prevSel = new LiveAPI("live_set view selected_track");
    var prevSelId = +prevSel.id;
    var nTracks = new LiveAPI("live_set").getcount("tracks");
    var trk = destTrack(src);
    // Live selects a track it just created; put the selection back so "Link: Sel" keeps targeting you
    if (prevSelId && new LiveAPI("live_set").getcount("tracks") !== nTracks) {
        try { new LiveAPI("live_set view").set("selected_track", "id", prevSelId); } catch (e) { log("restore selection", e); }
    }
    var slot = pickSlot(trk);
    var s = new LiveAPI(slot.path);
    s.call("create_audio_clip", path);
    var clip = new LiveAPI(slot.path + " clip");
    if (!clip.id || +clip.id === 0) { status("Live refused the clip (" + path + ")"); return; }

    var L = meta.bars * meta.barLen;
    clip.set("warping", 1);
    var wmOk = setWarpMarkers(clip, markers);
    clip.set("looping", 1);
    clip.set("loop_end", L);
    clip.set("loop_start", 0);
    clip.set("end_marker", L);
    clip.set("start_marker", 0);
    clip.set("name", meta.bars + " bar" + (meta.bars > 1 ? "s" : "") + " " + clockStr());

    var launched = "";
    if (P.launch) {
        launched = launchInPhase(clip, meta);
        try { if (getNum(trk.api || new LiveAPI(trk.path), "current_monitoring_state") === 0) launched += " (track is set to monitor In, so you won't hear it)"; } catch (e) { }
    }
    status("Captured " + meta.bars + " bar" + (meta.bars > 1 ? "s" : "") + " -> " + trk.name +
        " slot " + (slot.index + 1) + (wmOk ? "" : " (warp check!)") + launched);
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

function addMarker(clip, beat, sec, style) {
    if (style === "obj") clip.call("add_warp_marker", { beat_time: beat, sample_time: sec });
    else if (style === "dict") {
        var d = new Dict();
        d.set("beat_time", beat);
        d.set("sample_time", sec);
        clip.call("add_warp_marker", "dictionary", d.name);
    } else if (style === "json") clip.call("add_warp_marker", JSON.stringify({ beat_time: beat, sample_time: sec }));
}

function setWarpMarkers(clip, markers) {
    // Remove whatever Live guessed, then pin each bar line.
    var styles = wmStyle ? [wmStyle] : ["obj", "dict", "json"];
    for (var si = 0; si < styles.length; si++) {
        var cur = readMarkers(clip) || [];
        for (var c = 0; c < cur.length; c++) {
            try { clip.call("remove_warp_marker", cur[c].beat_time); } catch (e) { }
        }
        for (var i = 0; i < markers.length; i++) {
            try { addMarker(clip, markers[i].beat, markers[i].sec, styles[si]); } catch (e) { }
        }
        if (markersMatch(clip, markers)) {
            if (!wmStyle) log("warp marker style:", styles[si]);
            wmStyle = styles[si];
            return true;
        }
    }
    log("warp markers didn't stick; current:", JSON.stringify(readMarkers(clip)));
    return false;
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
    var song = new LiveAPI("live_set");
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
    viewTask.interval = 40;             // ~25 fps
    viewTask.repeat();
}

function viewFrame() {
    try { updatePeaks(); } catch (e) { }
    mgraphics.redraw();
}

function updatePeaks() {
    if (!RING || !sr) { VIEW.ok = false; return; }
    // LiveAPI objects made before Live finished loading the device are dead (id 0): make a fresh one
    if (!viewSong || +viewSong.id === 0) { viewSong = new LiveAPI("live_set"); if (+viewSong.id === 0) { VIEW.ok = false; return; } }
    var info = {
        tempo: getNum(viewSong, "tempo"),
        cst: getNum(viewSong, "current_song_time"),
        playing: getNum(viewSong, "is_playing") ? true : false
    };
    var num = getNum(viewSong, "signature_numerator") || 4, den = getNum(viewSong, "signature_denominator") || 4;
    if (info.playing && !VIEW.playing && VIEW.sel) VIEW.sel = null;   // a selection is for stopped/paused review
    VIEW.bl = num * 4 / den; VIEW.tempo = info.tempo; VIEW.playing = info.playing;
    var h = readHead();
    if (h === null) { VIEW.ok = false; return; }
    var F = frames();
    if (readIdx === null || h - readIdx > sr * 2 || h < readIdx - F / 2) readIdx = h - Math.round(sr * 0.05);
    if (h < readIdx) readIdx -= F;      // ring wrapped since last frame
    var cnt = h - readIdx;
    var latB = latencyBeats(info, true);
    if (cnt > 0) {
        var a = readBack(1, h, cnt), b = readBack(2, h, cnt), p = readBack(3, h, cnt);
        for (var i = 0; i < cnt; i++) {
            var pos = unwrap(p[i], info.cst) - latB;
            var key = Math.floor(pos * 16);
            var slot = mod(key, NB);
            var v = Math.max(Math.abs(a[i]), Math.abs(b[i]));
            if (peakKey[slot] !== key) { peakKey[slot] = key; peakVal[slot] = v; }
            else if (v > peakVal[slot]) peakVal[slot] = v;
        }
        VIEW.now = unwrap(p[cnt - 1], info.cst) - latB;
    } else if (!info.playing) {
        VIEW.now = info.cst - latB;
    }
    readIdx = h;
    VIEW.E = predictEnd(VIEW.now, VIEW.bl, info.playing);
    if (Date.now() - (VIEW.selT || 0) > 300) {
        VIEW.selT = Date.now();
        try { VIEW.selMine = P.group === 2 ? selectedIsMine() : true; } catch (e) { VIEW.selMine = true; }
    }
    VIEW.ok = true;
}

function rgba(c, a) { mgraphics.set_source_rgba(c[0], c[1], c[2], a === undefined ? 1 : a); }
var C = {
    bg: [0.10, 0.105, 0.11], bgFuture: [0.13, 0.135, 0.14], grid: [0.27, 0.28, 0.29], gridBar: [0.40, 0.41, 0.42],
    text: [0.78, 0.79, 0.80], dim: [0.50, 0.51, 0.52], wave: [0.58, 0.60, 0.62], now: [1, 1, 1],
    acc: [1.0, 0.33, 0.20], cap: [1.0, 0.33, 0.20], sel: [0.36, 0.62, 1.0], end: [1.0, 0.70, 0.20], done: [0.24, 0.80, 0.87]
};

function paint() {
    var r = JSTHIS.box.rect, W = r[2] - r[0], H = r[3] - r[1];
    var g = mgraphics;
    rgba(C.bg); g.rectangle(0, 0, W, H); g.fill();
    g.select_font_face("Arial Bold");
    g.set_font_size(9.5);
    if (!VIEW.ok) { rgba(C.dim); g.move_to(8, H / 2 + 3); g.show_text(VIEW.status || "Waiting for audio..."); return; }

    var bl = VIEW.bl, top = 14, bot = H - 13, mid = (top + bot) / 2, amp = (bot - top) / 2 - 2;
    var right = VIEW.now + 0.6 * bl;                 // a bit of future on the right
    var left = right - WINDOW_BARS * bl;
    var ppb = W / (right - left);                    // pixels per beat
    var X = function (beat) { return (beat - left) * ppb; };
    var nowX = X(VIEW.now);

    // future area
    rgba(C.bgFuture); g.rectangle(nowX, 0, W - nowX, H); g.fill();

    // capture region preview (selected length), pending, or just captured
    var E = VIEW.E, S = E - P.bars * bl;
    var SEL = VIEW.sel;
    var hov = SEL || VIEW.drag ? null : hoverTarget(left, ppb);
    if (VIEW.pending) { regionFill(X(VIEW.pending.S), X(VIEW.pending.E), top, bot, C.cap, 0.16 + 0.10 * Math.sin(Date.now() / 120)); }
    else if (SEL) {
        regionFill(X(SEL.S), X(SEL.E), top, bot, C.sel, 0.30);
        rgba(C.sel); g.set_line_width(2);
        var sx0 = X(SEL.S), sx1 = X(SEL.E);
        g.move_to(sx0, top - 3); g.line_to(sx0, bot + 1); g.stroke();
        g.move_to(sx1, top - 3); g.line_to(sx1, bot + 1); g.stroke();
        g.rectangle(sx0 - 3, top - 4, 6, 4); g.fill(); g.rectangle(sx1 - 3, top - 4, 6, 4); g.fill();
    }
    else if (hov) { regionFill(X(hov.S), X(E), top, bot, C.cap, 0.22); }
    else { regionFill(X(S), X(E), top, bot, C.cap, 0.13); }
    if (VIEW.last && Date.now() - VIEW.last.t < 1600) {
        var fade = 1 - (Date.now() - VIEW.last.t) / 1600;
        regionFill(X(VIEW.last.S), X(VIEW.last.E), top, bot, C.done, 0.45 * fade);
    }

    // grid: beats and bars with numbers
    var firstBeat = Math.ceil(left);
    for (var b = firstBeat; b <= right; b++) {
        var x = Math.round(X(b)) + 0.5;
        var isBar = Math.abs(b / bl - Math.round(b / bl)) < 1e-6;
        if (!isBar && ppb < 9) continue;
        rgba(isBar ? C.gridBar : C.grid, isBar ? 1 : 0.6);
        g.set_line_width(1);
        g.move_to(x, isBar ? 11 : top); g.line_to(x, bot); g.stroke();
        if (isBar) {
            var barNo = Math.round(b / bl) + 1;
            if (ppb * bl > 22 || barNo % 2 === 1) { rgba(C.dim); g.set_font_size(8.5); g.move_to(x + 2, 9); g.show_text(String(barNo)); }
        }
    }

    // waveform (1/16-beat peaks), brighter inside the region that would be captured
    var colW = Math.max(1, ppb / 16);
    var k0 = Math.floor(left * 16), k1 = Math.floor(Math.min(VIEW.now, right) * 16);
    var regS = SEL ? SEL.S : hov ? hov.S : (VIEW.pending ? VIEW.pending.S : S), regE = SEL ? SEL.E : VIEW.pending ? VIEW.pending.E : E;
    for (var k = k0; k <= k1; k++) {
        var slot = mod(k, NB);
        if (peakKey[slot] !== k) continue;
        var v = Math.min(1, Math.sqrt(peakVal[slot]) * 1.15);  // sqrt so quiet playing is still visible
        if (v < 0.01) continue;
        var bx = X(k / 16), inside = k / 16 >= regS && k / 16 < regE;
        rgba(inside ? C.text : C.wave, inside ? 1 : 0.55);
        g.rectangle(bx, mid - v * amp, Math.max(1, colW - (colW > 2 ? 0.6 : 0)), Math.max(1, 2 * v * amp)); g.fill();
    }

    // length brackets: where 1/2/4/8/16 bars would start, counted back from the end line
    g.set_font_size(8.5);
    for (var q = 0; q < BAR_CHOICES.length; q++) {
        var nb = BAR_CHOICES[q], sx = X(E - nb * bl);
        if (sx < -1) continue;
        var sel = nb === P.bars && !hov;
        rgba(sel ? C.cap : C.dim, sel ? 1 : 0.9);
        g.set_line_width(sel ? 2 : 1);
        g.move_to(sx, bot + 1); g.line_to(sx, bot - 7); g.stroke();
        g.move_to(sx + 2, H - 2); g.show_text(String(nb));
    }

    // end line: solid if already reached, dashed if the capture would wait for it
    var ex = X(E);
    rgba(C.end);
    g.set_line_width(2);
    if (E <= VIEW.now + 1e-6) { g.move_to(ex, top - 3); g.line_to(ex, bot + 1); g.stroke(); }
    else { for (var y = top - 3; y < bot; y += 6) { g.move_to(ex, y); g.line_to(ex, Math.min(bot, y + 3)); g.stroke(); } }

    // now line (what you're hearing, latency-aligned)
    rgba(C.now, 0.9); g.set_line_width(1.5);
    g.move_to(nowX, top - 3); g.line_to(nowX, bot + 1); g.stroke();

    // Link: Sel and this track isn't selected -> dim everything
    if (P.group === 2 && VIEW.selMine === false && !VIEW.pending) {
        rgba(C.bg, 0.6); g.rectangle(0, 0, W, H); g.fill();
    }
    // caption: what a press would do / what's happening
    var cap;
    if (P.group === 2 && VIEW.selMine === false && !VIEW.pending && !hov) cap = "Not selected: presses capture the selected track";
    else if (VIEW.pending) cap = "Waiting for bar " + (Math.round(VIEW.pending.E / bl) + 1) + "...";
    else if (SEL) cap = "Bars " + (Math.round(SEL.S / bl) + 1) + "-" + Math.round(SEL.E / bl) + " (" + SEL.n + (SEL.raw && SEL.raw !== SEL.n ? ", snapped from " + SEL.raw : "") + ")  CAPTURE or double-click: make clip";
    else if (!VIEW.playing) cap = "Transport stopped";
    else if (hov) cap = "Click to select " + hov.n + " bar" + (hov.n > 1 ? "s" : "") + " (bars " + (Math.round(hov.S / bl) + 1) + "-" + Math.round(E / bl) + ")" + (hov.raw !== hov.n ? "  snapped from " + hov.raw : "");
    else cap = (P.group === 2 ? "Selected: " : "") + P.bars + " bar" + (P.bars > 1 ? "s" : "") + " -> bars " + (Math.round(S / bl) + 1) + "-" + Math.round(E / bl) + (E > VIEW.now ? "  (waits for bar line)" : "");
    g.set_font_size(9.5);
    var tw = g.text_measure(cap)[0];
    while (tw > W - 14 && cap.length > 8) { cap = cap.slice(0, -2); tw = g.text_measure(cap + "...")[0]; if (tw <= W - 14) { cap += "..."; break; } }
    rgba(C.bg, 0.85); g.rectangle(W - tw - 10, top - 1, tw + 8, 13); g.fill();
    rgba(VIEW.pending ? C.end : C.text); g.move_to(W - tw - 6, top + 9); g.show_text(cap);
    // last status (fades after a few seconds)
    var age = Date.now() - VIEW.statusT;
    if (VIEW.status && age < 6000 && !hov && !SEL) {
        var st = VIEW.status.length > 70 ? VIEW.status.slice(0, 69) + "..." : VIEW.status;
        var sw = g.text_measure(st)[0];
        rgba(C.bg, 0.85); g.rectangle(2, bot - 13, sw + 8, 13); g.fill();
        rgba(C.done, age < 4000 ? 1 : (6000 - age) / 2000); g.move_to(6, bot - 3); g.show_text(st);
    }
}

function regionFill(x0, x1, y0, y1, c, a) {
    if (x1 <= x0) return;
    rgba(c, a); mgraphics.rectangle(x0, y0, x1 - x0, y1 - y0); mgraphics.fill();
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
function onidle(x, y) { VIEW.hoverX = x; }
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
    if (!VIEW.ok) return;
    VIEW.drag = { x0: x, moved: false };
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
    if (!VIEW.ok) return;
    if (!VIEW.sel) VIEW.sel = selectionFromClick(x);
    if (VIEW.sel) { lastPress = 0; commitSelection(); }
}

function commitSelection() {
    var sel = VIEW.sel;
    if (!sel) return;
    VIEW.sel = null;
    trigger(sel.n, sel.E);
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
    if (calBusy) { status("Calibration already running"); return; }
    if (!deviceReady || !sr || !RING) { status("Not ready (is Live's audio engine on?)"); return; }
    var src = sourceTrack();
    if (!src.api || src.index < 0 || !isAudioTrack(src.api) || hasNoInput(src.api)) { status("Calibrate needs an audio track with a live input"); return; }
    var m = /devices (\d+)$/.exec(new LiveAPI("this_device").unquotedpath || "");
    var myIdx = m ? +m[1] : 0;
    var song = new LiveAPI("live_set");
    var st = {
        src: src, song: song, myIdx: myIdx,
        wasPlaying: getNum(song, "is_playing") === 1,
        wasArmed: getNum(src.api, "arm") === 1,
        quant: getNum(song, "clip_trigger_quantization"),
        devs: [], slot: null, R0: null, t0: Date.now()
    };
    calBusy = true;
    status("Calibrating: make some sound for a few seconds (tap the mic, mute-strum)...");
    try {
        // plugins before this device off, so the device hears the same raw input Live records
        for (var i = 0; i < myIdx; i++) {
            var pp = new LiveAPI(src.path + " devices " + i + " parameters 0");
            var on = getNum(pp, "value");
            st.devs.push({ p: pp, on: on });
            if (on) pp.set("value", 0);
        }
        if (st.quant === 0) song.set("clip_trigger_quantization", 4);   // recordings must start on a bar line
        if (!st.wasArmed) src.api.set("arm", 1);
        if (!st.wasPlaying) song.call("start_playing");
        var slot = pickSlot(src);
        st.slot = new LiveAPI(slot.path);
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
        var clip = new LiveAPI(st.slotPath + " clip");
        try { clip.call("stop"); } catch (e) { }
        st.recBeats = getNum(clip, "length");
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
        if (P.group > 0) messnamed(BUS, "setlatency", uid, ms);
        calFinish(st, "Calibrated: Latency " + ms.toFixed(2) + " ms (match " + r.quality.toFixed(2) + ")" + (P.group > 0 ? ", applied to linked devices" : ""));
    } catch (e) { calFinish(st, "Calibration failed: " + e); }
}

// put everything back: delete the test recording, arm, plugins, quantization, transport
function calFinish(st, msg) {
    try { if (st.slot && getNum(st.slot, "is_recording") === 1) { st.slot.call("stop"); } } catch (e) { }
    try { if (st.slot && getNum(st.slot, "has_clip") === 1) st.slot.call("delete_clip"); } catch (e) { }   // the slot was empty before we recorded into it
    for (var i = 0; i < (st.devs || []).length; i++) { try { if (st.devs[i].on) st.devs[i].p.set("value", 1); } catch (e) { } }
    try { if (st.quant === 0) st.song.set("clip_trigger_quantization", 0); } catch (e) { }
    try { if (!st.wasArmed) st.src.api.set("arm", 0); } catch (e) { }
    try { if (!st.wasPlaying) st.song.call("stop_playing"); } catch (e) { }
    calBusy = false;
    status(msg);
}

// another linked device calibrated: same interface, same number
function setlatency(origin, ms) {
    if (origin === uid || P.group === 0) return;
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
