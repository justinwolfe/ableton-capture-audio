// Undo finds its own clip after other tracks have come and gone, and never takes someone else's.
const H = require('./harness.js'); let bad = 0; const ok = (c, m) => { if (!c) bad++; console.log(c ? 'ok   ' : 'WRONG', m); };
let set; const T = (name, ...clips) => ({ name, clips: [clips[0] || null, clips[1] || null, null] });
function api(path) {
  const m = /^live_set(?: tracks (\d+)(?: clip_slots (\d+)( clip)?)?)?$/.exec(path), t = m && m[1] !== undefined ? set[+m[1]] : null, c = t && m[2] !== undefined ? t.clips[+m[2]] : null;
  const exists = path === 'live_set' || (t && (m[2] === undefined || !m[3] || c));
  return { id: exists ? 5 : 0, path, unquotedpath: path, set() {}, getcount: k => k === 'tracks' ? set.length : k === 'clip_slots' ? 3 : 0,
    get: k => [k === 'name' ? (m && m[3] ? c : t && t.name) : k === 'has_clip' ? (c ? 1 : 0) : 0],
    call: (f, i) => { if (f === 'delete_track') set.splice(i, 1); if (f === 'delete_clip') t.clips[+m[2]] = null; } };
}
const mk = (n, k) => { const d = H.makeDevice(n, k, { Bars: 4, 'Shared setup': 1 }); H.load(d); d.ctx.live = api; return d.ctx; };
const g = mk('Guitar', 'audio'), k = mk('Keys', 'midi'); let now = 0; const go = ms => { now += ms; H.run(now); }; go(4000);
const last = (c, tr, slot, name, created) => { c.LAST = { job: 'j1', slotPath: 'live_set tracks ' + tr + ' clip_slots ' + slot, clipName: name, trackPath: 'live_set tracks ' + tr, trackName: set[tr].name, created }; c.JOB = { id: 'j1', mode: 3, got: {} }; };
const show = () => set.map(t => t.name + (t.clips.some(x => x) ? '[' + t.clips.filter(x => x) + ']' : '')).join(' ');
// keys captured first, then the guitar layer was added to its left
set = [T('Guitar'), T('Keys'), T('Keys L1', null, '4 bars A')]; last(k, 2, 1, '4 bars A', true); set.splice(1, 0, T('Guitar L1', null, '4 bars A')); last(g, 1, 1, '4 bars A', true);
g.undoLast('j1'); k.undoLast('j1'); go(1000); ok(show() === 'Guitar Keys', 'both layers go, whichever was made first -> ' + show());
set = [T('Guitar'), T('Keys'), T('Keys L1', null, '4 bars A')]; last(k, 2, 1, '4 bars A', true); set.splice(1, 0, T('Guitar L1', null, '4 bars A')); last(g, 1, 1, '4 bars A', true);
k.undoLast('j1'); g.undoLast('j1'); go(1000); ok(show() === 'Guitar Keys', 'the other way round -> ' + show());
// the old track number now holds another track with a clip of the same name
set = [T('Guitar'), T('Keys L1', '4 bars A')]; last(k, 1, 0, '4 bars A', true); set.splice(1, 0, T('Guitar L1', '4 bars A'));
k.undoLast('j1'); go(1000); ok(show() === 'Guitar Guitar L1[4 bars A]', 'the neighbour\'s clip is left alone -> ' + show());
set = [T('Keys'), T('Keys L1', '4 bars A', 'mine')]; last(k, 1, 0, '4 bars A', true); set.unshift(T('New'));
k.undoLast('j1'); go(1000); ok(show() === 'New Keys Keys L1[mine]', 'a layer with something else on it stays -> ' + show());
set = [T('Keys'), T('Keys L1', '4 bars A')]; last(k, 1, 0, '4 bars A', true); set[1] = T('Keys L1', 'other');
k.undoLast('j1'); go(1000); ok(show() === 'Keys Keys L1[other]' && /already gone/.test(k.VIEW.status), 'clip replaced: nothing is touched');
process.exit(bad ? 1 : 0);
