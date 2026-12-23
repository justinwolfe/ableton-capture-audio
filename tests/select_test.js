// Bars and tracks picked in the floating window, captured from any device; and the lanes' data.
const H = require('./harness.js');
let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'ok   ' : 'WRONG', m); };
const base = { 'Latency': 56.76, 'Link mode': 3, 'Launch': 1, 'Snap': 1, 'Padding': 2, 'Shared setup': 1 };
const mk = (n, k) => { const d = H.makeDevice(n, k, k === 'midi' ? Object.assign({}, base, { Latency: 0 }) : Object.assign({ Monitor: 0 }, base)); const c = d.ctx;
  d.clips = []; d.undone = [];
  c.timing = () => ({ tempo: 120, cst: 40, playing: true, barLen: 4, quant: 0 }); c.newest = () => ({ pos: 41, v: 0, idx: 0 });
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
const id = d => d.ctx.uid, bus = (sel, ...a) => { for (const d of all) d.ctx[sel](...a); };
gtr.ctx.windowbtn(1); go(300);
const pick = (soft, ...d) => { bus('wselect', 16, 32, 4, soft, ...d.map(id)); };
play(voc); pick(0, gtr, k1);
ok(bass.ctx.viewState && bass.ctx.winSel().mine === false && gtr.ctx.winSel().mine, 'every device knows the selection, and whether it is in it');
bass.ctx.pressed(1); go(1000);
ok(who() === 'Guitar,Keys 1', 'CAPTURE on Bass takes the two picked tracks, playing or not -> ' + who());
ok(all.every(d => !d.ctx.winSel()), 'the selection is gone everywhere');
ok(/Guitar L1/.test(bass.ctx.VIEW.flash.sub) && /Keys 1 L1/.test(bass.ctx.VIEW.flash.sub), 'Bass says: ' + bass.ctx.VIEW.flash.sub);
voc.ctx.takeBack(); go(300); ok(who() === '', 'Undo on Vocal takes both back');
play(voc, k2); pick(1, ...all); k2.ctx.pressed(1); go(1000); ok(who() === 'Vocal,Keys 2', 'picked on the ruler: only who was playing -> ' + who());
k2.ctx.takeBack(); go(300);
play(); pick(1, ...all); gtr.ctx.pressed(1); go(2500); ok(gtr.ctx.VIEW.flash.text === 'Nothing in those bars', 'nobody -> ' + gtr.ctx.VIEW.flash.text);
play(gtr); pick(0, voc); gtr.ctx.trigger(4, 40); go(1000); ok(who() === 'Guitar' && !gtr.ctx.winSel(), 'a round length button ignores the selection and clears it -> ' + who());
gtr.ctx.takeBack(); go(300);
H.user(gtr, 'Link mode', 0); go(500); pick(0, voc); k1.ctx.pressed(1); go(1000); ok(who() === 'Vocal', 'Link Off: a picked track is still captured -> ' + who());
voc.ctx.takeBack(); go(300);
pick(0, voc); gtr.ctx.winclosed(); go(300); ok(!voc.ctx.winSel(), 'closing the window drops the selection');
// lanes
const c = bass.ctx, at = []; let raw = 0; c.SONG.ok = true; c.resyncSongTime = () => {}; c.readHead = () => 10; c.frames = () => 100; c.arr = x => [raw]; c.unwrap = v => v;
c.SONG.playing = true; c.SONG.tempo = 120; c.SONG.num = 4; c.SONG.den = 4; c.SONG.cstT = 1e15; c.LANE.last = null; c.LANE.run = false;
const step = (ms, beats) => { T += ms; H.run(T); raw += beats; c.lev(0.1); };
for (let i = 0; i < 50; i++) step(100, 0.2);
const P = () => { const n = c.levTotal, a = []; for (let i = Math.max(0, n - c.levCount); i < n; i++) a.push(c.LEVP[i % c.LEV_N]); return a.filter(x => x === x); };
const even = a => a.every((x, i) => !i || Math.abs(x - a[i - 1] - 0.2) < 0.02);
ok(P().length === 50 && even(P()), 'levels are stamped evenly');
step(1000, 2); for (let i = 0; i < 9; i++) step(0, 0); ok(P().length === 60 && even(P()), 'after a 1 s freeze the held-back levels are spread out');
step(100, 0.2); step(100, 0.2 - 8); ok(P().length === 62 && even(P()), 'a loop brace jump of 2 bars: earlier bars move along');
step(100, 0.2 + 5.5); ok(P().length === 1, 'any other jump: earlier bars are dropped');
c.SONG.playing = false; step(100, 0); ok(P().length === 1, 'stopped: nothing is added');
// keyboard history around stop / start, off screen (the position is looked at once a second)
const k = k2.ctx, V = k.VIEW; V.tempo = 120; k.SONG.tempo = 120; k.SONG.ok = true; k.SONG.resync = false; k.resyncSongTime = () => { k.SONG.resync = false; k.SONG.cst = pos; k.SONG.cstT = H.now(); }; k.unwrap = (v, ref) => v + 64 * Math.round((ref - v) / 64);
let pos = 16, playing = true; k.rawNow = () => pos; k.cstGuess = () => pos;
const adv = ms => { T += ms; H.run(T); if (playing) pos += ms / 500; }, look = () => k.watchJumps(pos, playing), hit = () => { k.midiEvent(0x90, 0, 60, 90); }, has = () => k.NOTES.filter(n => n.q >= k.cutSeq).length;
k.SONG.playing = true; k.mbeat = undefined; look(); for (let i = 0; i < 4; i++) { adv(500); hit(); adv(500); look(); }
ok(has() === 4, 'playing: notes kept -> ' + has());
adv(900); playing = k.SONG.playing = false; look(); ok(has() === 4, 'stopped: notes are still there -> ' + has());
adv(5000); look(); ok(has() === 4, 'still there 5 s later');
adv(300); pos = 0; playing = k.SONG.playing = true; k.SONG.playT = H.now(); hit(); adv(500); hit(); adv(200); look();
ok(has() === 2 && Math.abs(k.epochRaw) < 0.01, 'started again from bar 1: old notes go, the first second is kept -> ' + has() + ', from beat ' + k.epochRaw.toFixed(2));
k.mb(0x90, 1.0); k.mb(62, 1.25); k.mb(90, 1.25); ok(k.NOTES[k.NOTES.length - 1].s === 1.25, 'a note is stamped when it arrived, not when it was handled');
process.exit(bad ? 1 : 0);
