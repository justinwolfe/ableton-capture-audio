// predictEnd (End: auto) across press positions. Beats from song start, 4/4 (bar = 4 beats); bar N starts at beat 4(N-1).
const H = require('./harness.js');
const d = H.makeDevice('t', 'audio', {}); const c = d.ctx;
const bar = b => 'bar ' + (b / 4 + 1);
const cases = [[4, 32.2], [4, 32.9], [4, 34.5], [4, 39.9], [4, 40.1], [4, 47.5], [4, 6.0], [1, 32.5], [1, 33.9], [2, 34.0], [16, 70], [16, 100]];
c.P.endMode = 0;
for (const [nb, pos] of cases) {
  const E = c.predictEnd(pos, 4, true, nb);
  console.log(`${nb} bars, pressed at bar ${(pos / 4 + 1).toFixed(2)} -> bars ${E / 4 - nb + 1}-${E / 4}${E > pos ? ' (waits)' : ''}`);
}
const Es = c.predictEnd(38.5, 4, false, 4), Es2 = c.predictEnd(33.0, 4, false, 4);
console.log(`stopped at bar ${(38.5/4+1).toFixed(2)}, 4 bars -> bars ${Es/4-3}-${Es/4}; stopped at bar ${(33/4+1).toFixed(2)} -> bars ${Es2/4-3}-${Es2/4}`);
