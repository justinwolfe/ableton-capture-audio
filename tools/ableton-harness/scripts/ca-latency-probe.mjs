export const description = 'Latency probe: natively record an input on the "CA Test" track while Capture Audio also captures it. Compare the two files with tools/measure_latency.py';
export const params = { channel: 'input channel display name, e.g. "5 Scarlett 1"', latency: 'ms to set on the device first (use 0 to measure)' };
export default async function ({ song, h, scripts }, a) {
  const tr = await song.get('tracks', false);
  const t = tr.find(x=>x.raw.name==='CA Test');
  const types = await t.get('available_input_routing_types');
  await t.set('input_routing_type', types.find(x=>x.display_name==='Ext. In'));
  await h.sleep(300);
  const ch = await t.get('available_input_routing_channels');
  await t.set('input_routing_channel', ch.find(c=>c.display_name===a.channel));
  const d=(await t.get('devices', false)).find(x=>x.raw.name==='Capture Audio');
  const ps = await d.get('parameters');
  for (const [k,v] of [['Link',0],['Dest',0],['Launch',0]]) await ps.find(p=>p.raw.name===k).set('value', v);
  if (a.latency!==undefined) await ps.find(p=>p.raw.name==='Latency').set('value', a.latency);
  if (!(await song.get('is_playing'))) await song.sendCommand('start_playing');
  await h.sleep(9000); // let the ring fill with this input
  await t.set('arm', true);
  const slots = await t.get('clip_slots', false);
  let si = -1; for (let i=slots.length-1;i>=0;i--) if (!(await slots[i].get('has_clip'))) { si=i; break; }
  const s = slots[si];
  await s.fire();
  await h.sleep(12000);
  await s.fire();
  for (let i=0;i<40;i++){ await h.sleep(250); if (!(await s.get('is_recording'))) break; }
  await h.sleep(150);
  const r = await scripts.run('ca-test-capture', {track:'CA Test', bars: 1, end: 1, dest: 0, launch: 0, wait: 2000});
  await t.set('arm', false);
  const c = await s.get('clip', false);
  return { recPath: await c.get('file_path'), recLenBeats: await c.get('length'), tempo: await song.get('tempo'), capturedAtBeat: r.before,
           next: 'python3 tools/measure_latency.py "<recPath>" "<newest CA Test capture>" 16 <tempo>' };
}
