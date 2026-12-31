// Capture with the transport stopped: finding the take, and lining it up across linked devices.
const H = require('./harness.js');
let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'ok   ' : 'WRONG', m); };
const near = (a, b, tol) => Math.abs(a - b) <= tol, T0 = 1767225600000, SR = 48000, F = 150 * SR;
const base = { 'Latency': 0, 'Link mode': 3, 'Launch': 1, 'Snap': 1, 'Padding': 2, 'Shared setup': 1 };
const mk = (n, k, off) => { const d = H.makeDevice(n, k, k === 'midi' ? Object.assign({}, base) : Object.assign({ Monitor: 0 }, base)), c = d.ctx;
  d.clips = []; d.bars = 0; d.db = () => -75; d.playing = false;
  c.sr = SR; c.RING = { peek: () => [0] }; c.frames = () => F; c.readHead = () => Math.floor((H.now() / 1000 * SR + off * SR) % F);   // each ring started at another time
  c.latencyBeats = i => (n === 'Guitar' ? 0.05 : 0) * i.tempo / 60; c.sourceTrack = () => ({ name: n, index: 0, path: 'x', api: {} });
  c.selectedIsMine = () => n === 'Guitar'; c.songObservers = () => true; c.timing = () => null; c.predictEnd = () => 0; c.levStamp = () => {}; c.getNum = () => 120;
  c.trigger = () => { d.bars++; }; c.stamp = c.clockStr = () => '';
  Object.assign(c.SONG, { ok: true, playing: false, tempo: 120, num: 4, den: 4, readyT: 0 });
  c.readBack = (ch, end, cnt) => { if (ch === 1) d.reads.push([end - cnt, end]); return new Float32Array(1); }; d.reads = [];
  c.OUT = { send() {}, poke() {} };
  c.afterWrite = (p, m, meta) => { d.clips.push(meta); c.LAST = { job: meta.job }; c.tellVerdict(meta.job, 2, n + ' L1'); c.status('Captured ' + c.amount(meta) + ' -> ' + n + ' L1 slot 1'); };
  c.placeNotes = (nn, meta) => { d.clips.push(Object.assign({ notes: nn }, meta)); c.LAST = { job: meta.job }; c.tellVerdict(meta.job, 2, n + ' L1'); };
  H.load(d); const lev = () => { c.lev(Math.pow(10, d.db(H.now()) / 20)); c.freeTick(); H.devices[0].ctx.later(100, lev); };
  H.devices[0].ctx.later(100, lev); return d; };
const gtr = mk('Guitar', 'audio', 3), voc = mk('Vocal', 'audio', 77), keys = mk('Keys', 'midi', 41), all = [gtr, voc, keys];
let T = 5000; const go = ms => { T += ms; H.run(T); }; const to = t => { T = t; H.run(T); };
const at = (t, f) => gtr.ctx.later(t - H.now(), f);
const note = (t, len, p) => { at(t, () => { keys.ctx.mphase = keys.ctx.readHead() / F; keys.ctx.midiEvent(0x90, 0, p, 90); }); at(t + len, () => { keys.ctx.mphase = keys.ctx.readHead() / F; keys.ctx.midiEvent(0x80, 0, p, 0); }); };
const during = (...r) => t => r.some(([a, b]) => t > a && t <= b) ? -18 + 6 * Math.sin(t / 300) : -75;
const press = d => { d.ctx.pressed(1); go(1500); }, clear = () => all.forEach(d => { d.clips = []; d.bars = 0; d.reads = []; });
go(0); all.forEach(d => { d.ctx.mbeat = 0; });
H.run(20000); T = 20000;
press(gtr); ok(gtr.bars === 1 && !gtr.clips.length, 'nothing played: a press takes bars, as before');
clear(); const g0 = 30000; gtr.db = during([g0, g0 + 10000]); to(g0 + 14000);
ok(near(gtr.ctx.FREE.span.S, g0 - 500, 160) && near(gtr.ctx.FREE.span.E, g0 + 11500, 160), 'guitar take found: ' + (gtr.ctx.FREE.span.S - g0) + ' .. ' + (gtr.ctx.FREE.span.E - g0));
ok(voc.ctx.freeShown() && /Guitar/.test(voc.ctx.freeShown().who), 'Vocal shows the take on Guitar');
press(voc);
ok(gtr.clips.length === 1 && !voc.clips.length && !keys.clips.length, 'pressed on Vocal, only Guitar makes a clip');
ok(near(gtr.clips[0].free, 12, 0.3) && gtr.clips[0].bars === 0, 'its length: ' + gtr.clips[0].free.toFixed(2) + ' s');
ok(/free take 0:12/.test(voc.ctx.VIEW.flash.text), 'Vocal says: ' + voc.ctx.VIEW.flash.text + ' ' + voc.ctx.VIEW.flash.sub);
// together: guitar with 50 ms latency + keys, half a second apart
clear(); const k0 = T + 12000; gtr.db = during([k0, k0 + 6000]); for (let i = 0; i < 8; i++) note(k0 + 1000 + i * 500, 400, 60 + i);
to(k0 + 9000); press(keys);
ok(gtr.clips.length === 1 && keys.clips.length === 1 && !voc.clips.length, 'guitar and keys together, vocal silent');
{ const a0 = gtr.reads[0][0], S = (a0 / SR) * 1000 + gtr.ctx.ANCH.o - 50, n0 = keys.clips[0].notes[0];   // song moment of the audio's first sample
  ok(near((k0 + 1000 - S) * 120 / 60000, n0.start_time, 0.02), 'first note lines up with the audio: beat ' + n0.start_time.toFixed(3) + ' vs ' + ((k0 + 1000 - S) * 0.002).toFixed(3));
  ok(keys.clips[0].notes.length === 8 && near(keys.clips[0].notes[7].start_time - n0.start_time, 7, 0.02) && near(n0.duration, 0.8, 0.02), 'all 8 notes, timing kept'); }
// playing on right after a take: only what's new
clear(); const m0 = T + 1000; gtr.db = during([m0, m0 + 4000]); to(m0 + 5000); press(gtr);
ok(gtr.clips.length === 1 && gtr.clips[0].free < 6.2 && !keys.clips.length, 'played on after a take: just the new part, ' + gtr.clips[0].free.toFixed(1) + ' s');
gtr.ctx.takeBack(); go(300); ok(gtr.ctx.JOB.undone, 'Undo reaches the free take');
// switched to bars by hand
clear(); gtr.ctx.onclick === undefined; gtr.ctx.freeoff(1); press(gtr); ok(gtr.bars === 1 && !gtr.clips.length, 'readout switched to bars: a press takes bars'); gtr.ctx.freeoff(0);
// a chord ringing out after the stop is not a take
go(20000); clear(); const r0 = T; all.forEach(d => { d.ctx.FREE.stop = r0; d.ctx.FREE.done = 0; }); gtr.db = t => Math.max(-75, -14 - (t - r0) / 100); go(5000);
ok(gtr.ctx.freeSpan() === null, 'last chord ringing out after the stop: not a take'); press(gtr); ok(gtr.bars === 1, 'so the press takes the bars just played');
// long silence between: only the newest
go(1000); clear(); const q0 = T + 1000; gtr.db = during([q0, q0 + 5000], [q0 + 20000, q0 + 25000]); to(q0 + 27000); press(gtr);
ok(near(gtr.clips[0].free, 7, 0.4), 'after a long pause, only what came after it: ' + gtr.clips[0].free.toFixed(1) + ' s');
// Link Sel and Off
go(20000); clear(); H.user(gtr, 'Link mode', 2); go(500); const s0 = T; gtr.db = voc.db = during([s0, s0 + 3000]); go(5000); press(voc); ok(gtr.clips.length === 1 && !voc.clips.length, 'Link Sel: the selected track only');
go(20000); clear(); H.user(gtr, 'Link mode', 0); go(500); const u0 = T; gtr.db = voc.db = during([u0, u0 + 3000]); go(5000); press(voc); ok(!gtr.clips.length && voc.clips.length === 1, 'Link off: this track only');
// longer than the ring
go(20000); clear(); const v0 = T; voc.db = t => -18 + 6 * Math.sin(t / 300); go(200000); press(voc); ok(voc.clips.length === 1 && voc.clips[0].free > 140 && voc.clips[0].free < 150, 'longer than the memory: the last ' + voc.clips[0].free.toFixed(0) + ' s');
process.exit(bad ? 1 : 0);
