export const description = 'Set Capture Audio params on a track, press Capture, report the clips on CA* tracks';
export const params = { track: 'default CA Test', bars: 'Bars index 0-4 (1,2,4,8,16)', end: '0 auto 1 last 2 next', dest: '0 this 1 free 2 new 3 new+fx', launch: '0/1', latency: 'ms', link: '0 off 1 all 2 sel', wait: 'ms after press' };
export default async function ({ song, h }, a) {
  a = a || {};
  const t = (await song.get('tracks', false)).find(x=>x.raw.name===(a.track||'CA Test'));
  const d = (await t.get('devices', false)).find(x=>x.raw.name==='Capture Audio');
  const ps = await d.get('parameters');
  const P = n => ps.find(p=>p.raw.name===n);
  if (a.bars!==undefined) await P('Bars').set('value', a.bars);
  if (a.end!==undefined) await P('End').set('value', a.end);
  if (a.dest!==undefined) await P('Dest').set('value', a.dest);
  if (a.launch!==undefined) await P('Launch').set('value', a.launch);
  if (a.latency!==undefined) await P('Latency').set('value', a.latency);
  if (a.link!==undefined) await P('Link').set('value', a.link);
  const before = await song.get('current_song_time');
  await P('Capture').set('value',1); await h.sleep(60); await P('Capture').set('value',0);
  await h.sleep(a.wait || 1500);
  const tracks = await song.get('tracks', false);
  const out = [];
  for (const tr of tracks) {
    if (!/^CA /.test(tr.raw.name)) continue;
    const slots = await tr.get('clip_slots', false);
    for (let i=0;i<slots.length;i++){ const c = await slots[i].get('clip', false); if (!c) continue; const o={track:tr.raw.name, slot:i};
      for (const p of ['name','length','loop_end','start_marker','sample_length','is_playing','is_triggered','playing_position']) o[p]=await c.get(p).catch(e=>'ERR');
      const wm = await c.get('warp_markers'); o.wm = wm.map(m=>[m.beat_time, Math.round(m.sample_time*48000)]); out.push(o);} }
  return { before, after: await song.get('current_song_time'), clips: out };
}
