// LiveAPI objects are pooled: however long a set stays open, a device makes only a handful.
const H = require('./harness.js'); let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'ok   ' : 'WRONG', m); };
const d = H.makeDevice('A', 'audio', { Bars: 4, 'Shared setup': 1 }), c = d.ctx; let made = 0;
c.LiveAPI = function (p) { made++; this.id = 7; this._p = p; this.get = k => [this._p + '.' + k]; this.set = (...a) => { this.last = a; }; this.call = (...a) => a.length; this.getcount = () => 2;
  Object.defineProperty(this, 'path', { get: () => '"' + this._p + '"', set: v => { this._p = v; this.id = 7; } }); Object.defineProperty(this, 'unquotedpath', { get: () => this._p }); };
let t = 0; const go = ms => { t += ms; H.run(t); c.releaseLive(); };
H.load(d); go(100); made = 0; c.POOL.length = 0; c.HELD.length = 0;
const a = c.live('live_set tracks 1'), b = c.live('live_set tracks 2');
ok(a.get('name')[0] === 'live_set tracks 1.name' && b.get('name')[0] === 'live_set tracks 2.name' && b.unquotedpath === 'live_set tracks 2' && a.call('x', 1, 2) === 3 && a.getcount('devices') === 2, 'two handles, two objects');
go(3000); ok(a.id === 7, 'still good after 3 s'); go(6000);
const e = c.live('live_set tracks 9'); ok(made === 2 && e.get('name')[0] === 'live_set tracks 9.name', 'an old object is used again');
a.set('name', 'oops'); b.set('name', 'oops'); ok(+a.id === 0 && +a.get('x') === 0 && a.call('delete_track', 1) === 0 && c.POOL.concat(c.HELD.map(h => h[1].o)).every(o => !o.last), 'an old handle is dead and can\'t touch anything');
const w = c.keepLive(c.live('live_set tracks 3'), 20000); go(9000); go(9000); ok(w.get('name')[0] === 'live_set tracks 3.name', 'kept for a slow launch: still good after 18 s'); go(9000); ok(+w.id === 0, 'and then released');
go(9000); made = 0; const m0 = c.liveMade;
for (let i = 0; i < 5000; i++) { for (let k = 0; k < 6; k++) c.live('live_set tracks ' + k); go(5000); }
ok(made <= 14, '30,000 lookups over 7 hours -> ' + made + ' new objects');
process.exit(bad ? 1 : 0);
