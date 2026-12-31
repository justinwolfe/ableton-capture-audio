// Bars that begin exactly where playback was started (bar 1, no latency to move the line) are found.
const H = require('./harness.js'), c = H.makeDevice('G', 'audio', {}).ctx, F = 48000 * 150;
let bad = 0; const ok = (x, m) => { if (!x) bad++; console.log(x ? 'ok   ' : 'WRONG', m); };
c.sr = 48000; c.frames = () => F;
const inc = 2 / 48000, t0 = 1000000, stop = t0 + 48000 * 9, at = i => i < t0 ? 0 : Math.min(i, stop) * inc - t0 * inc;   // stopped at 0, 9 s at 120, stopped
c.readBack = (ch, end, n) => { const a = new Float32Array(n); for (let k = 0; k < n; k++) a[k] = at(end - n + k); return a; };
const run = T => c.walkTargets({ tempo: 120 }, { pos: at(stop), v: Math.fround(at(stop)), idx: stop + 90000 }, T).found;
let f = run([16, 12, 8, 4, 0]); ok(Math.abs(f[4] - t0) < 50 && Math.abs(f[0] - (t0 + 384000)) < 50, 'bars 1-4 from the very start: ' + (f[4] - t0) + ', ' + (f[0] - t0 - 384000));
f = run([16, 12, 8, 4, 0, -4]); ok(f[5] === undefined, 'nothing before the start is invented');
process.exit(bad ? 1 : 0);
