// Bar lines on short files (Live marks start and end) and long ones (only the start), against a model of
// Live's rules: beats and time both ascend, no stretch over 999 BPM or under 5, the last marker stays.
const H = require('./harness.js'); let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'ok   ' : 'WRONG', m); };
const d = H.makeDevice('G', 'audio', { Bars: 4 }); H.load(d); const c = d.ctx;
function clip(fileSec, long, bpm) {
  let m = long ? [[0, 0]] : [[0, 0], [fileSec * bpm / 60, fileSec]], refused = 0;
  const fine = a => a.every((x, i) => !i || (x[0] > a[i - 1][0] && x[1] > a[i - 1][1] && (b => b >= 5 && b <= 999)((x[0] - a[i - 1][0]) * 60 / (x[1] - a[i - 1][1]))));
  const at = b => m.findIndex(x => Math.abs(x[0] - b) < 1e-6), put = a => { a.sort((x, y) => x[1] - y[1]); if (fine(a)) m = a; else refused++; };
  return { id: 5, get refused() { return refused; }, real: () => m, get: () => [JSON.stringify({ warp_markers: m.concat([[m[m.length - 1][0] + 1 / 32, m[m.length - 1][1] + 0.02]]).map(x => ({ beat_time: x[0], sample_time: x[1] })) })],
    call: (f, a, b) => { if (f === 'remove_warp_marker') { const i = at(a); if (i >= 0 && m.length > 1 && i < m.length - 1) m = m.filter((_, k) => k !== i); }
      else if (f === 'add_warp_marker') put(m.filter(x => Math.abs(x[1] - a.sample_time) > 1e-9).concat([[a.beat_time, a.sample_time]]));
      else if (f === 'move_warp_marker') { const i = at(a); if (i >= 0) put(m.map((x, k) => k === i ? [x[0] + b, x[1]] : x)); } } };
}
for (const [bars, pre, post, bpm] of [[16, 8, 8, 94], [16, 8, 7.4, 122], [16, 0, 0, 60], [16, 2, 0, 70], [16, 8, 0, 84]]) {
  const s = b => (b + pre * 4) * 60 / bpm, mk = []; for (let b = -pre; b <= bars; b++) mk.push({ beat: b * 4, sec: s(b * 4) });
  const meta = { fileSec: s((bars + post) * 4), tailBeat: (bars + post) * 4 }, k = clip(meta.fileSec, true, bpm);
  const r = c.setWarpMarkers(k, mk, meta), e = k.real()[k.real().length - 1];
  ok(r && k.refused === 0 && Math.abs(e[0] - meta.tailBeat) < 1e-6, `long file, ${meta.fileSec.toFixed(0)} s: ${bars} bars, ${pre} before, ${post} after, ${bpm} BPM -> ${k.real().length} markers, file ends on beat ${e[0].toFixed(1)}`);
}
for (const [bars, pre, post, bpm, guess] of [[4, 0, 0, 94, 94], [4, 0, 0, 94, 120], [2, 2, 1.2, 94, 94], [8, 2, 2, 122, 61], [1, 0, 0, 60, 90]]) {
  const s = b => (b + pre * 4) * 60 / bpm, mk = []; for (let b = -pre; b <= bars; b++) mk.push({ beat: b * 4, sec: s(b * 4) });
  const meta = { fileSec: s((bars + post) * 4), tailBeat: (bars + post) * 4 }, k = clip(meta.fileSec, false, guess), r = c.setWarpMarkers(k, mk, meta), e = k.real()[k.real().length - 1];
  ok(r && Math.abs(e[0] - meta.tailBeat) < 1e-6, `short file, ${meta.fileSec.toFixed(0)} s: ${bars} bars, ${pre} before, ${post} after, Live guessed ${guess} for ${bpm} BPM -> file ends on beat ${e[0].toFixed(2)}`);
}
process.exit(bad ? 1 : 0);
