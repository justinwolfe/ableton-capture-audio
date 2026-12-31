#!/usr/bin/env python3
"""Build the devices from capture_audio.js:
    python3 build.py "Capture Audio.amxd"           Max for Live audio effect
    python3 build.py --midi "Capture Notes.amxd"    Max for Live MIDI effect (same script, MIDI mode)"""
import json, struct, sys, os

HERE = os.path.dirname(os.path.abspath(__file__))
MIDI = "--midi" in sys.argv
ARGS = [a for a in sys.argv[1:] if a != "--midi"]
code = open(os.path.join(HERE, "capture_audio.js")).read()
if MIDI:
    code = 'var MODE = "midi";\n' + code

boxes, lines = [], []
_n = [0]


def box(boxtext=None, maxclass="newobj", rect=(0, 0, 100, 22), inl=1, outl=0, outtypes=None, **extra):
    _n[0] += 1
    bid = "obj-%d" % _n[0]
    b = {"id": bid, "maxclass": maxclass, "numinlets": inl, "numoutlets": outl,
         "patching_rect": [float(x) for x in rect]}
    if outl:
        b["outlettype"] = outtypes or [""] * outl
    if boxtext is not None:
        b["text"] = boxtext
    b.update(extra)
    boxes.append({"box": b})
    return bid


def wire(a, ao, b, bi):
    lines.append({"patchline": {"source": [a, ao], "destination": [b, bi]}})


def pres(r):
    return {"presentation": 1, "presentation_rect": [float(x) for x in r]}


def param(longname, shortname, ptype, enum=None, mmin=None, mmax=None, initial=None, unitstyle=None, info=""):
    v = {"parameter_longname": longname, "parameter_shortname": shortname, "parameter_type": ptype,
         "parameter_modmode": 0, "parameter_info": info}
    if enum is not None:
        v["parameter_enum"] = enum
        v["parameter_mmax"] = len(enum) - 1
    if mmin is not None:
        v["parameter_mmin"] = mmin
    if mmax is not None:
        v["parameter_mmax"] = mmax
    if initial is not None:
        v["parameter_initial"] = [initial]
        v["parameter_initial_enable"] = 1
    if unitstyle is not None:
        v["parameter_unitstyle"] = unitstyle
    return {"parameter_enable": 1, "saved_attribute_attributes": {"valueof": v}, "varname": longname}


# ---------------------------------------------------------------- DSP
if MIDI:
    # MIDI effect: notes pass straight through; the ring only records the beat clock (audio channels silent)
    mi = box("midiin", rect=(20, 20, 50, 22), inl=1, outl=1, outtypes=["int"])
    mo = box("midiout", rect=(20, 400, 55, 22), inl=1, outl=0)
    wire(mi, 0, mo, 0)
    pmb = box("prepend mb", rect=(80, 50, 70, 22), inl=1, outl=1)
    # each byte goes to the script with the beat position at the moment it arrived (read here, not in the
    # script, which has to wait while Live is busy). Right to left: read the clock first, then send both.
    tib = box("t i b", rect=(80, 0, 40, 22), inl=1, outl=2, outtypes=["int", "bang"])
    now_ = box("snapshot~", rect=(160, 20, 65, 22), inl=2, outl=1, outtypes=["float"])
    pkb = box("pack i f f", rect=(80, 25, 60, 22), inl=3, outl=1)
    # and where the ring is recording: a clock that keeps running while the transport is stopped
    nrec = box("snapshot~", rect=(230, 20, 65, 22), inl=2, outl=1, outtypes=["float"])
    wire(tib, 1, nrec, 0)
    wire(nrec, 0, pkb, 2)
    wire(mi, 0, tib, 0)
    wire(tib, 1, now_, 0)
    wire(now_, 0, pkb, 1)
    wire(tib, 0, pkb, 0)
    wire(pkb, 0, pmb, 0)
    zero = box("sig~ 0.", rect=(20, 250, 50, 22), inl=1, outl=1, outtypes=["signal"])
    pin = None
else:
    pin = box("plugin~ 1 2", rect=(20, 20, 60, 22), inl=2, outl=2, outtypes=["signal", "signal"])
    pout = box("plugout~ 1 2", rect=(20, 400, 60, 22), inl=2, outl=2, outtypes=["signal", "signal"])
    gl = box("*~ 1.", rect=(20, 360, 40, 22), inl=2, outl=1, outtypes=["signal"])
    gr = box("*~ 1.", rect=(70, 360, 40, 22), inl=2, outl=1, outtypes=["signal"])
    wire(pin, 0, gl, 0)
    wire(pin, 1, gr, 0)
    wire(gl, 0, pout, 0)
    wire(gr, 0, pout, 1)
    gpk = box("pack f 30", rect=(20, 300, 60, 22), inl=2, outl=1)
    gln = box("line~", rect=(20, 330, 40, 22), inl=2, outl=2, outtypes=["signal", "bang"])
    wire(gpk, 0, gln, 0)
    wire(gln, 0, gl, 1)
    wire(gln, 0, gr, 1)

pph = box("plugphasor~", rect=(200, 20, 80, 22), inl=1, outl=2, outtypes=["signal", ""])
met = box("metro 10 @active 1", rect=(320, 20, 110, 22), inl=2, outl=1, outtypes=["bang"])
psy = box("plugsync~", rect=(320, 50, 110, 22), inl=1, outl=9,
          outtypes=["int", "int", "int", "float", "list", "float", "float", "int", "int"])
wire(met, 0, psy, 0)
sig = box("sig~", rect=(380, 80, 40, 22), inl=1, outl=1, outtypes=["signal"])
wire(psy, 6, sig, 0)
# beatpos = (round(coarse - phase) mod 64) + phase
sub = box("-~", rect=(300, 110, 40, 22), inl=2, outl=1, outtypes=["signal"])
wire(sig, 0, sub, 0)
wire(pph, 0, sub, 1)
add5 = box("+~ 0.5", rect=(300, 140, 50, 22), inl=2, outl=1, outtypes=["signal"])
wire(sub, 0, add5, 0)
trn = box("trunc~", rect=(300, 170, 50, 22), inl=1, outl=1, outtypes=["signal"])
wire(add5, 0, trn, 0)
md = box("%~ 64.", rect=(300, 200, 50, 22), inl=2, outl=1, outtypes=["signal"])
wire(trn, 0, md, 0)
addp = box("+~", rect=(300, 230, 40, 22), inl=2, outl=1, outtypes=["signal"])
wire(md, 0, addp, 0)
wire(pph, 0, addp, 1)

rec = box("record~ ---capring 3 @loop 1", rect=(120, 280, 180, 22), inl=5, outl=1, outtypes=["signal"])
if MIDI:
    wire(zero, 0, rec, 0)
    wire(zero, 0, rec, 1)
else:
    wire(pin, 0, rec, 0)
    wire(pin, 1, rec, 1)
    # input loudness every 100 ms, for Link: Auto's learned noise floor
    avl = box("average~ 4800 rms", rect=(700, 200, 110, 22), inl=1, outl=1, outtypes=["signal"])
    avr = box("average~ 4800 rms", rect=(820, 200, 110, 22), inl=1, outl=1, outtypes=["signal"])
    mxl = box("maximum~", rect=(700, 230, 70, 22), inl=2, outl=1, outtypes=["signal"])
    lsn = box("snapshot~ 100", rect=(700, 260, 90, 22), inl=2, outl=1, outtypes=["float"])
    plv = box("prepend lev", rect=(700, 290, 80, 22), inl=1, outl=1)
    wire(pin, 0, avl, 0)
    wire(pin, 1, avr, 0)
    wire(avl, 0, mxl, 0)
    wire(avr, 0, mxl, 1)
    wire(mxl, 0, lsn, 0)
    wire(lsn, 0, plv, 0)
wire(addp, 0, rec, 2)
if MIDI:
    wire(addp, 0, now_, 0)
    wire(rec, 0, nrec, 0)
ring = box("buffer~ ---capring 2000 3", rect=(460, 300, 160, 22), inl=1, outl=2, outtypes=["float", "bang"])
calb = box("buffer~ ---capcal 100 2", rect=(460, 360, 160, 22), inl=1, outl=2, outtypes=["float", "bang"])
outb = box("buffer~ ---capout 100 2", rect=(460, 330, 160, 22), inl=1, outl=2, outtypes=["float", "bang"])
snap = box("snapshot~", rect=(120, 320, 70, 22), inl=2, outl=1, outtypes=["float"])
wire(rec, 0, snap, 0)

# ---------------------------------------------------------------- control
# The core script runs inside a v8ui, which also draws the timeline display.
# Layout: 460 x 169, 8 px outer margins, whole-pixel rects, Ableton Sans, theme colours.
FONT = "Ableton Sans Medium"
DISP = (104, 8, 348, 128)
v8 = box(None, maxclass="v8ui", rect=(120, 420, 348, 128), inl=1, outl=2,
         filename="none", parameter_enable=0, border=0,
         textfile={"text": code, "filename": "none", "flags": 0, "embed": 1, "autowatch": 0},
         **pres(DISP))
phead = box("prepend head", rect=(120, 350, 90, 22), inl=1, outl=1)
wire(snap, 0, phead, 0)
wire(phead, 0, v8, 0)
wire(v8, 1, snap, 0)

rt = box("route status ring out rec gain barsparam linkparam cal latparam captext tp wtp wpc", rect=(120, 560, 420, 22), inl=1, outl=14)
tpat = box("thispatcher", rect=(560, 600, 80, 22), inl=1, outl=2, outtypes=["", ""])
wire(rt, 10, tpat, 0)
wire(v8, 0, rt, 0)
wire(rt, 1, ring, 0)
wire(rt, 2, outb, 0)
wire(rt, 3, rec, 0)
if not MIDI:
    wire(rt, 4, gpk, 0)
wire(rt, 7, calb, 0)

thisdev = box("live.thisdevice", rect=(500, 20, 90, 22), inl=1, outl=3, outtypes=["bang", "int", "int"])
tbb = box("t b b", rect=(500, 50, 40, 22), inl=1, outl=2, outtypes=["bang", "bang"])
wire(thisdev, 0, tbb, 0)
dsp = box("dspstate~", rect=(560, 80, 70, 22), inl=1, outl=4, outtypes=["int", "float", "int", "int"])
wire(tbb, 1, dsp, 0)
psr = box("prepend samplerate", rect=(560, 110, 120, 22), inl=1, outl=1)
wire(dsp, 1, psr, 0)
wire(psr, 0, v8, 0)
rdy = box("prepend ready", rect=(500, 140, 90, 22), inl=1, outl=1)
wire(thisdev, 0, rdy, 0)
wire(rdy, 0, v8, 0)
pen = box("prepend enabled", rect=(600, 140, 100, 22), inl=1, outl=1)
wire(thisdev, 1, pen, 0)
wire(pen, 0, v8, 0)
if MIDI:
    wire(pmb, 0, v8, 0)
else:
    wire(plv, 0, v8, 0)
rbus = box("r capaudio_bus", rect=(700, 20, 100, 22), inl=0, outl=1)
wire(rbus, 0, v8, 0)

# ---------------------------------------------------------------- UI
_lab = [0]


def label(text, r, size=9.0, varname=None, hidden=0):
    _lab[0] += 1
    extra = {"varname": varname} if varname else {}
    if hidden:
        extra["hidden"] = 1
    box(text, maxclass="live.comment", rect=(900, 20 + 22 * _lab[0], 120, 18), inl=1, outl=0,
        fontsize=size, fontname=FONT, textjustification=0, **extra, **pres(r))


def toprepend(obj, word, x):
    pr = box("prepend " + word, rect=(x, 760, 110, 22), inl=1, outl=1)
    wire(obj, 0, pr, 0)
    wire(pr, 0, v8, 0)


def ann(name, text):
    return {"annotation_name": name, "annotation": text}


ACCENT = {"bgcolor": {"expression": "themecolor.live_control_selection"},
          "activebgcolor": {"expression": "themecolor.live_control_selection"},
          "bgoncolor": {"expression": "themecolor.live_control_selection"},
          "activebgoncolor": {"expression": "themecolor.live_control_selection"},
          "textcolor": {"expression": "themecolor.live_lcd_bg"},
          "activetextcolor": {"expression": "themecolor.live_lcd_bg"},
          "textoncolor": {"expression": "themecolor.live_lcd_bg"},
          "activetextoncolor": {"expression": "themecolor.live_lcd_bg"}}


def with_colors(p, colors):
    p = dict(p)
    p["saved_attribute_attributes"] = dict(p["saved_attribute_attributes"], **colors)
    return p


CAP_INFO = ("Tap: capture the last N bars (N is shown on the button). With a timeline selection, makes the clip from "
            "the selection. Tap again while waiting: capture now, ending at the bar line just passed. "
            "Double-tap: take it back (cancel a waiting capture or undo the one just made). Map it to a footswitch.")
btn = box(None, maxclass="live.text", rect=(20, 620, 88, 84), inl=1, outl=2, outtypes=["", ""],
          mode=0, text="CAPTURE 4", texton="CAPTURE 4", fontsize=12.0, fontname="Ableton Sans Bold", rounded=6.0,
          **ann("Capture", CAP_INFO), **pres((8, 8, 88, 84)),
          **with_colors(param("Capture", "Capture", 2, enum=["off", "on"], info=CAP_INFO), ACCENT))
toprepend(btn, "pressed", 20)
wire(rt, 9, btn, 0)

# length row under the display. Per length: a wide button that picks the window (lit = current; captures nothing)
# and a small round one that captures that length right away. "Capture N" keeps its long name, so existing
# mappings still capture. The five wide buttons act as one selector: the JS keeps exactly one lit (syncLengths).
CELL, SEG, RECW = 70, 48, 19
for k, nb in enumerate([1, 2, 4, 8, 16]):
    txt = "%d bar%s" % (nb, "" if nb == 1 else "s")
    info = ("Set the capture length to %s, without capturing: what the display highlights and the CAPTURE button takes. "
            "The round button next to it captures %s right away." % (txt, txt))
    w = box(None, maxclass="live.text", rect=(140 + 70 * k, 700, SEG, 19), inl=1, outl=2, outtypes=["", ""],
            mode=1, text=txt, texton=txt, fontsize=9.0, fontname=FONT, rounded=0.0,
            **ann("Length: %s" % txt, info), **pres((104 + CELL * k, 142, SEG, 19)),
            **param("Length %d" % nb, "Len %d" % nb, 2, enum=["off", "on"], initial=0, info=info))
    pl = box("prepend lengthbtn %d" % nb, rect=(140 + 70 * k, 730, 64, 22), inl=1, outl=1)
    wire(w, 0, pl, 0)
    wire(pl, 0, v8, 0)
    info = "Capture the last %s right now, and make it the capture length." % txt
    q = box(None, maxclass="live.text", rect=(140 + 70 * k, 620, RECW, 19), inl=1, outl=2, outtypes=["", ""],
            mode=0, text="\u25cf", texton="\u25cf", fontsize=9.0, fontname=FONT, rounded=6.0,
            **ann("Capture %s" % txt, info), **pres((104 + CELL * k + SEG + 1, 142, RECW, 19)),
            **with_colors(param("Capture %d" % nb, "Cap %d" % nb, 2, enum=["off", "on"], info=info), ACCENT))
    pr = box("prepend quick %d" % nb, rect=(140 + 70 * k, 660, 64, 22), inl=1, outl=1)
    wire(q, 0, pr, 0)
    wire(pr, 0, v8, 0)

# not shown: the length as one value (saved with the set, Push, automation)
BARS_INFO = "The capture length: what the display highlights and the CAPTURE button takes."
tb = box(None, maxclass="live.tab", rect=(560, 620, 120, 20), inl=1, outl=3, outtypes=["", "", "float"],
         num_lines_patching=1, num_lines_presentation=1, fontsize=9.0, fontname=FONT, livemode=1,
         **param("Bars", "Bars", 2, enum=["1 bar", "2 bars", "4 bars", "8 bars", "16 bars"], initial=2, unitstyle=9,
                 info=BARS_INFO))
toprepend(tb, "bars", 560)
wire(rt, 5, tb, 0)

# left column under CAPTURE: End, To, Undo (self-describing menus, no separate labels)
END_INFO = ("Which bar line the capture ends on (the solid/dashed line in the display). Auto thinks in phrases of the "
            "capture's length from the song's bar 1 (4 bars: 1-4, 5-8 ...): pressed in the first half of a phrase it takes "
            "the phrase that just finished, so a late press still gets what you played; in the second half it waits for the "
            "phrase you're in. Last bar / Next bar: the bar line just passed / the next one.")
te = box(None, maxclass="live.menu", rect=(700, 620, 88, 17), inl=1, outl=3, outtypes=["", "", "float"],
         fontsize=9.0, fontname=FONT, **ann("End", END_INFO), **pres((8, 98, 88, 17)),
         **param("End", "End", 2, enum=["End: auto", "End: last bar", "End: next bar"], initial=0, info=END_INFO))
toprepend(te, "endmode", 700)

TO_INFO = ("Where the clip goes. New layer: a new playback track every time, routed like this one. Free layer: reuse "
           "an idle layer track. New layer + FX: a copy of this track with its plugins (put Capture Audio first to "
           "capture dry). This track: the input track itself.")
DEST_ENUM = ["\u2192 This track", "\u2192 Free layer", "\u2192 New layer", "\u2192 New + FX"]
if MIDI:
    TO_INFO = ("Where the clip goes. New layer: a copy of this track (same instrument and effects) that plays the clip; "
               "input set to No Input. Free layer: reuse an idle layer. This track: the clip goes on this track, so it "
               "plays through the same instrument while you keep playing (and its notes are heard by this device too).")
    DEST_ENUM = ["\u2192 This track", "\u2192 Free layer", "\u2192 New layer"]
dm = box(None, maxclass="live.menu", rect=(840, 620, 88, 17), inl=1, outl=3, outtypes=["", "", "float"],
         fontsize=9.0, fontname=FONT, **ann("Destination", TO_INFO), **pres((8, 120, 88, 17)),
         **param("Destination", "Dest", 2, enum=DEST_ENUM, initial=2, info=TO_INFO))
toprepend(dm, "dest", 840)

UNDO_INFO = "Undo the last capture (removes its clip, or the layer track it created). While waiting: cancel. Same as double-tapping CAPTURE."
tu = box(None, maxclass="live.text", rect=(1460, 620, 60, 17), inl=1, outl=2, outtypes=["", ""],
         mode=0, text="Undo", texton="Undo", fontsize=9.0, fontname=FONT,
         **ann("Undo Capture", UNDO_INFO), **pres((8, 143, 42, 18)),
         **param("Undo Capture", "Undo", 2, enum=["off", "on"], info=UNDO_INFO))
toprepend(tu, "undo", 1460)

# Setup toggle (opens the overlay; not a stored parameter)
SETUP_INFO = "Show the setup page: latency and Calibrate, Link, Launch, Snap" + ("." if MIDI else ", monitoring.")
tsu = box(None, maxclass="live.text", rect=(1540, 620, 50, 17), inl=1, outl=2, outtypes=["", ""],
          mode=1, text="Setup", texton="Done", fontsize=9.0, fontname=FONT,
          **ann("Setup", SETUP_INFO), **pres((54, 143, 42, 18)),
          **param("Setup", "Setup", 2, enum=["off", "on"], info=SETUP_INFO))
tsu_b = boxes[-1]["box"]
tsu_b["saved_attribute_attributes"]["valueof"]["parameter_invisible"] = 2   # hidden: not automated, no undo entries
toprepend(tsu, "setup", 1540)

# ---------------- Setup overlay (covers the display; hidden until Setup is on)
OX, OY = DISP[0], DISP[1]
box(None, maxclass="panel", rect=(1000, 800, 348, 128), inl=1, outl=0, varname="ovPanel", hidden=1,
    mode=0, rounded=0, bgcolor=[0.2, 0.2, 0.2, 1.0],
    saved_attribute_attributes={"bgfillcolor": {"expression": "themecolor.live_surface_bg"},
                                "bgcolor": {"expression": "themecolor.live_surface_bg"},
                                "bordercolor": {"expression": "themecolor.live_contrast_frame"}},
    border=1, **pres(DISP))
label("Setup", (OX + 8, OY + 4, 60, 16), size=11.0, varname="ovTitle", hidden=1)
label("All = same on every track \u00b7 Own = this track only", (OX + 120, OY + 6, 222, 14), size=8.5, varname="ovHelp", hidden=1)

# Grid: two columns of label | control | All/Own switch, rows 24 px apart.
R = [OY + 26, OY + 50, OY + 74, OY + 98]
LX, LC, LS = OX + 8, OX + 60, OX + 144          # left: label, control (82 wide), switch (26 wide)
RX, RC, RS = OX + 178, OX + 218, OX + 314       # right: label, control (94 wide), switch
OWN_INFO = ("All: this setting is shared by every Capture device in the set (Latency and Monitor via: every device of "
            "the same kind); changing it here changes it everywhere. Own: this track keeps its own value. Switching back "
            "to All picks up the shared value.")


def own_switch(key_title, x, y):
    t = box(None, maxclass="live.text", rect=(1700, 620 + 22 * len(boxes) % 400, 26, 17), inl=1, outl=2, outtypes=["", ""],
            mode=1, text="All", texton="Own", fontsize=8.5, fontname=FONT, hidden=1,
            **ann("Own " + key_title, OWN_INFO), **pres((x, y, 26, 17)),
            **param("Own " + key_title, "Own " + key_title[:4], 2, enum=["off", "on"], initial=0, info=OWN_INFO))
    boxes[-1]["box"]["saved_attribute_attributes"]["valueof"]["parameter_invisible"] = 1   # stored with the set, not automatable
    toprepend(t, "own " + {"Latency": "latency", "Monitor": "monitor", "Link": "link", "Launch": "launch",
                            "Snap": "snap", "Pad": "pad"}[key_title], 1700)


label("Latency", (LX, R[0] + 1, 52, 15), varname="ovLatL", hidden=1)
LAT_INFO = ("Audio interface round-trip latency in ms. Press Calibrate to measure it (make some sound for ~10 s). "
            "Plugins placed before this device are compensated automatically.")
if MIDI:
    LAT_INFO = ("How late your notes reach this device compared with where you meant them (you play to what you hear, "
                "which is delayed by the audio output). Press Calibrate to measure it against Live's own MIDI recording.")
nl = box(None, maxclass="live.numbox", rect=(960, 620, 60, 17), inl=1, outl=2, outtypes=["", "float"],
         fontsize=9.0, fontname=FONT, hidden=1, **ann("Latency", LAT_INFO), **pres((LC, R[0], 82, 17)),
         **param("Latency", "Latency", 0, mmin=-200.0, mmax=500.0, initial=0.0 if MIDI else 56.75, unitstyle=9, info=LAT_INFO))
boxes[-1]["box"]["saved_attribute_attributes"]["valueof"]["parameter_units"] = "%.2f ms"
toprepend(nl, "latency", 960)
wire(rt, 8, nl, 0)
own_switch("Latency", LS, R[0])
CAL_INFO = ("Measure this input's latency: Live records 2 bars natively and the device lines them up with what it heard. "
            "Make some sound while it runs. Sets Latency (for every Capture Audio, unless Latency is Own); everything is "
            "put back afterwards.")
if MIDI:
    CAL_INFO = ("Measure note timing: Live records 2 bars of your playing (unquantized) and the device compares each note "
                "with when it heard it. Play some notes in time while it runs. Sets Latency (for every Capture Notes, "
                "unless Latency is Own); everything is put back afterwards.")
tc = box(None, maxclass="live.text", rect=(1380, 620, 70, 17), inl=1, outl=2, outtypes=["", ""],
         mode=0, text="Calibrate", texton="Calibrate", fontsize=9.0, fontname=FONT, hidden=1,
         **ann("Calibrate", CAL_INFO), **pres((LC, R[1], 82, 17)),
         **param("Calibrate", "Calib", 2, enum=["off", "on"], info=CAL_INFO))
toprepend(tc, "calibrate", 1380)

LINK_ROW = R[3]
if not MIDI:
    label("Monitor", (LX, R[2] + 1, 52, 15), varname="ovMonL", hidden=1)
    MON_INFO = ("Live: you hear this track through Live. Interface: you monitor on your audio interface, so this device "
                "passes silence (it still captures). The track is kept on monitor In either way.")
    hv = box(None, maxclass="live.tab", rect=(1200, 620, 134, 17), inl=1, outl=3, outtypes=["", "", "float"],
             num_lines_patching=1, num_lines_presentation=1, fontsize=9.0, fontname=FONT, livemode=1, hidden=1,
             **ann("Monitor via", MON_INFO), **pres((LC, R[2], 82, 17)),
             **param("Monitor", "Monitor", 2, enum=["Live", "Interface"], initial=0, unitstyle=9, info=MON_INFO))
    toprepend(hv, "hear", 1200)
    own_switch("Monitor", LS, R[2])

label("Link", (LX, LINK_ROW + 1, 52, 15), varname="ovLinkL", hidden=1)
LINK_INFO = ("Off: only this device, only its own buttons. All: a press on any linked device captures every linked track "
             "(silent ones skipped). Sel: only the selected track (or the input that owns a selected layer). Auto: every "
             "track that was actually playing in those bars. Audio is compared with that track's own noise floor, so hum "
             "and bleed are left out; MIDI tracks count if they have notes. To keep bars Auto left out, drag over them in "
             "that track's display and press CAPTURE.")
tk = box(None, maxclass="live.tab", rect=(1120, 620, 134, 17), inl=1, outl=3, outtypes=["", "", "float"],
         num_lines_patching=1, num_lines_presentation=1, fontsize=9.0, fontname=FONT, livemode=1, hidden=1,
         **ann("Link", LINK_INFO), **pres((LC, LINK_ROW, RS - LC - 8, 17)),
         **param("Link mode", "Link", 2, enum=["Off", "All", "Sel", "Auto"], initial=1, unitstyle=9, info=LINK_INFO))
toprepend(tk, "link", 1120)
wire(rt, 6, tk, 0)
own_switch("Link", RS, LINK_ROW)

label("Launch", (RX, R[0] + 1, 40, 15), varname="ovLaunchL", hidden=1)
LAUNCH_INFO = "Launch the new clip right away, entering at the right bar of the phrase."
tl = box(None, maxclass="live.text", rect=(1040, 620, 48, 17), inl=1, outl=2, outtypes=["", ""],
         mode=1, text="Off", texton="On", fontsize=9.0, fontname=FONT, hidden=1,
         **ann("Launch", LAUNCH_INFO), **pres((RC, R[0], 44, 17)),
         **param("Launch", "Launch", 2, enum=["off", "on"], initial=1, info=LAUNCH_INFO))
toprepend(tl, "launch", 1040)
own_switch("Launch", RS, R[0])

label("Snap", (RX, R[1] + 1, 40, 15), varname="ovSnapL", hidden=1)
SNAP_INFO = ("When you click or drag bars in the timeline, round to a musical length (1, 2, 4, 8 or 16 bars): "
             "nearest (ties round up), always up, always down, or off.")
ts = box(None, maxclass="live.menu", rect=(1300, 620, 84, 17), inl=1, outl=3, outtypes=["", "", "float"],
         fontsize=9.0, fontname=FONT, hidden=1, **ann("Snap", SNAP_INFO), **pres((RC, R[1], 94, 17)),
         **param("Snap", "Snap", 2, enum=["Off", "Nearest", "Up", "Down"], initial=1, info=SNAP_INFO))
toprepend(ts, "snap", 1300)
own_switch("Snap", RS, R[1])

label("Pad", (RX, R[2] + 1, 40, 15), varname="ovPadL", hidden=1)
PAD_INFO = ("Extra audio (or notes) kept in the clip on each side of the loop, outside its markers. If the window was "
            "a little off, drag the loop or start marker into the padding. The loop itself is exactly the bars captured. "
            "Before: as many bars as the history holds, up to this. After: whatever has already been played past the end line "
            "when the clip is made (all of it for a selection made with the transport stopped).")
tpd = box(None, maxclass="live.menu", rect=(1600, 620, 70, 17), inl=1, outl=3, outtypes=["", "", "float"],
          fontsize=9.0, fontname=FONT, hidden=1, **ann("Padding", PAD_INFO), **pres((RC, R[2], 94, 17)),
          **param("Padding", "Pad", 2, enum=["Off", "1 bar", "2 bars", "4 bars", "8 bars"], initial=2, info=PAD_INFO))
toprepend(tpd, "padding", 1600)
own_switch("Pad", RS, R[2])

# set up for shared settings yet? (0 in sets saved before shared settings existed: see shareStartup in the JS)
scfg = box(None, maxclass="live.numbox", rect=(1760, 620, 40, 17), inl=1, outl=2, outtypes=["", "float"],
           fontsize=9.0, fontname=FONT, **param("Shared setup", "Shared", 1, mmin=0.0, mmax=1.0, initial=0,
                                                 info="Internal: shared settings set up"))
boxes[-1]["box"]["saved_attribute_attributes"]["valueof"]["parameter_invisible"] = 1
toprepend(scfg, "sharecfg", 1760)

# ---------------- the floating window: a subpatcher with its own v8ui (window.js)
WIN_INFO = ("Open or close the floating window: every Capture track in the set at a glance, who's playing, what was "
            "captured, and the capture buttons. One window for the whole set. Map it to show it from a pad or pedal.")
bw_ = box(None, maxclass="live.text", rect=(1800, 620, 46, 15), inl=1, outl=2, outtypes=["", ""],
          mode=0, text="Window", texton="Window", fontsize=8.5, fontname=FONT,
          **ann("Window", WIN_INFO), **pres((DISP[0] + DISP[2] - 50, DISP[1] + 5, 45, 14)),
          **param("Window", "Window", 2, enum=["off", "on"], info=WIN_INFO))
toprepend(bw_, "windowbtn", 1800)
MOVE_INFO = ("Slide the highlighted bars earlier or later: 0 is now, -3 bars is three bars earlier. CAPTURE then takes those "
             "bars, on whichever tracks Link says. Map a knob or an endless encoder to it (MIDI map mode; for an endless one "
             "choose a Relative mode at the bottom of Live's window). Goes back to 0 after a capture.")
bm_ = box(None, maxclass="live.numbox", rect=(1880, 620, 50, 15), inl=1, outl=2, outtypes=["", "float"],
          fontsize=8.5, fontname=FONT, **ann("Move", MOVE_INFO), **pres((DISP[0] + DISP[2] - 104, DISP[1] + 5, 50, 14)),
          **param("Move", "Move", 0, mmin=-16.0, mmax=0.0, initial=0.0, unitstyle=9, info=MOVE_INFO))
boxes[-1]["box"]["saved_attribute_attributes"]["valueof"]["parameter_units"] = "Move %d"
toprepend(bm_, "moveparam", 1880)
wcode = open(os.path.join(HERE, "window.js")).read()
_main = (boxes, lines)
boxes, lines = [], []
wi = box(None, maxclass="inlet", rect=(20, 20, 30, 30), inl=0, outl=1, comment="")
wr = box("route tp state", rect=(20, 60, 110, 22), inl=1, outl=3)
wt = box("thispatcher", rect=(20, 100, 80, 22), inl=1, outl=2, outtypes=["", ""])
wp = box("prepend winstate", rect=(120, 130, 110, 22), inl=1, outl=1)
wx = box("t l i", rect=(120, 100, 50, 22), inl=1, outl=2, outtypes=["", "int"])
wg = box("gate 1 0", rect=(260, 130, 60, 22), inl=2, outl=1)
wb = box("r capaudio_bus", rect=(300, 100, 100, 22), inl=0, outl=1)
wv = box(None, maxclass="v8ui", rect=(20, 180, 560, 320), inl=1, outl=1, filename="none", parameter_enable=0, border=0,
         textfile={"text": wcode, "filename": "none", "flags": 0, "embed": 1, "autowatch": 0}, varname="winui", **pres((0, 0, 560, 320)))
wc = box("closebang", rect=(450, 100, 70, 22), inl=1, outl=1, outtypes=["bang"])
wo = box(None, maxclass="outlet", rect=(450, 140, 30, 30), inl=1, outl=0, comment="")
for a_, b_, c_, d_ in [(wi, 0, wr, 0), (wr, 0, wt, 0), (wr, 1, wx, 0), (wx, 1, wg, 0), (wx, 0, wp, 0), (wp, 0, wv, 0),
                       (wb, 0, wg, 1), (wg, 0, wv, 0), (wv, 0, wt, 0), (wc, 0, wo, 0)]:
    wire(a_, b_, c_, d_)
wsub = {"fileversion": 1, "appversion": {"major": 9, "minor": 1, "revision": 5, "architecture": "x64", "modernui": 1},
        "classnamespace": "box", "rect": [200.0, 200.0, 560.0, 320.0], "openrect": [0.0, 0.0, 560.0, 320.0],
        "openinpresentation": 1, "toolbarvisible": 0, "statusbarvisible": 0, "enablehscroll": 0, "enablevscroll": 0,
        "gridsize": [8.0, 8.0], "boxes": boxes, "lines": lines}
boxes, lines = _main
wpp = box("p Capture", rect=(700, 600, 110, 22), inl=1, outl=1, patcher=wsub)
wpc = box("pcontrol", rect=(700, 560, 60, 22), inl=1, outl=1)
wire(rt, 11, wpp, 0)
wire(rt, 12, wpc, 0)
wire(wpc, 0, wpp, 0)
wcl = box("prepend winclosed", rect=(700, 640, 110, 22), inl=1, outl=1)
wire(wpp, 0, wcl, 0)
wire(wcl, 0, v8, 0)

# earlier in the list = in front: the Window button sits on top of the display
for _n in ("Window", "Move"):
    _i = next(i for i, b in enumerate(boxes) if b["box"].get("varname") == _n)
    boxes.insert(0, boxes.pop(_i))

# Push banks (8 per bank)
BANKS = {"0": {"index": 0, "name": "Capture", "parameters": ["Capture", "Capture 1", "Capture 2", "Capture 4", "Capture 8", "Capture 16", "End", "Destination"]},
         "1": {"index": 1, "name": "Setup", "parameters": ["Undo Capture", "Latency", "Calibrate", "Monitor", "Link mode", "Launch", "Snap", "Padding"]},
         "2": {"index": 2, "name": "More", "parameters": ["Move", "Bars", "Window"]}}
if MIDI:
    BANKS["1"]["parameters"] = ["Undo Capture", "Latency", "Calibrate", "Link mode", "Launch", "Snap", "Padding", "Bars"]

patcher = {
    "patcher": {
        "fileversion": 1,
        "appversion": {"major": 9, "minor": 1, "revision": 5, "architecture": "x64", "modernui": 1},
        "classnamespace": "box",
        "rect": [100.0, 100.0, 1000.0, 700.0],
        "openrect": [0.0, 0.0, 0.0, 169.0],
        "bglocked": 0,
        "openinpresentation": 1,
        "default_fontsize": 9.0,
        "default_fontface": 0,
        "default_fontname": "Ableton Sans Medium",
        "gridonopen": 1,
        "gridsize": [8.0, 8.0],
        "gridsnaponopen": 1,
        "objectsnaponopen": 1,
        "statusbarvisible": 2,
        "toolbarvisible": 1,
        "devicewidth": 460.0,
        "description": "Retroactively capture the last N bars of " + ("MIDI notes" if MIDI else "audio") + ", grid-aligned, into a clip",
        "digest": "",
        "tags": "",
        "style": "",
        "subpatcher_template": "",
        "assistshowspatchername": 0,
        "boxes": boxes,
        "lines": lines,
        "dependency_cache": [],
        "parameters": {"parameterbanks": BANKS, "inherited_shortname": 1},
        "latency": 0,
        "is_mpe": 0,
        "external_mpe_tuning_enabled": 0,
        "minimum_live_version": "",
        "minimum_max_version": "",
        "platform_compatibility": 0,
        "project": {"version": 1, "creationdate": 3590052493, "modificationdate": 3590052493,
                    "viewrect": [0.0, 0.0, 300.0, 500.0], "autoorganize": 1, "hideprojectwindow": 1,
                    "showdependencies": 1, "autolocalize": 0, "contents": {"patchers": {}},
                    "layout": {}, "searchpath": {}, "detailsvisible": 0, "amxdtype": 1835887981 if MIDI else 1633771873,
                    "readonly": 0, "devpathtype": 0, "devpath": ".", "sortmode": 0, "viewmode": 0,
                    "includepackages": 0},
        "autosave": 0,
    }
}

js = json.dumps(patcher, indent="\t").encode("utf-8") + b"\n\x00"
out = b"ampf" + struct.pack("<I", 4) + (b"mmmm" if MIDI else b"aaaa") + b"meta" + struct.pack("<I", 4) + struct.pack("<I", 0) \
    + b"ptch" + struct.pack("<I", len(js)) + js
dst = ARGS[0] if ARGS else os.path.join(HERE, "Capture Notes.amxd" if MIDI else "Capture Audio.amxd")
open(dst, "wb").write(out)
print("wrote", dst, len(out), "bytes,", len(boxes), "boxes,", len(lines), "lines")
