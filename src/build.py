#!/usr/bin/env python3
"""Build 'Capture Audio.amxd' (Max for Live audio effect) from capture_audio.js."""
import json, struct, sys, os

HERE = os.path.dirname(os.path.abspath(__file__))
code = open(os.path.join(HERE, "capture_audio.js")).read()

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
wire(pin, 0, rec, 0)
wire(pin, 1, rec, 1)
wire(addp, 0, rec, 2)
ring = box("buffer~ ---capring 2000 3", rect=(460, 300, 160, 22), inl=1, outl=2, outtypes=["float", "bang"])
calb = box("buffer~ ---capcal 100 2", rect=(460, 360, 160, 22), inl=1, outl=2, outtypes=["float", "bang"])
outb = box("buffer~ ---capout 100 2", rect=(460, 330, 160, 22), inl=1, outl=2, outtypes=["float", "bang"])
snap = box("snapshot~", rect=(120, 320, 70, 22), inl=2, outl=1, outtypes=["float"])
wire(rec, 0, snap, 0)

# ---------------------------------------------------------------- control
# the core script runs inside a v8ui, which also draws the live timeline display
ACC = [1.0, 0.33, 0.2, 1.0]
v8 = box(None, maxclass="v8ui", rect=(120, 420, 340, 98), inl=1, outl=2,
         filename="none", parameter_enable=0, border=0,
         textfile={"text": code, "filename": "none", "flags": 0, "embed": 1, "autowatch": 0},
         **pres((104, 6, 390, 98)))
phead = box("prepend head", rect=(120, 350, 90, 22), inl=1, outl=1)
wire(snap, 0, phead, 0)
wire(phead, 0, v8, 0)
wire(v8, 1, snap, 0)

rt = box("route status ring out rec gain barsparam linkparam cal latparam", rect=(120, 540, 360, 22), inl=1, outl=10)
wire(v8, 0, rt, 0)
wire(rt, 1, ring, 0)
wire(rt, 2, outb, 0)
wire(rt, 3, rec, 0)
wire(rt, 4, gpk, 0)

thisdev = box("live.thisdevice", rect=(500, 20, 90, 22), inl=1, outl=3,
              outtypes=["bang", "int", "int"])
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
rbus = box("r capaudio_bus", rect=(700, 20, 100, 22), inl=0, outl=1)
wire(rbus, 0, v8, 0)

# ---------------------------------------------------------------- UI


def label(text, r, size=9.0):
    box(text, maxclass="live.comment", rect=(900, 20 + 25 * _n[0] % 400, 80, 18), inl=1, outl=0,
        fontsize=size, textjustification=0, **pres(r))


def toprepend(obj, word, x):
    pr = box("prepend " + word, rect=(x, 700, 110, 22), inl=1, outl=1)
    wire(obj, 0, pr, 0)
    wire(pr, 0, v8, 0)


btn = box(None, maxclass="live.text", rect=(20, 620, 90, 40), inl=1, outl=2, outtypes=["", ""],
          mode=0, text="CAPTURE", texton="CAPTURE", fontsize=13.0, fontface=1,
          bgcolor=ACC, activebgcolor=ACC, bgoncolor=ACC, activebgoncolor=ACC,
          textcolor=[1, 1, 1, 1], activetextcolor=[1, 1, 1, 1], textoncolor=[1, 1, 1, 1], activetextoncolor=[1, 1, 1, 1],
          rounded=8.0,
          annotation="Capture with the last length you used (the highlighted bracket in the display). MIDI/key-mappable.",
          **pres((6, 6, 92, 52)),
          **param("Capture", "Capture", 2, enum=["off", "on"],
                  info="Capture with the last length you used (shown in the display)"))
toprepend(btn, "pressed", 20)

# one-tap capture buttons, each its own mappable parameter
for k, nb in enumerate([1, 2, 4, 8, 16]):
    q = box(None, maxclass="live.text", rect=(140 + 70 * k, 620, 64, 20), inl=1, outl=2, outtypes=["", ""],
            mode=0, text="%d bar%s" % (nb, "" if nb == 1 else "s"), texton="%d bar%s" % (nb, "" if nb == 1 else "s"),
            fontsize=10.0, fontface=1,
            annotation="Capture the last %d bar%s right now (and make it the CAPTURE length)." % (nb, "" if nb == 1 else "s"),
            **pres((104 + 79 * k, 108, 74, 20)),
            **param("Capture %d" % nb, "Cap %d" % nb, 2, enum=["off", "on"],
                    info="Capture the last %d bar%s" % (nb, "" if nb == 1 else "s")))
    pr = box("prepend quick %d" % nb, rect=(140 + 70 * k, 660, 64, 22), inl=1, outl=1)
    wire(q, 0, pr, 0)
    wire(pr, 0, v8, 0)

# hidden: the remembered CAPTURE length (saved with the set)
tb = box(None, maxclass="live.tab", rect=(560, 620, 120, 20), inl=1, outl=3, outtypes=["", "", "float"],
         num_lines_patching=1, num_lines_presentation=1, fontsize=10.0,
         **param("Bars", "Bars", 2, enum=["1", "2", "4", "8", "16"], initial=2, unitstyle=9,
                 info="Length used by the CAPTURE button"))
toprepend(tb, "bars", 560)
wire(rt, 5, tb, 0)

label("End", (104, 133, 24, 14))
te = box(None, maxclass="live.tab", rect=(700, 620, 120, 20), inl=1, outl=3, outtypes=["", "", "float"],
         num_lines_patching=1, num_lines_presentation=1, fontsize=10.0,
         **pres((126, 132, 150, 16)),
         **param("End", "End", 2, enum=["Auto", "Last bar", "Next bar"], initial=0, unitstyle=9,
                 info="Which bar line the capture ends on (the orange line in the display). Auto: pressed in the "
                      "first beat of a bar -> the line you just passed, otherwise it waits for the next one."))
toprepend(te, "endmode", 700)

ts = box(None, maxclass="live.menu", rect=(1300, 620, 90, 20), inl=1, outl=3, outtypes=["", "", "float"],
         fontsize=10.0, **pres((282, 132, 84, 16)),
         **param("Snap", "Snap", 2, enum=["No snap", "Snap: nearest", "Snap: up", "Snap: down"], initial=1,
                 info="When you click a bar in the timeline, round the capture to a musical length (1, 2, 4, 8 or 16 bars). "
                      "Nearest (ties round up), always up (include everything you clicked), always down, or no snap."))
toprepend(ts, "snap", 1300)

label("To", (372, 133, 16, 14))
dm = box(None, maxclass="live.menu", rect=(840, 620, 100, 20), inl=1, outl=3, outtypes=["", "", "float"],
         fontsize=10.0, **pres((390, 132, 104, 16)),
         **param("Destination", "Dest", 2, enum=["This track", "Free layer", "New layer", "New layer + FX"], initial=2,
                 info="This track; Free layer: reuse an idle loop track right of this one (else make one); "
                      "New layer: a new playback track every time, routed like this one; New layer + FX: a copy "
                      "of this track with its plugins (put Capture Audio first to capture dry)"))
toprepend(dm, "dest", 840)

label("Latency", (6, 62, 44, 14))
nl = box(None, maxclass="live.numbox", rect=(960, 620, 60, 16), inl=1, outl=2, outtypes=["", "float"],
         fontsize=10.0, **pres((50, 62, 48, 15)),
         **param("Latency", "Latency", 0, mmin=-200.0, mmax=500.0, initial=56.75, unitstyle=2,
                 info="Audio interface round-trip latency in ms (56.75 measured on this Mac, same for the MV7 and both Scarlett inputs). Plugins placed before this device are compensated automatically."))
toprepend(nl, "latency", 960)
wire(rt, 7, calb, 0)
wire(rt, 8, nl, 0)

tl = box(None, maxclass="live.text", rect=(1040, 620, 60, 20), inl=1, outl=2, outtypes=["", ""],
         mode=1, text="Launch", texton="Launch", fontsize=10.0, **pres((6, 80, 45, 15)),
         **param("Launch", "Launch", 2, enum=["off", "on"], initial=1,
                 info="Launch the new clip right away, in phase with the song"))
toprepend(tl, "launch", 1040)

tc = box(None, maxclass="live.text", rect=(1380, 620, 60, 20), inl=1, outl=2, outtypes=["", ""],
         mode=0, text="Calibrate", texton="Calibrate", fontsize=9.0,
         annotation="Measure this input's latency: Live records 2 bars natively and the device lines them up with what it heard. Make some sound while it runs (tap the mic, mute-strum). Sets Latency here and on linked devices.",
         **pres((53, 80, 45, 15)),
         **param("Calibrate", "Calib", 2, enum=["off", "on"],
                 info="Measure and set Latency automatically (make some sound for a few seconds while it runs)"))
toprepend(tc, "calibrate", 1380)

label("Link", (6, 98, 92, 12))
tk = box(None, maxclass="live.tab", rect=(1120, 620, 120, 20), inl=1, outl=3, outtypes=["", "", "float"],
         num_lines_patching=1, num_lines_presentation=1, fontsize=9.5,
         **pres((6, 111, 92, 15)),
         **param("Link mode", "Link", 2, enum=["Off", "All", "Sel"], initial=1, unitstyle=9,
                 info="Off: only this device, only its own buttons. All: a press on any linked device captures "
                      "every linked track (silent ones skipped). Sel: a press on any linked device captures only "
                      "the selected track (or the input that owns a selected layer). All/Sel is shared by every linked device."))
toprepend(tk, "link", 1120)
wire(rt, 6, tk, 0)

label("Monitor via", (6, 129, 92, 12))
hv = box(None, maxclass="live.tab", rect=(1200, 620, 120, 20), inl=1, outl=3, outtypes=["", "", "float"],
         num_lines_patching=1, num_lines_presentation=1, fontsize=10.0,
         **pres((6, 142, 92, 15)),
         **param("Monitor", "Monitor", 2, enum=["Live", "Interface"], initial=0, unitstyle=9,
                 info="Live: you hear this track through Live. Interface: you monitor on your audio interface, "
                      "so this device passes silence (it still captures everything). Either way the track is kept "
                      "on monitor In so the device always hears your input."))
toprepend(hv, "hear", 1200)

patcher = {
    "patcher": {
        "fileversion": 1,
        "appversion": {"major": 9, "minor": 1, "revision": 5, "architecture": "x64", "modernui": 1},
        "classnamespace": "box",
        "rect": [100.0, 100.0, 1000.0, 700.0],
        "openrect": [0.0, 0.0, 0.0, 169.0],
        "bglocked": 0,
        "openinpresentation": 1,
        "default_fontsize": 10.0,
        "default_fontface": 0,
        "default_fontname": "Arial Bold",
        "gridonopen": 1,
        "gridsize": [8.0, 8.0],
        "gridsnaponopen": 1,
        "objectsnaponopen": 1,
        "statusbarvisible": 2,
        "toolbarvisible": 1,
        "devicewidth": 500.0,
        "description": "Retroactively capture the last N bars of audio, grid-aligned, into a clip",
        "digest": "",
        "tags": "",
        "style": "",
        "subpatcher_template": "",
        "assistshowspatchername": 0,
        "boxes": boxes,
        "lines": lines,
        "dependency_cache": [],
        "latency": 0,
        "is_mpe": 0,
        "external_mpe_tuning_enabled": 0,
        "minimum_live_version": "",
        "minimum_max_version": "",
        "platform_compatibility": 0,
        "project": {"version": 1, "creationdate": 3590052493, "modificationdate": 3590052493,
                    "viewrect": [0.0, 0.0, 300.0, 500.0], "autoorganize": 1, "hideprojectwindow": 1,
                    "showdependencies": 1, "autolocalize": 0, "contents": {"patchers": {}},
                    "layout": {}, "searchpath": {}, "detailsvisible": 0, "amxdtype": 1633771873,
                    "readonly": 0, "devpathtype": 0, "devpath": ".", "sortmode": 0, "viewmode": 0,
                    "includepackages": 0},
        "autosave": 0,
    }
}

js = json.dumps(patcher, indent="\t").encode("utf-8") + b"\n\x00"
out = b"ampf" + struct.pack("<I", 4) + b"aaaa" + b"meta" + struct.pack("<I", 4) + struct.pack("<I", 0) \
    + b"ptch" + struct.pack("<I", len(js)) + js
dst = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "Capture Audio.amxd")
open(dst, "wb").write(out)
print("wrote", dst, len(out), "bytes,", len(boxes), "boxes,", len(lines), "lines")
