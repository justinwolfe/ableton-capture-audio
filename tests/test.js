const H = require('./harness.js');
const SRC = process.argv[2];
const show = (label) => { console.log('--', label); for (const d of H.devices) { const c = d.ctx; console.log('  ' + d.name.padEnd(8), 'lat=' + c.P.latencyMs, 'mon=' + c.P.hear, 'link=' + c.P.group, 'launch=' + c.P.launch, 'snap=' + c.P.snap, 'pad=' + c.P.pad, ' own=' + Object.keys(c.SHARE.own).filter(k => c.SHARE.own[k]).join(','), ' cfg=' + c.SHARE.cfg, 'ready=' + c.SHARE.ready); } };
// Scenario 1: upgrade. Three old devices (no Shared setup stored), Vocal monitors via interface.
const base = { 'Latency': 56.76, 'Link mode': 2, 'Launch': 1, 'Snap': 1, 'Padding': 2 };
const vocal = H.makeDevice('Vocal', 'audio', Object.assign({}, base, { 'Monitor': 1 }));
const guitar = H.makeDevice('Guitar', 'audio', Object.assign({}, base, { 'Monitor': 0 }));
const bass = H.makeDevice('Bass', 'audio', Object.assign({}, base, { 'Monitor': 0 }));
for (const d of [vocal, guitar, bass]) H.load(d);
H.run(3000); show('1. upgrade: Vocal should own Monitor only');
// Scenario 2: shared change propagates; owned one doesn't follow
H.user(guitar, 'Monitor', 1); H.run(4000); show('2. Guitar Monitor -> Interface: Bass follows, Vocal (own) stays 1');
H.user(guitar, 'Monitor', 0); H.user(bass, 'Snap', 3); H.run(5000); show('3. Monitor back to Live; Bass Snap -> Down: all follow');
// Scenario 4: Own then back to All
H.user(bass, 'Own Pad', 1); H.run(5200); H.user(bass, 'Padding', 4); H.run(5400); show('4. Bass Pad own -> 8 bars: others stay 2 bars');
H.user(bass, 'Own Pad', 0); H.run(6500); show('5. Bass Pad back to All: takes 2 bars again');
// Scenario 6: calibration-like latency change on Vocal (own monitor only) -> shared latency
H.user(vocal, 'Latency', 60.5); H.run(7000); show('6. Vocal latency 60.5 -> everyone');
// Scenario 7: a new device added later (defaults) joins the set's values, owns nothing
const keys = H.makeDevice('Keys', 'audio', { 'Latency': 56.75, 'Monitor': 0, 'Link mode': 1, 'Launch': 1, 'Snap': 1, 'Padding': 2 });
H.load(keys); H.run(10000); show('7. new device joins: takes lat 60.5, link Sel, snap Down; owns nothing');
// Scenario 8: a MIDI device: latency separate, monitor n/a, others shared
const notes = H.makeDevice('Notes', 'midi', { 'Latency': 0, 'Link mode': 1, 'Launch': 1, 'Snap': 1, 'Padding': 2 });
H.load(notes); H.run(13000); show('8. Capture Notes joins: lat stays 0, link/snap shared');
H.user(notes, 'Latency', 3.2); H.run(13500); show('9. Notes latency 3.2: audio devices unaffected');
// Scenario 10: reload of a set saved after the upgrade (all configured): nothing changes
const saved = H.devices.map(d => ({ name: d.name + '*', kind: d.kind, params: Object.assign({}, d.params) }));
H.devices.length = 0;
for (const s of saved) { const d = H.makeDevice(s.name, s.kind, s.params); H.load(d); }
H.run(17000); show('10. set reopened: same values and owns as before');
