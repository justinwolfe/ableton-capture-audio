// The capture length is the same on every device in the set.
const H = require('./harness.js'); let bad = 0, T = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'ok   ' : 'WRONG', m); };
const go = ms => { T += ms; H.run(T); }, mk = (n, k, bars, cfg, link) => { const d = H.makeDevice(n, k, { Bars: bars, 'Link mode': link === undefined ? 2 : link, Launch: 1, Snap: 1, Padding: 2, Latency: 0, 'Shared setup': cfg }); H.load(d); return d; };
const L = () => H.devices.map(d => d.ctx.P.bars).join(), lit = () => H.devices.map(d => [1, 2, 4, 8, 16].filter(n => +d.params['Length ' + n]).join('+')).join();
for (const cfg of [0, 1]) { H.devices.length = 0; mk('Vocal', 'audio', 2, cfg); mk('Guitar', 'audio', 0, cfg); mk('Bass', 'audio', 2, cfg); mk('K1', 'midi', 2, cfg); mk('K2', 'midi', 2, cfg); go(9000);
  ok(L() === '4,4,4,4,4' && lit() === L(), `your set (Guitar saved at 1, others 4; ${cfg ? 'already' : 'not yet'} on shared settings) -> ${L()}`);
  ok(!H.devices.some(d => d.ctx.SHARE.own.bars), '  nobody keeps its own'); }
const [voc, gtr, bass, k1] = H.devices;
H.user(gtr, 'Length 8', 1); go(500); ok(L() === '8,8,8,8,8' && lit() === L(), 'choose 8 on Guitar -> ' + L());
k1.ctx.trigger = () => {}; k1.ctx.quick(2, 1); go(500); ok(L() === '2,2,2,2,2' && lit() === L(), 'round 2-bar button on Keys -> ' + L());
H.user(bass, 'Link mode', 0); H.user(bass, 'Bars', 4); go(500); ok(L() === '16,16,16,16,16', 'Link Off, set through Push -> ' + L());
mk('New', 'audio', 2, 0); go(9000); ok(L() === '16,16,16,16,16,16', 'a new device joins -> ' + L());
mk('Copy', 'audio', 0, 1); go(9000); ok(L() === '16,16,16,16,16,16,16' && lit() === L(), 'a pasted track saved at 1 bar joins -> ' + L());
H.devices.length = 0; mk('A', 'audio', 3, 1); mk('B', 'audio', 1, 1); go(9000); ok(new Set(L().split(',')).size === 1, 'two devices that disagree still end up equal -> ' + L());
H.devices.length = 0; mk('A', 'audio', 3, 1); go(400); mk('B', 'audio', 0, 1); go(1500); mk('C', 'audio', 0, 1); go(9000); ok(new Set(L().split(',')).size === 1, 'loading one after another -> ' + L());
process.exit(bad ? 1 : 0);
