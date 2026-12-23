// Runs N copies of capture_audio.js with stubbed Max/Live globals and a shared message bus.
const fs = require('fs'), vm = require('vm');
const SRC = fs.readFileSync(process.argv[2], 'utf8');
let clock = 0; const timers = [];
function later(ms, fn) { timers.push({ t: clock + ms, fn }); }
function run(until) { for (;;) { timers.sort((a, b) => a.t - b.t); const x = timers[0]; if (!x || x.t > until) break; timers.shift(); clock = x.t; x.fn(); } clock = until; }
const devices = [];
function makeDevice(name, kind, params) {
  const d = { name, kind, sent: [], params: Object.assign({}, params) };
  const stub = new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => 0 : stub, apply: () => stub, construct: () => stub });
  const ctx = {
    console, Math, JSON, Date: { now: () => clock }, Float32Array, Uint8Array, Float64Array, Array, Object, String, Number, isNaN, parseInt, parseFloat,
    post() {}, outlet(o, ...a) { d.sent.push(a); if (a[0] === 'barsparam') { d.params['Bars'] = a[1]; deliverParam(d, 'Bars', a[1]); } if (a[0] === 'tp' && a[1] === 'script' && a[2] === 'send') { d.params[a[3]] = a[4]; deliverParam(d, a[3], a[4]); } },
    messnamed(bus, sel, ...a) { for (const x of devices) later(0, () => { if (typeof x.ctx[sel] === 'function') x.ctx[sel](...a); }); },
    LiveAPI: function () { return { id: 0, get() { return [0]; }, getcount() { return 0; }, call() {}, set() {} }; },
    Task: function (fn) { return { interval: 0, repeat() {}, cancel() {}, schedule() {} }; },
    mgraphics: stub, max: stub, Buffer: function () { return stub; }, Dict: function () { return stub; }, File: function () { return stub; }, Global: function () { return {}; },
    jsarguments: [], inlets: 1, outlets: 1, autowatch: 0,
  };
  ctx.this = ctx; ctx.globalThis = ctx;
  vm.createContext(ctx);
  const pre = kind === 'midi' ? 'var MODE = "midi";\n' : '';
  vm.runInContext(pre + SRC, ctx);
  ctx.later = later;   // use the simulated scheduler
  d.ctx = ctx; devices.push(d);
  return d;
}
// a control's value reaching the script, as Live would deliver it
const HANDLER = { 'Latency': 'latency', 'Monitor': 'hear', 'Link mode': 'link', 'Launch': 'launch', 'Snap': 'snap', 'Padding': 'padding', 'Bars': 'bars', 'Shared setup': 'sharecfg' };
function deliverParam(d, name, v) {
  if (name.startsWith('Own ')) { const key = { 'Own Latency': 'latency', 'Own Monitor': 'monitor', 'Own Link': 'link', 'Own Launch': 'launch', 'Own Snap': 'snap', 'Own Pad': 'pad' }[name]; later(0, () => d.ctx.own(key, v)); return; }
  if (/^Length /.test(name)) { later(0, () => d.ctx.lengthbtn(+name.slice(7), v)); return; }
  if (HANDLER[name]) later(0, () => d.ctx[HANDLER[name]](v));
}
function load(d) {  // stored values arrive, then the device is ready
  for (const [k, v] of Object.entries(d.params)) deliverParam(d, k, v);
  later(5, () => { d.ctx.ready(); });
}
function user(d, name, v) { d.params[name] = v; deliverParam(d, name, v); }
function snapshot() { return devices.map(d => d.name + ': ' + ['latency', 'monitor', 'link', 'launch', 'snap', 'pad'].map(k => k + '=' + d.ctx.eval_(k)).join(' ')); }
module.exports = { makeDevice, load, user, run, devices, now: () => clock };
