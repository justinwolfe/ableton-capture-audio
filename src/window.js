// The floating window: one for the whole set. It lives in a subpatcher of every device; opening it on one
// device closes it on the others. It listens to the same bus the devices use and only draws what they say:
//   row  <device> <name> <kind> <index> <playing> <level dB> <phase> <E> <bars> <dim> <layer>    every device
//   wpos <host> <pos> <tempo> <playing> <beats per bar> <bars> <S> <E> <link> <snap>             the host device
//        ... <free S> <free E> <free off> <time now> <who>        the free take (transport stopped), in bus time
//   lane / notes <device> <reset> ...  what the track played (see sendLane in capture_audio.js)
//   ftake <device> <reset> <S> <E> <kind> ...                        what it played while stopped (see sendFree)
//   wsay <host> <kind> <text> <sub>                                                              one-off results
// and it answers with   wcmd <host> <cap|undo|len> <value>   wsel <device>   and, for a dragged block,
//   wselect <S> <E> <bars> <soft> <devices...>    (bars 0: nothing selected)
// phase: 0 idle, 1 waiting for a bar line, 2 saving, 3 captured, 4 undone, 5 failed.
mgraphics.init(); mgraphics.relative_coords = 0; mgraphics.autofill = 0;
var JSTHIS = this;
autowatch = 0; inlets = 1; outlets = 1;
var BUS = "capaudio_bus", W = 560, H = 320, LENS = [1, 2, 4, 8, 16], LINKS = ["Link off", "All", "Sel", "Auto"];
var host = "", isOpen = false, rows = {}, pos = null, say = null, task = null, lastTick = 0, lastDraw = 0, dirty = true, hits = [], pressT = 0;
var LX = 132, LW = W - LX - 14, TOP = 68, RULER = 14, VIEW_BARS = 17;      // lanes: x, width, y; the time shown
var frees = {};                         // the same as lanes, for a free take: in seconds instead of beats
var lanes = {};                          // device -> { step, p: [beats], v: [dB] } or { notes: {id: [pitch, start, length, velocity]} }
var sel = null, drag = null, hover = null, lastJob = null, geo = { rows: [], h: 0, bottom: 0 };
var FONT = "Ableton Sans Medium", BOLD = "Ableton Sans Bold";

function winstate(v, h) {
    isOpen = +v === 1; if (h) host = h;
    rows = {}; lanes = {}; frees = {}; pos = null; say = null; sel = drag = hover = lastJob = null; dirty = true; lastTick = 0;
    if (isOpen && !task) { task = new Task(tick, JSTHIS); task.interval = 50; task.repeat(); }
    if (!isOpen && task) { task.cancel(); task = null; }
    mgraphics.redraw();
}
// The window can be resized: the drawing follows it (its outlet goes to the patcher's thispatcher).
var MINW = 460, MINH = 240, fitted = 0, small = 0;
function fitWindow() {
    if (Date.now() - fitted < 100) return;
    fitted = Date.now();
    var s; try { s = JSTHIS.patcher.wind.size; } catch (e) { return; }
    if (!s || !(s[0] > 50) || !(s[1] > 50)) return;
    // too small for the buttons: draw at the minimum, and once it's been let go, grow the window back to it
    if (s[0] < MINW || s[1] < MINH) {
        if (!small) small = Date.now();
        else if (Date.now() - small > 700) { small = 0; try { JSTHIS.patcher.wind.size = [Math.max(MINW, s[0]), Math.max(MINH, s[1])]; } catch (e) { } }
    } else small = 0;
    var w = Math.max(MINW, Math.round(s[0])), h = Math.max(MINH, Math.round(s[1]));
    if (w === W && h === H) return;
    W = w; H = h; LW = W - LX - 14; hover = null; dirty = true;
    outlet(0, "script", "sendbox", "winui", "presentation_rect", 0, 0, W, H);
}
function tick() {
    fitWindow();
    var now = Date.now();
    if (lastTick && now - lastTick > 1500) for (var k in rows) rows[k].t = now;     // Live froze: nobody could report
    lastTick = now;
    if (sel && pos && sel.E <= left()) pick(null);          // scrolled out of view
    for (var d in rows) if (now - rows[d].t > 4000) { delete rows[d]; dirty = true; }
    var busy = (pos && pos.playing) || anyPhase(1) || anyPhase(2);
    if (dirty || (busy && now - lastDraw >= 100) || now - lastDraw >= 1000) mgraphics.redraw();
}
function row(dev, name, kind, idx, playing, level, phase, E, bars, dim, layer) {
    var r = rows[dev], n = { t: Date.now(), dev: dev, name: String(name), midi: kind === "midi", idx: +idx, playing: +playing === 1, level: +level,
                             phase: +phase, E: +E, bars: +bars, dim: +dim === 1, layer: String(layer) };
    if (!r || r.phase !== n.phase || r.playing !== n.playing || r.dim !== n.dim || r.name !== n.name || Math.abs(r.level - n.level) > 1) dirty = true;
    rows[dev] = n;
}
function wpos(h, p, tempo, playing, bl, bars, S, E, link, snap, fS, fE, fOff, fNow, fWho) {
    if (h !== host) return;
    var o = pos;
    pos = { t: Date.now(), p: +p, tempo: +tempo, playing: +playing === 1, bl: +bl || 4, bars: +bars, S: +S, E: +E, link: +link, snap: +snap || 0,
            free: +fE && !+playing ? { S: +fS, E: +fE, off: +fOff === 1, now: +fNow, who: String(fWho) } : null };
    if (!o || !!o.free !== !!pos.free || (o.free && o.free.off !== pos.free.off)) { dirty = true; hover = null; }
    if (o && !o.playing && pos.playing && sel) pick(null);     // a selection made while stopped ends when playback starts
    if (!o || o.playing !== pos.playing || o.bars !== pos.bars || o.link !== pos.link || o.E !== pos.E) dirty = true;
}
function wsay(h, kind, text, sub) { if (h === host) { say = { t: Date.now(), kind: String(kind), text: String(text), sub: String(sub) }; dirty = true; } }
function lane(dev, reset, step) {
    var l = lanes[dev]; if (!l || !l.p || +reset) l = lanes[dev] = { step: 0.14, p: [], v: [] };
    l.step = +step;
    for (var i = 3; i + 1 < arguments.length; i += 2) { l.p.push(+arguments[i]); l.v.push(+arguments[i + 1]); }
    if (l.p.length > 1200) { l.p.splice(0, l.p.length - 900); l.v.splice(0, l.v.length - 900); }
    if (+reset) dirty = true;
}
function notes(dev, reset) {
    var l = lanes[dev]; if (!l || !l.notes || +reset) l = lanes[dev] = { notes: {}, count: 0 };
    for (var i = 2; i + 4 < arguments.length; i += 5) {
        if (!l.notes[arguments[i]]) l.count++;
        l.notes[arguments[i]] = [+arguments[i + 1], +arguments[i + 2], +arguments[i + 3], +arguments[i + 4]];
    }
    if (l.count > 1500 && pos) for (var k in l.notes) { var n = l.notes[k]; if (n[2] >= 0 && n[1] + n[2] < left() - 8) { delete l.notes[k]; l.count--; } }
    dirty = true;
}
function ftake(dev, reset, S, E, midi) {
    var l = frees[dev]; if (!l || +reset) l = frees[dev] = +midi ? { notes: {} } : { step: 0.1, p: [], v: [] };
    l.S = +S; l.E = +E;
    if (l.notes) for (var i = 5; i + 4 < arguments.length; i += 5) l.notes[arguments[i]] = [+arguments[i + 1], +arguments[i + 2], +arguments[i + 3], +arguments[i + 4]];
    else {
        for (var j = 5; j + 1 < arguments.length; j += 2) { l.p.push(+arguments[j]); l.v.push(+arguments[j + 1]); }
        if (l.p.length > 2000) { l.p.splice(0, l.p.length - 1600); l.v.splice(0, l.v.length - 1600); }
    }
    if (freeNow()) dirty = true;
}
function freego(origin, id, S, E) { lastJob = { S: +S, E: +E, free: +E - +S }; sel = null; dirty = true; }
function freeoff(v) { if (pos && pos.free) pos.free.off = +v === 1; dirty = true; }      // switched on a device
function freeNow() { return pos && pos.free && !pos.free.off && !sel ? pos.free : null; }       // showing time instead of bars
function mmss(s) { s = Math.round(s); return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + s % 60; }
function wselect(S, E, n) { if (!+n) { sel = null; dirty = true; } }      // cleared by a selection on a device
function wshift(origin, S, E, n) { sel = { S: +S, E: +E, n: +n, soft: 0, devs: [], shift: 1 }; dirty = true; }     // the Move control
function job(origin, id, E, n, bl) { lastJob = { S: E - n * bl, E: +E }; sel = null; dirty = true; }
function wjob(origin, id, E, n, bl) { job(origin, id, E, n, bl); }
function anything() { }                   // the rest of the bus isn't for us

function list() { var a = []; for (var k in rows) a.push(rows[k]); return a.sort(function (x, y) { return x.idx - y.idx; }); }
function anyPhase(p) { for (var k in rows) if (rows[k].phase === p) return rows[k]; return null; }
function names(f) { return list().filter(f).map(function (r) { return r.phase === 3 ? r.layer : r.name; }).join(", "); }
function plural(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }
function now() { var f = freeNow(); return f ? f.now + (Date.now() - pos.t) / 1000 : !pos ? 0 : pos.p + (pos.playing ? (Date.now() - pos.t) * pos.tempo / 60000 : 0); }
function range(S, E) { var a = Math.round(S / pos.bl) + 1, b = Math.round(E / pos.bl); return a >= b ? "Bar " + a : "Bars " + a + "\u2013" + b; }

// ---- the shared timeline: the last 16 bars and the one in progress
function span() { var f = freeNow(); return Math.max(20, Math.min(150, (now() - f.S) * 1.08)); }
function left() { return freeNow() ? now() - span() : now() + (0.6 - VIEW_BARS) * (pos ? pos.bl : 4); }
function ppb() { return freeNow() ? (LW - 2) / span() : LW / (VIEW_BARS * (pos ? pos.bl : 4)); }
function beatAt(x) { return left() + (x - LX) / ppb(); }

// ---- selecting bars and tracks (same rules as a device's own timeline, Snap included)
function snapBars(n) {
    var L = LENS, i, best = 1;
    if (!pos.snap) return n;
    if (pos.snap === 2) { for (i = 0; i < 5; i++) if (L[i] >= n) return L[i]; return 16; }
    if (pos.snap === 3) { for (i = 4; i >= 0; i--) if (L[i] <= n) return L[i]; return 1; }
    for (i = 0; i < 5; i++) if (Math.abs(L[i] - n) < Math.abs(best - n) || (Math.abs(L[i] - n) === Math.abs(best - n) && L[i] > best)) best = L[i];
    return best;
}
function fromClick(b) {                   // from the clicked bar to where a press would end
    var bl = pos.bl;
    if (b >= now()) return null;
    var S = Math.floor(b / bl + 1e-6) * bl, E = pos.E, n = Math.round((E - S) / bl);
    if (n < 1) { E = S + bl; n = 1; }
    n = snapBars(n);
    return { S: E - n * bl, E: E, n: n };
}
function fromDrag(b0, b1) {
    var bl = pos.bl, max = Math.ceil(now() / bl - 1e-6) * bl - 1e-6;
    b0 = Math.min(b0, max); b1 = Math.min(b1, max);
    var S = Math.floor(Math.min(b0, b1) / bl + 1e-6) * bl, E = Math.ceil(Math.max(b0, b1) / bl - 1e-6) * bl;
    if (E <= S) E = S + bl;
    var n = snapBars(Math.round((E - S) / bl));
    if (b1 >= b0) E = S + n * bl; else S = E - n * bl;
    return { S: S, E: E, n: n };
}
function rowAt(y) { return Math.max(0, Math.min(geo.rows.length - 1, Math.floor((y - TOP) / Math.max(1, geo.h)))); }
function withRows(s, r0, r1) {            // r0 < 0: the ruler = every track that was playing
    if (!s) return null;
    s.soft = r0 < 0 ? 1 : 0;
    s.devs = s.soft ? geo.rows.slice() : geo.rows.slice(Math.min(r0, r1), Math.max(r0, r1) + 1);
    return s;
}
function pick(s) {                        // tell the devices: any CAPTURE button takes the selection
    sel = s; dirty = true;
    if (s) messnamed.apply(null, [BUS, "wselect", s.S, s.E, s.n, s.soft].concat(s.devs)); else messnamed(BUS, "wselect", 0, 0, 0, 0);
}

// what the big line says
function view() {
    if (!pos) return { big: "Listening for devices", sub: "", btn: "CAPTURE" };
    var cap = "CAPTURE " + pos.bars, w = anyPhase(2), t = Date.now();
    if (w) return { big: "Saving" + ["", ".", "..", "..."][Math.floor(t / 350) % 4], sub: names(function (r) { return r.phase === 2; }), btn: "SAVING\u2026", hot: 1 };
    w = anyPhase(1);
    if (w) {
        var left = Math.max(0, w.E - now()), beats = Math.max(1, Math.ceil(left - 1e-3)), txt = beats <= pos.bl ? plural(beats, "beat") : plural(Math.ceil(left / pos.bl - 1e-3), "bar");
        return { big: "Waiting \u00b7 " + txt, sub: range(w.E - w.bars * pos.bl, w.E) + "  \u00b7  press again: now  \u00b7  double: cancel", btn: "WAIT \u00b7 " + txt.split(" ")[0], hot: 1 };
    }
    var got = names(function (r) { return r.phase === 3; });
    if (got) { w = anyPhase(3); return { big: "\u2713 Captured " + (lastJob && lastJob.free ? "free take " + mmss(lastJob.free) : plural(w.bars, "bar")), sub: "\u2192 " + got, btn: "\u2713 DONE", hot: 1 }; }
    if (say && t - say.t < 4000 && say.kind !== "captured") {
        var un = say.kind === "undone" ? list().filter(function (r) { return r.phase === 4; }) : [];
        return { big: say.text, sub: un.length > 1 ? "Removed the clips from " + un.map(function (r) { return r.name; }).join(", ") : say.sub, btn: cap };
    }
    if (sel && sel.shift) {
        var ago = Math.round((pos.E - sel.E) / pos.bl), who = pos.link === 3 ? "every track that was playing" : names(takes);
        return { big: plural(sel.n, "bar") + "  " + range(sel.S, sel.E).replace(/^Bars? /, ""), sub: (ago > 0 ? plural(ago, "bar") + " earlier" : "Moved") + (who ? "  \u00b7  " + who : ""), btn: "CAPTURE " + sel.n, pick: 1 };
    }
    if (sel) return { big: "Selection \u00b7 " + plural(sel.n, "bar"), sub: range(sel.S, sel.E) + "  \u00b7  " + (sel.soft ? "every track that was playing" : names(function (r) { return sel.devs.indexOf(r.dev) >= 0; })), btn: "CAPTURE SEL", pick: 1 };
    var on = names(function (r) { return r.playing && !r.dim; });
    var fr = freeNow();
    if (fr) return { big: "Free take  " + mmss(Math.max(1, fr.E - fr.S)), sub: fr.who + "  \u00b7  click here for bars", btn: "CAPTURE " + mmss(Math.max(1, fr.E - fr.S)) };
    if (!pos.playing) return { big: "Stopped", sub: pos.free ? "Click here for the free take" : on ? "Heard: " + on : "Start playback, then play something", btn: cap };
    return { big: plural(pos.bars, "bar") + "  " + range(pos.S, pos.E).replace(/^Bars? /, ""), sub: on ? "Playing: " + on : "Nobody playing yet", btn: cap };
}

// would a press take from this track? (Auto: judged afterwards, so for bars gone by it could be any of them)
function takes(r) { return pos.link === 0 ? r.dev === host : !r.dim; }
function tc(n, d) { try { var c = max.getcolor(n); if (c && c.length >= 3) return [c[0], c[1], c[2], c.length > 3 ? c[3] : 1]; } catch (e) { } return d; }
var theme = null, themeT = 0;
function colors() {
    if (theme && Date.now() - themeT < 1000) return theme;
    themeT = Date.now();
    return (theme = { bg: tc("live_lcd_bg", [0.1, 0.1, 0.11, 1]), text: tc("live_lcd_title", [0.86, 0.87, 0.88, 1]), acc: tc("live_control_selection", [1, 0.63, 0.2, 1]),
                     wave: tc("live_lcd_control_fg", [0.7, 0.72, 0.74, 1]), alt: tc("live_lcd_control_fg_alt", [0.4, 0.65, 1, 1]) });
}
function paint() {
    lastDraw = Date.now(); dirty = false;
    var g = mgraphics, C = colors(), v = view(); hits = [];
    var col = function (c, a) { g.set_source_rgba(c[0], c[1], c[2], a === undefined ? 1 : a); };
    var fit = function (s, w) { if (g.text_measure(s)[0] <= w) return s; while (s.length > 1 && g.text_measure(s + "\u2026")[0] > w) s = s.slice(0, -1); return s + "\u2026"; };
    var text = function (s, x, y, size, c, a, font) { g.select_font_face(font || FONT); g.set_font_size(size); col(c, a); g.move_to(x, y); g.show_text(s); };
    var center = function (s, x, w, y, size, c, a, font) { g.select_font_face(font || FONT); g.set_font_size(size); text(s, x + (w - g.text_measure(s)[0]) / 2, y, size, c, a, font); };
    col(C.bg); g.rectangle(0, 0, W, H); g.fill();
    // readout
    g.select_font_face(BOLD); g.set_font_size(26); text(fit(v.big, W - 28), 14, 36, 26, v.hot ? C.acc : v.pick ? C.alt : C.text, 1, BOLD);
    g.select_font_face(FONT); g.set_font_size(12); text(fit(v.sub, W - 28), 14, 56, 12, C.text, 0.7);
    // tracks
    var L = list(), bot = H - 56 - RULER, rh = Math.min(Math.max(44, H / 5), (bot - TOP) / Math.max(1, L.length)), i;
    geo.rows = L.map(function (r) { return r.dev; }); geo.h = rh; geo.bottom = TOP + rh * L.length;
    if (!L.length) text("No Capture devices answering yet", 14, TOP + 18, 12, C.text, 0.5);
    var bl = pos ? pos.bl : 4, x0 = left(), k = ppb(), X = function (b) { return LX + (b - x0) * k; };
    var clip = function (b) { return Math.max(LX, Math.min(LX + LW, X(b))); };
    for (i = 0; i < L.length; i++) paintRow(g, C, L[i], i, TOP + i * rh, rh, X, clip, col, text, fit);
    if (freeNow() && L.length) {
        var ge = geo.bottom, t1 = now(), sp = span(), st = sp > 90 ? 30 : sp > 40 ? 10 : 5, s; g.set_line_width(1);
        for (s = st; s < sp; s += st) { var tx = Math.round(X(t1 - s)) + 0.5; g.move_to(tx, TOP); g.line_to(tx, ge + 3); }
        col(C.text, 0.13); g.stroke();
        g.select_font_face(FONT); g.set_font_size(9); col(C.text, 0.5);
        for (s = st; s < sp; s += st) { g.move_to(X(t1 - s) + 3, ge + 11); g.show_text("-" + mmss(s)); }
        col(C.text, 0.4); g.move_to(X(t1), TOP - 2); g.line_to(X(t1), ge); g.stroke();
    } else if (pos && L.length) {
        // bar lines through all lanes, numbers on the ruler
        var gb = geo.bottom, b, any = false, step = k * bl > 22 ? 1 : 2; g.set_line_width(1);
        for (b = Math.ceil(x0 / bl); b * bl < x0 + LW / k; b++) { var gx = Math.round(X(b * bl)) + 0.5; g.move_to(gx, TOP); g.line_to(gx, gb + 3); any = true; }
        if (any) { col(C.text, 0.13); g.stroke(); }
        g.select_font_face(FONT); g.set_font_size(9); col(C.text, 0.5);
        for (b = Math.ceil(x0 / bl); b * bl < x0 + LW / k; b++) if (b >= 0 && b % step === 0 && X(b * bl) < LX + LW - 10) { g.move_to(X(b * bl) + 3, gb + 11); g.show_text(String(b + 1)); }
        if (sel) { col(C.alt); g.rectangle(clip(sel.S), gb, clip(sel.E) - clip(sel.S), 2); g.fill(); }
        // now, and the line a press would end on (dashed: it waits for it)
        var nx = X(now()), w1 = anyPhase(1), ex = sel ? null : clip(w1 ? w1.E : pos.E);
        if (ex !== null) { col(C.acc); g.set_line_width(1.5); if ((w1 ? w1.E : pos.E) <= now() + 1e-6) { g.move_to(ex, TOP); g.line_to(ex, gb); } else for (var y = TOP; y < gb; y += 6) { g.move_to(ex, y); g.line_to(ex, Math.min(gb, y + 3)); } g.stroke(); }
        col(C.text, pos.playing ? 0.95 : 0.4); g.set_line_width(pos.playing ? 2 : 1); g.move_to(nx, TOP - 2); g.line_to(nx, gb); g.stroke();
    }
    // lengths, undo, capture
    var by = H - 42, bh = 30, bars = pos && !freeNow() ? pos.bars : 0;
    for (var q = 0; q < LENS.length; q++) {
        var bx = 14 + q * 34, on = sel ? sel.shift && LENS[q] === sel.n : LENS[q] === bars;
        col(on ? C.acc : C.text, on ? 1 : 0.12); g.rectangle(bx, by, 32, bh); g.fill();
        center(String(LENS[q]), bx, 32, by + 20, 13, on ? C.bg : C.text, 1);
        hits.push([bx, by, 32, bh, "len", LENS[q]]);
    }
    col(C.text, 0.12); g.rectangle(194, by, 60, bh); g.fill(); center("Undo", 194, 60, by + 19.5, 12, C.text, 0.9); hits.push([194, by, 60, bh, "undo", 1]);
    var held = Date.now() - pressT < 150;
    col(v.pick ? C.alt : C.acc, held ? 0.7 : 1); g.rectangle_rounded(264, by, W - 278, bh, 14, 14); g.fill(); center(v.btn, 264, W - 278, by + 20, 13.5, C.bg, 1, BOLD); hits.push([264, by, W - 278, bh, "cap", 1]);
    if (pos) { g.select_font_face(FONT); g.set_font_size(10); var ln = pos.link === 0 ? "Link off: this device only" : "Link: " + LINKS[pos.link]; text(ln, W - 14 - g.text_measure(ln)[0], 14, 10, C.text, 0.45); }
}
// one track: name and state on the left, what it played on the right
function paintRow(g, C, r, i, y, rh, X, clip, col, text, fit) {
    var live = r.playing && !r.dim && !(pos && pos.link === 0 && r.dev !== host), a = r.dim ? 0.35 : 1, busy = r.phase === 1 || r.phase === 2 || r.phase === 3;
    var picked = sel && (sel.shift ? pos && takes(r) : sel.devs.indexOf(r.dev) >= 0), t = y + 1, h = rh - 3, mid = t + h / 2, S = null, E = null, c = C.acc;
    if (busy) { col(C.acc, 0.16); g.rectangle(6, t, LX - 12, h); g.fill(); }
    col(C.text, 0.045); g.rectangle(LX, t, LW, h); g.fill();
    // what a press would take from this track (or the selection, or the capture being made)
    var fr = freeNow(), l = (fr ? frees : lanes)[r.dev];
    if (fr) { if (busy && lastJob && lastJob.free) { S = lastJob.S; E = lastJob.E; } else if (takes(r) && l && l.E > fr.S) { S = fr.S; E = fr.E; } }
    else if (busy && lastJob && !lastJob.free) { S = lastJob.S; E = lastJob.E; }
    else if (sel) { if (picked) { S = sel.S; E = sel.E; c = C.alt; } }
    else if (pos && (pos.link === 1 ? !r.dim : pos.link === 2 ? !r.dim : live)) { S = pos.S; E = pos.E; }
    if (!fr && pos && pos.link === 0 && r.dev === host && !sel && !busy) { S = pos.S; E = pos.E; }
    if (S !== null) { col(c, r.phase === 3 ? 0.38 : r.phase === 1 ? 0.18 + 0.08 * Math.sin(Date.now() / 150) : picked ? 0.28 : 0.17); g.rectangle(clip(S), t, clip(E) - clip(S), h); g.fill(); }
    if (!fr && hover && !drag && hover.row === i && pos) { var hv = fromClick(hover.b); if (hv) { col(C.text, 0.07); g.rectangle(clip(hv.S), t, clip(hv.E) - clip(hv.S), h); g.fill(); } }
    var inside = function (b) { return S !== null && b >= S && b < E; };
    if (l && l.p) {
        // levels, 100 ms each, combined into 2-pixel columns; inside the region bright, outside dim
        var PX = 2, nc = Math.ceil(LW / PX), v = new Float32Array(nc), into = new Uint8Array(nc), kx = ppb() / PX;
        for (var j = l.p.length - 1; j >= 0; j--) {
            // each level lasts until the next one; a hole of up to 2 beats is Live pausing to place a clip
            var gap = j + 1 < l.p.length ? l.p[j + 1] - l.p[j] : 0, ci = Math.floor((X(l.p[j]) - LX) / PX), wd = Math.max(1, Math.ceil((gap > l.step && gap < 2 ? gap : l.step) * kx));
            if (ci >= nc || ci + wd < 0) continue;
            var amp = Math.min(1, Math.sqrt(3 * Math.pow(10, l.v[j] / 20)) * 1.1), inn = inside(l.p[j]) ? 1 : 0;
            for (var m = Math.max(0, ci); m < Math.min(nc, ci + wd); m++) { if (amp > v[m]) v[m] = amp; if (inn) into[m] = 1; }
        }
        for (var pass = 0; pass < 2; pass++) {
            var any = false;
            for (var q = 0; q < nc; q++) if (into[q] === pass && v[q] > 0.02) { var hh = Math.max(1, v[q] * (h - 2)); g.rectangle(LX + q * PX, mid - hh / 2, PX, hh); any = true; }
            if (any) { col(C.wave, (pass ? 1 : 0.42) * a); g.fill(); }
        }
    } else if (l && l.notes) {
        var vis = [], lo = 128, hi = -1, x0 = left(), id, n;
        for (id in l.notes) { n = l.notes[id]; var e = n[2] < 0 ? Math.max(n[1], now()) : n[1] + n[2]; if (e < x0) continue; vis.push([n[1], e, n[0]]); if (n[0] < lo) lo = n[0]; if (n[0] > hi) hi = n[0]; }
        if (hi - lo < 11) { var ce = (hi + lo) / 2; lo = ce - 5.5; hi = ce + 5.5; }
        var ph = (h - 4) / (hi - lo + 1), nh = Math.max(1.5, Math.min(4, ph));
        for (var pass2 = 0; pass2 < 2; pass2++) {
            var any2 = false;
            for (var z = 0; z < vis.length; z++) if ((inside(vis[z][0] + 0.125) ? 1 : 0) === pass2) { var ax = clip(vis[z][0]); g.rectangle(ax, t + 2 + (hi - vis[z][2]) * ph, Math.max(1.5, clip(vis[z][1]) - ax), nh); any2 = true; }
            if (any2) { col(pass2 ? c : C.wave, (pass2 ? 1 : 0.5) * a); g.fill(); }
        }
    }
    // name, state, and the level right now
    var st = r.phase === 1 ? "waiting" : r.phase === 2 ? "saving" : r.phase === 3 ? "\u2192 " + r.layer : r.phase === 4 ? "undone" : r.phase === 5 ? "not captured" : r.dim ? "not selected" : r.playing ? "playing" : "quiet";
    var hot = r.phase === 3 || live, two = rh >= 28, tall = Math.max(0, Math.min(1, (r.level + 60) / 60)) * h;
    col(live ? C.acc : C.text, live ? 0.9 : 0.35 * a); g.rectangle(LX - 5, t + h - tall, 3, tall); g.fill();
    col(live ? C.acc : C.text, live ? 1 : 0.25 * a); g.ellipse(14, mid - (two ? 10 : 4), 7, 7); g.fill();
    g.select_font_face(FONT); g.set_font_size(12.5);
    var nm = !two && r.phase ? st : r.name; text(fit(nm, LX - 40), 27, mid + (two ? -2 : 4), 12.5, C.text, live ? 1 : 0.7 * a);
    if (two) { g.set_font_size(10); text(fit(st, LX - 40), 27, mid + 11, 10, hot ? C.acc : C.text, hot ? 1 : 0.5 * a); }
    hits.push([0, y, LX - 6, rh, "sel", r.dev]);
}

function zone(x, y) {                     // -1: ruler, 0..: a lane, null: elsewhere
    if (!pos || freeNow() || !geo.rows.length || x < LX || x > LX + LW || y < TOP - 4 || y >= geo.bottom + RULER) return null;
    return y >= geo.bottom ? -1 : rowAt(y);
}
function onidle(x, y) {
    var z = zone(x, y), o = hover, b = z === null ? 0 : beatAt(x);
    hover = z === null || z < 0 ? null : { row: z, b: b };
    if (!!o !== !!hover || (hover && (o.row !== z || Math.floor(o.b / pos.bl) !== Math.floor(b / pos.bl)))) dirty = true;
}
function onidleout() { if (hover) { hover = null; dirty = true; } }
function ondrag(x, y, but) {
    if (!drag) return;
    if (Math.abs(x - drag.x) > 4 || (drag.row >= 0 && rowAt(y) !== drag.row)) drag.moved = true;
    if (drag.moved && pos) { sel = withRows(fromDrag(drag.b, beatAt(Math.max(LX, x))), drag.row, drag.row < 0 ? -1 : rowAt(y)); dirty = true; }
    if (!+but) { var d = drag; drag = null; if (d.moved) pick(sel); }     // released
}
function onclick(x, y) {
    if (y < 62 && pos && pos.free && !sel) { messnamed(BUS, "freeoff", pos.free.off ? 0 : 1); pos.free.off = !pos.free.off; dirty = true; mgraphics.redraw(); return; }
    var z = zone(x, y);
    if (z !== null) {
        var b = beatAt(x);
        drag = { x: x, b: b, row: z, moved: false };
        if (sel && !sel.shift && b >= sel.S && b < sel.E && (z < 0 ? sel.soft : sel.devs.indexOf(geo.rows[z]) >= 0)) return;    // keep it: this may be a double click
        pick(withRows(fromClick(b), z, z));
        mgraphics.redraw(); return;
    }
    for (var i = hits.length - 1; i >= 0; i--) {
        var h = hits[i]; if (x < h[0] || y < h[1] || x >= h[0] + h[2] || y >= h[1] + h[3]) continue;
        if (h[4] === "sel") messnamed(BUS, "wsel", h[5]); else { if (h[4] === "cap") pressT = Date.now(); messnamed(BUS, "wcmd", host, h[4], h[5]); }
        dirty = true; mgraphics.redraw(); return;
    }
}
// the second click of a double click is CAPTURE's double-tap (the device ignores a repeat of the same press)
function ondblclick(x, y) {
    if (zone(x, y) !== null) { drag = null; if (sel) messnamed(BUS, "wcmd", host, "capsel", 1); return; }   // on a lane: capture the selection
    var h = hits[hits.length - 1]; if (h && h[4] === "cap" && x >= h[0] && y >= h[1] && y < h[1] + h[3]) onclick(x, y);
}
