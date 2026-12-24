// The Move control: slide the bars a press takes, from a fixed knob or an endless encoder.
const H = require('./harness.js');
let bad = 0, pos = 64.5; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'ok   ' : 'WRONG', m); };
const base = { 'Latency': 56.76, 'Link mode': 3, 'Launch': 1, 'Snap': 1, 'Padding': 2, 'Shared setup': 1 };
const mk = (n, k) => { const d = H.makeDevice(n, k, k === 'midi' ? Object.assign({}, base, { Latency: 0 }) : Object.assign({ Monitor: 0 }, base)); const c = d.ctx;
  d.clips = []; d.undone = [];
  c.timing = () => ({ tempo: 120, cst: pos, playing: true, barLen: 4, quant: 0 }); c.newest = () => ({ pos: pos, v: 0, idx: 0 });
  c.keepListening = () => {}; c.latencyBeats = () => 0; c.sr = 48000; c.RING = {}; c.sourceTrack = () => ({ name: n, index: 0, path: 'x' });
  c.selectedIsMine = () => n === 'Guitar'; c.selectedHasDevice = () => true;
  c.doCaptureInner = j => { if (j.mode === 3 && !j.force) { c.tellVerdict(j.id, d.plays ? 1 : 0); if (!d.plays) { c.status('Not playing here, skipped'); return; } }
    d.clips.push(j.id); c.LAST = { job: j.id }; c.tellVerdict(j.id, 2, n + ' L1'); c.status('Captured'); };
  c.undoLast = id => { d.undone.push(id); d.clips = d.clips.filter(x => x !== id); c.LAST = null; };
  H.load(d); return d; };
const gtr = mk('Guitar', 'audio'), voc = mk('Vocal', 'audio'), bass = mk('Bass', 'audio'), k1 = mk('Keys 1', 'midi'), k2 = mk('Keys 2', 'midi');
const all = [gtr, voc, bass, k1, k2]; let T = 3000; const go = ms => { T += ms; H.run(T); }; go(0);
const who = () => all.filter(d => d.clips.length).map(d => d.name).join(',');
const play = (...on) => all.forEach(d => { d.plays = on.includes(d); });
for (const d of all) { const c = d.ctx; c.rawNow = () => 9999; c.RING = { peek: () => [((pos % 64) + 64) % 64] }; c.readHead = () => 5; c.frames = () => 100; c.unwrap = (v, ref) => v + 64 * Math.round((ref - v) / 64); c.resyncSongTime = () => { c.SONG.cst = pos; c.SONG.cstT = H.now(); c.SONG.resync = false; }; c.songTimeRef = () => c.SONG.cst; Object.assign(c.SONG, { ok: true, playing: true, num: 4, den: 4, tempo: 120, resync: true }); c.P.endMode = c.END_NAMES.indexOf('last');
  const out = c.outlet; c.outlet = (...a) => { if (a[1] === 'tp' && a[4] === 'Move') { d.knob = a[5]; H.run(T); c.moveparam(a[5]); } else out(...a); }; d.knob = 0; }
const id_ = d => d.ctx.uid;
const turn = (d, v) => { d.knob = Math.max(-16, Math.min(0, v)); d.ctx.moveparam(d.knob); go(20); };      // Live sets the parameter
const tick = (d, n) => { for (let i = 0; i < Math.abs(n); i++) turn(d, d.knob + Math.sign(n) * 16 / 127); };   // one click of an endless encoder
const bars = d => { const w = d.ctx.winSel(); return w ? (w.S / 4 + 1) + '-' + (w.E / 4) : 'now'; };
play(gtr, k1); go(2500);
turn(gtr, -3); ok(all.every(d => bars(d) === '10-13'), 'fixed knob to -3 at bar 17: bars 13-16 become 10-13, on every device -> ' + bars(voc));
turn(gtr, -5.2); ok(bars(gtr) === '8-11', 'further left -> ' + bars(gtr)); turn(gtr, -0.3); ok(bars(gtr) === 'now' && bars(k2) === 'now', 'all the way right: back to now');
tick(gtr, -20); ok(bars(gtr) === '10-13', '20 clicks left on an endless encoder -> ' + bars(gtr));
pos += 8; go(1000); ok(bars(gtr) === '10-13' && gtr.knob === -5, 'two bars later the same bars are still picked, and the control says 5 -> ' + bars(gtr) + ', ' + gtr.knob);
tick(gtr, 8); ok(bars(gtr) === '11-14', '8 clicks right moves one bar from there, no jump -> ' + bars(gtr));
k2.ctx.pressed(1); go(1000); ok(who() === 'Guitar,Keys 1' && all.every(d => bars(d) === 'now'), 'CAPTURE on any device takes them, Link: Auto decides who -> ' + who());
go(100); ok(gtr.knob === 0, 'then the control is back at 0');
k2.ctx.takeBack(); go(300);
tick(gtr, -12); ok(bars(gtr) === '13-16', 'an endless encoder starts from now again -> ' + bars(gtr));
gtr.ctx.setLength(2); go(100); ok(bars(gtr) === '15-16' && bars(k1) === '15-16', 'a new length keeps the same end -> ' + bars(gtr)); gtr.ctx.setLength(4); go(100);
const said = []; const mn = k2.ctx.messnamed; for (const d of all) { const m = d.ctx.messnamed; d.ctx.messnamed = (...x) => { said.push(x[1] + ' ' + x.slice(3).join(' ')); m(...x); }; }
k2.ctx.setLength(8); go(40); ok(bars(gtr) === '9-16' && bars(k2) === '9-16' && said.some(x => x.startsWith('wshift 32 64 8')), 'length changed on another device (the window\'s): resized at once, everywhere -> ' + bars(k2)); k2.ctx.setLength(4); go(100);
for (const d of all) d.ctx.wselect(32, 48, 4, 0, id_(gtr)); gtr.ctx.WHO.open = 'w'; gtr.ctx.WHO.t = H.now(); k2.ctx.setLength(2); go(40); ok(all.every(d => !d.ctx.WINSEL), 'a new length replaces a block dragged in the window'); k2.ctx.setLength(4); go(100);
turn(k1, -6); go(500); ok(bars(gtr) === '9-12' && gtr.knob === 0, 'another device\'s control takes over -> ' + bars(gtr));
for (let i = 0; i < 12; i++) { pos += 4; go(1000); } ok(bars(k1) === 'now' && k1.knob === 0, 'once they\'re more than 16 bars back, it lets go');
pos = 18; turn(gtr, -16); go(600); ok(bars(gtr) === 'now', 'at bar 5 there is nothing earlier: stays at now'); 
pos = 30; turn(gtr, -16); go(600); ok(bars(gtr) === '1-4' && gtr.knob === -3, 'never before bar 1 -> ' + bars(gtr) + ', control ' + gtr.knob);
gtr.ctx.pressed(1, 4); go(1000); ok(bars(gtr) === 'now', 'a round length button captures now and lets go'); gtr.ctx.takeBack(); go(300);
pos = 200.5; for (const d of all) d.ctx.SONG.resync = true; turn(gtr, -2); pos = 20.5; for (const d of all) d.ctx.SONG.resync = true; go(1500); ok(bars(gtr) === 'now' && gtr.knob === 0, 'the song jumped back to before those bars: they are dropped');
pos = 400; for (const d of all) d.ctx.resyncSongTime(); go(100); pos = 40.5; for (const d of all) d.ctx.SONG.resync = true; turn(gtr, -2); ok(bars(gtr) === '5-8', 'playback restarted elsewhere, device off screen: counts from the new place -> ' + bars(gtr)); turn(gtr, 0); go(50);
gtr.ctx.SONG.readyT = H.now(); gtr.ctx.moveparam(-7); go(100); ok(bars(gtr) === 'now' && gtr.knob === 0, 'a value saved with the set is ignored on loading');
process.exit(bad ? 1 : 0);
