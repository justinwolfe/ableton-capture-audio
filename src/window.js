// The floating window: one for the whole set. It lives in a subpatcher of every device; opening it on one
// device closes it on the others. It listens to the same bus the devices use and only draws what they say:
//   row  <device> <name> <kind> <index> <playing> <level dB> <phase> <E> <bars> <dim> <layer>    every device
//   wpos <host> <pos> <tempo> <playing> <beats per bar> <bars> <S> <E> <link>                    the host device
//   wsay <host> <kind> <text> <sub>                                                              one-off results
// and it answers with   wcmd <host> <cap|undo|len> <value>   and   wsel <device>.
// phase: 0 idle, 1 waiting for a bar line, 2 saving, 3 captured, 4 undone, 5 failed.
mgraphics.init(); mgraphics.relative_coords = 0; mgraphics.autofill = 0;
var JSTHIS = this;
autowatch = 0; inlets = 1; outlets = 1;
var BUS = "capaudio_bus", W = 380, H = 300, LENS = [1, 2, 4, 8, 16], LINKS = ["Link off", "All", "Sel", "Auto"];
var host = "", isOpen = false, rows = {}, pos = null, say = null, task = null, lastTick = 0, lastDraw = 0, dirty = true, hits = [], pressT = 0;
var FONT = "Ableton Sans Medium", BOLD = "Ableton Sans Bold";

function winstate(v, h) {
    isOpen = +v === 1; if (h) host = h;
    rows = {}; pos = null; say = null; dirty = true; lastTick = 0;
    if (isOpen && !task) { task = new Task(tick, JSTHIS); task.interval = 50; task.repeat(); }
    if (!isOpen && task) { task.cancel(); task = null; }
    mgraphics.redraw();
}
function tick() {
    var now = Date.now();
    if (lastTick && now - lastTick > 1500) for (var k in rows) rows[k].t = now;     // Live froze: nobody could report
    lastTick = now;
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
function wpos(h, p, tempo, playing, bl, bars, S, E, link) {
    if (h !== host) return;
    var o = pos;
    pos = { t: Date.now(), p: +p, tempo: +tempo, playing: +playing === 1, bl: +bl || 4, bars: +bars, S: +S, E: +E, link: +link };
    if (!o || o.playing !== pos.playing || o.bars !== pos.bars || o.link !== pos.link || o.E !== pos.E) dirty = true;
}
function wsay(h, kind, text, sub) { if (h === host) { say = { t: Date.now(), kind: String(kind), text: String(text), sub: String(sub) }; dirty = true; } }
function anything() { }                   // the rest of the bus isn't for us

function list() { var a = []; for (var k in rows) a.push(rows[k]); return a.sort(function (x, y) { return x.idx - y.idx; }); }
function anyPhase(p) { for (var k in rows) if (rows[k].phase === p) return rows[k]; return null; }
function names(f) { return list().filter(f).map(function (r) { return r.phase === 3 ? r.layer : r.name; }).join(", "); }
function plural(n, w) { return n + " " + w + (n === 1 ? "" : "s"); }
function now() { return !pos ? 0 : pos.p + (pos.playing ? (Date.now() - pos.t) * pos.tempo / 60000 : 0); }
function range(S, E) { var a = Math.round(S / pos.bl) + 1, b = Math.round(E / pos.bl); return a >= b ? "Bar " + a : "Bars " + a + "\u2013" + b; }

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
    if (got) { w = anyPhase(3); return { big: "\u2713 Captured " + plural(w.bars, "bar"), sub: "\u2192 " + got, btn: "\u2713 DONE", hot: 1 }; }
    if (say && t - say.t < 4000 && say.kind !== "captured") return { big: say.text, sub: say.sub, btn: cap };
    var on = names(function (r) { return r.playing && !r.dim; });
    if (!pos.playing) return { big: "Stopped", sub: on ? "Heard: " + on : "Start playback, then play something", btn: cap };
    return { big: plural(pos.bars, "bar") + "  " + range(pos.S, pos.E).replace(/^Bars? /, ""), sub: on ? "Playing: " + on : "Nobody playing yet", btn: cap };
}

function tc(n, d) { try { var c = max.getcolor(n); if (c && c.length >= 3) return [c[0], c[1], c[2], c.length > 3 ? c[3] : 1]; } catch (e) { } return d; }
var theme = null, themeT = 0;
function colors() {
    if (theme && Date.now() - themeT < 1000) return theme;
    themeT = Date.now();
    return (theme = { bg: tc("live_lcd_bg", [0.1, 0.1, 0.11, 1]), text: tc("live_lcd_title", [0.86, 0.87, 0.88, 1]), acc: tc("live_control_selection", [1, 0.63, 0.2, 1]) });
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
    g.select_font_face(BOLD); g.set_font_size(26); text(fit(v.big, W - 28), 14, 36, 26, v.hot ? C.acc : C.text, 1, BOLD);
    g.select_font_face(FONT); g.set_font_size(12); text(fit(v.sub, W - 28), 14, 56, 12, C.text, 0.7);
    // tracks
    var L = list(), top = 72, bot = H - 58, rh = Math.min(28, (bot - top) / Math.max(1, L.length));
    if (!L.length) text("No Capture devices answering yet", 14, top + 18, 12, C.text, 0.5);
    for (var i = 0; i < L.length; i++) {
        var r = L[i], y = top + i * rh, a = r.dim ? 0.35 : 1, live = r.playing && !r.dim;
        if (r.phase === 1 || r.phase === 2 || r.phase === 3) { col(C.acc, r.phase === 3 ? 0.30 : 0.16); g.rectangle(6, y + 1, W - 12, rh - 2); g.fill(); }
        col(live ? C.acc : C.text, live ? 1 : 0.25 * a); g.ellipse(14, y + rh / 2 - 4, 8, 8); g.fill();
        g.select_font_face(FONT); g.set_font_size(13); text(fit(r.name, 120), 30, y + rh / 2 + 4.5, 13, C.text, live ? 1 : 0.65 * a);
        // level: -60..0 dB; keyboards light up while notes are held
        var x0 = 158, lw = 120, l = Math.max(0, Math.min(1, (r.level + 60) / 60));
        col(C.text, 0.10); g.rectangle(x0, y + rh / 2 - 2.5, lw, 5); g.fill();
        col(live ? C.acc : C.text, live ? 0.9 : 0.35 * a); g.rectangle(x0, y + rh / 2 - 2.5, lw * l, 5); g.fill();
        var s = r.phase === 1 ? "waiting" : r.phase === 2 ? "saving" : r.phase === 3 ? "\u2192 " + r.layer : r.phase === 4 ? "undone" : r.phase === 5 ? "not captured" : r.dim ? "not selected" : r.playing ? "playing" : "quiet";
        g.set_font_size(11); s = fit(s, W - 290 - 10); text(s, 290, y + rh / 2 + 4, 11, r.phase === 3 || live ? C.acc : C.text, r.phase === 3 || live ? 1 : 0.5 * a);
        hits.push([0, y, W, rh, "sel", r.dev]);
    }
    // lengths, undo, capture
    var by = H - 44, bh = 30, bars = pos ? pos.bars : 0;
    for (var k = 0; k < LENS.length; k++) {
        var bx = 14 + k * 32, sel = LENS[k] === bars;
        col(sel ? C.acc : C.text, sel ? 1 : 0.12); g.rectangle(bx, by, 30, bh); g.fill();
        center(String(LENS[k]), bx, 30, by + 20, 13, sel ? C.bg : C.text, 1);
        hits.push([bx, by, 30, bh, "len", LENS[k]]);
    }
    col(C.text, 0.12); g.rectangle(182, by, 52, bh); g.fill(); center("Undo", 182, 52, by + 19.5, 12, C.text, 0.9); hits.push([182, by, 52, bh, "undo", 1]);
    var held = Date.now() - pressT < 150;
    col(C.acc, held ? 0.7 : 1); g.rectangle_rounded(242, by, W - 256, bh, 14, 14); g.fill(); center(v.btn, 242, W - 256, by + 20, 13.5, C.bg, 1, BOLD); hits.push([242, by, W - 256, bh, "cap", 1]);
    if (pos) { g.select_font_face(FONT); g.set_font_size(10); var ln = pos.link === 0 ? "Link off: this device only" : "Link: " + LINKS[pos.link]; text(ln, W - 14 - g.text_measure(ln)[0], 14, 10, C.text, 0.45); }
}
function onclick(x, y) {
    for (var i = hits.length - 1; i >= 0; i--) {
        var h = hits[i]; if (x < h[0] || y < h[1] || x >= h[0] + h[2] || y >= h[1] + h[3]) continue;
        if (h[4] === "sel") messnamed(BUS, "wsel", h[5]); else { if (h[4] === "cap") pressT = Date.now(); messnamed(BUS, "wcmd", host, h[4], h[5]); }
        dirty = true; mgraphics.redraw(); return;
    }
}
// the second click of a double click is CAPTURE's double-tap (the device ignores a repeat of the same press)
function ondblclick(x, y) { var h = hits[hits.length - 1]; if (h && h[4] === "cap" && x >= h[0] && y >= h[1] && y < h[1] + h[3]) onclick(x, y); }
