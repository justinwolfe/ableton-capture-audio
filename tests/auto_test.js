// Link: Auto on level curves from real captures (tests/levels.json: tenths of dB RMS, 100 ms frames).
// Not playing: idle bass input (hum at -38 dB), guitar bleed in the vocal mic, idle guitar, silence.
const fs = require('fs'), H = require('./harness.js');
const c = H.makeDevice('t', 'audio', {}).ctx, L = JSON.parse(fs.readFileSync(__dirname + '/levels.json'));
const idleGuitar = /Guitar 2026122(0-1101|0-1102|0-1103|0-1104|0-1605|0-1606|0-1609|0-1613|0-1616|0-1624|0-170536|0-190512)/;
let bad = 0, n = 0; const near = [];
for (const floorName of ['learned', 'none']) for (const [name, t] of Object.entries(L)) {
  if (/170352/.test(name)) continue;                       // pedal debugging: nobody knows if this was playing
  const lv = t.map(x => x / 10), track = name.split(' 2')[0];
  // learned floor: 2nd percentile over all of that track's captures
  const all = Object.entries(L).filter(([k]) => k.startsWith(track)).flatMap(([, v]) => v.map(x => x / 10));
  const want = track === 'Guitar' && !idleGuitar.test(name);
  const r = c.judgeLevels(lv, 0.1, floorName === 'learned' ? c.percentile(all, 0.02) : null);
  n++; if (r.on !== want) { bad++; console.log('WRONG', floorName, name, JSON.stringify(r), 'want', want); }
  if (floorName === 'learned') near.push([want, r.sec, name, r.why]);
}
console.log(`${n - bad}/${n} right`);
near.sort((a, b) => a[1] - b[1]);
console.log('closest calls, playing:', near.filter(x => x[0]).slice(0, 3).map(x => `${x[2]} ${x[1].toFixed(1)}s`).join('; '));
console.log('closest calls, not playing:', near.filter(x => !x[0]).slice(-3).map(x => `${x[2]} ${x[1].toFixed(1)}s ${x[3]}`).join('; '));
// synthetic edge cases
const rep = (v, k) => Array(k).fill(v), wob = (v, k) => Array.from({ length: k }, (_, i) => v + (i % 3) * 1.5);
const cases = [
  ['ringing tail from before the window', [...Array.from({ length: 25 }, (_, i) => -15 - i * 1.2), ...rep(-63, 55)], -63, false],
  ['held pad through the whole window', wob(-25, 80), -70, true],
  ['one hit', [...rep(-63, 40), -12, -26, ...rep(-63, 38)], -63, true],
  ['bass played over the hum', [...rep(-38, 40), ...wob(-20, 20), ...rep(-38, 20)], -38, true],
  ['continuous playing, no gaps, floor known', wob(-22, 80), -63, true],
  ['digital silence', rep(-140, 80), -140, false],
  ['singing at -30', [...rep(-85, 20), ...wob(-32, 40), ...rep(-80, 20)], -86, true],
];
for (const [nm, lv, fl, want] of cases) { const r = c.judgeLevels(lv, 0.1, fl); if (r.on !== want) bad++; console.log(r.on === want ? 'ok   ' : 'WRONG', nm, '->', r.on, r.why); }
process.exit(bad ? 1 : 0);
