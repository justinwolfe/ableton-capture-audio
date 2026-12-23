// The length row: exactly one lit, choosing a length never captures, the round buttons do.
const H = require('./harness.js'); let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'ok   ' : 'WRONG', m); };
const d = H.makeDevice('t', 'audio', {}), c = d.ctx; let taken = [];
c.trigger = nb => taken.push(nb || c.P.bars); c.timing = () => ({ barLen: 4, playing: true }); c.newest = () => null;
c.outlet = (o, ...a) => { if (a[0] === 'barsparam') c.later(0, () => c.bars(a[1])); if (a[0] === 'tp' && /^Length /.test(a[3])) { lit[+a[3].slice(7)] = a[4]; c.later(0, () => c.lengthbtn(+a[3].slice(7), a[4])); } };
const lit = { 1: 0, 2: 0, 4: 0, 8: 0, 16: 0 }, on = () => Object.keys(lit).filter(k => lit[k]).join(',');
const click = (nb) => { lit[nb] = lit[nb] ? 0 : 1; c.lengthbtn(nb, lit[nb]); };
let T = 0; const go = ms => { T += ms; H.run(T); };
c.bars(3); for (const n in lit) c.lengthbtn(+n, 0); c.ready(); go(2000);
ok(on() === '8' && c.P.bars === 8, 'set saved with 8 bars -> lit ' + on());
click(2); go(100); ok(on() === '2' && c.P.bars === 2 && !taken.length, 'choose 2 -> lit ' + on() + ', captured nothing');
click(2); go(100); ok(on() === '2' && c.P.bars === 2 && !taken.length, 'click the lit one again -> stays lit');
c.quick(16, 1); go(700); ok(on() === '16' && taken.join() === '16', 'round button 16 -> captured ' + taken + ', lit ' + on());
c.pressed(1); go(700); ok(taken.join() === '16,16', 'CAPTURE then takes the same length');
c.bars(0); go(100); ok(on() === '1', 'Push/automation -> lit ' + on());
process.exit(bad ? 1 : 0);
