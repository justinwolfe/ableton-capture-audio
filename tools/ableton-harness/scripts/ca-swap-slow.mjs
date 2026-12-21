export const description = 'Replace Capture Audio on a track with the library version in a set where Live stalls: select, wait, delete, wait, load, restore given params';
export const params = { track: 'track name', want: 'object of short param name -> value' };
export default async function ({ ableton, song, h }, args) {
  const name = args.track;
  let t = (await song.get('tracks', false)).find(x=>x.raw.name===name);
  const devs = await t.get('devices', false); const i = devs.findIndex(x=>x.raw.name==='Capture Audio');
  try { await song.view.set('selected_track', t.raw.id); } catch (e) {}
  await h.sleep(12000);
  if (i >= 0) { try { await t.deleteDevice(i); } catch (e) {} await h.sleep(15000); }
  const browser = ableton.application.browser; const ul = await browser.get('user_library');
  async function find(items, parts){ for (const it of items){ if (it.raw.name===parts[0]) { if (parts.length===1) return it; return find(await it.get('children'), parts.slice(1)); } } return null; }
  const dev = await find(ul, ['Presets','Audio Effects','Max Audio Effect','Capture Audio']);
  t = (await song.get('tracks', false)).find(x=>x.raw.name===name);
  if (!(await t.get('devices', false)).some(x=>x.raw.name==='Capture Audio')) { await browser.loadItem(dev); await h.sleep(8000); }
  const d = (await t.get('devices', false)).find(x=>x.raw.name==='Capture Audio');
  const out = {};
  for (const p of await d.get('parameters')) { if (p.raw.name in args.want) await p.set('value', args.want[p.raw.name]); if (p.raw.name in args.want || p.raw.name === 'Pad') out[p.raw.name] = await p.get('value'); }
  return { devices: (await t.get('devices', false)).map(x=>x.raw.name), params: out };
}