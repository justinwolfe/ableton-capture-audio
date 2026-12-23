// One floating window for the whole set, whichever device's Window button is pressed.
const H = require('./harness.js'); let bad = 0, T = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'ok   ' : 'WRONG', m); };
const go = ms => { T += ms; H.run(T); }, mk = (n, k) => { const d = H.makeDevice(n, k, { Bars: 2, 'Link mode': 3, 'Shared setup': 1 }); H.load(d); return d; };
const A = mk('A', 'audio'), B = mk('B', 'audio'), K = mk('K', 'midi'); go(4000);
const open = () => H.devices.filter(d => d.ctx.WIN.open).map(d => d.name).join('+') || 'none', press = d => { d.ctx.windowbtn(1); go(300); };
press(A); ok(open() === 'A', 'Window on A opens it -> ' + open());
press(B); ok(open() === 'none', 'Window on B closes it -> ' + open());
press(B); ok(open() === 'A', 'B again: it comes back on A, where it was left -> ' + open());
A.ctx.winclosed(); go(300); ok(open() === 'none', 'closed with its own close button -> ' + open());
press(K); ok(open() === 'A', 'from a MIDI track -> ' + open());
const N = mk('N', 'audio'); go(4000); press(N); ok(open() === 'none', 'a device added while it was open knows about it -> ' + open());
press(K); H.devices.splice(H.devices.indexOf(A), 1); A.ctx.WIN.open = false; go(9000);
press(B); ok(open() === 'B', 'the device that showed it was deleted: B opens its own -> ' + open());
B.ctx.winclosed(); go(300); H.devices.splice(H.devices.indexOf(B), 1); press(K); ok(open() === 'K', 'last one is gone and it was closed -> ' + open());
process.exit(bad ? 1 : 0);
