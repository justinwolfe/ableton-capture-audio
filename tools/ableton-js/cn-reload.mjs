export const description = 'Test helper: replace a capture device (Capture Notes by default) on a track with the current library file, keeping its settings';
export const params = { track: 'track name', device: 'Capture Notes or Capture Audio' };
export default async function ({ ableton, song, h }, args) {
  const name = (args && args.track) || 'CN Test';
  const devName = (args && args.device) || 'Capture Notes';
  const path = devName === 'Capture Notes' ? ['Presets','MIDI Effects','Max MIDI Effect','Capture Notes'] : ['Presets','Audio Effects','Max Audio Effect','Capture Audio'];
  const browser = ableton.application.browser;
  const ul = await browser.get('user_library');
  async function find(items, parts){ for (const it of items){ if (it.raw.name===parts[0]) { if (parts.length===1) return it; return find(await it.get('children'), parts.slice(1)); } } return null; }
  const dev = await find(ul, path);
  let t = (await song.get('tracks', false)).find(x=>x.raw.name===name);
  const armed = await t.get('arm').catch(()=>false);
  let devs = await t.get('devices', false);
  const keep = ['Dest','End','Latency','Launch','Link','Monitor','Bars','Snap'];
  const saved = {};
  for (let i = devs.length-1; i>=0; i--) if (devs[i].raw.name.startsWith(devName)) {
    for (const p of await devs[i].get('parameters')) if (keep.includes(p.raw.name)) saved[p.raw.name] = await p.get('value');
    try { await t.deleteDevice(i); } catch (e) {}
    await h.sleep(2000);
  }
  await song.view.set('selected_track', t.raw.id);
  await browser.loadItem(dev);
  await h.sleep(4000);
  t = (await song.get('tracks', false)).find(x=>x.raw.name===name);
  const d = (await t.get('devices', false)).find(x=>x.raw.name===devName);
  for (const p of await d.get('parameters')) if (p.raw.name in saved) await p.set('value', saved[p.raw.name]);
  if (armed) { try { await t.set('arm', true); } catch (e) {} }
  return { devices: (await t.get('devices', false)).map(x=>x.raw.name), restored: saved };
}
