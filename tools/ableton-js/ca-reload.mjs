export const description = 'Replace the Capture Audio device on a track with the current file from the User Library (deletes the old instance; settings revert to defaults)';
export const params = { track: 'track name, default CA Test' };
export default async function ({ ableton, song, h }, args) {
  const name = (args && args.track) || 'CA Test';
  const browser = ableton.application.browser;
  const ul = await browser.get('user_library');
  async function find(items, parts){ for (const it of items){ if (it.raw.name===parts[0]) { if (parts.length===1) return it; return find(await it.get('children'), parts.slice(1)); } } return null; }
  const dev = await find(ul, ['Presets','Audio Effects','Max Audio Effect','Capture Audio']);
  const t = (await song.get('tracks', false)).find(x=>x.raw.name===name);
  const devs = await t.get('devices', false);
  for (let i = devs.length-1; i>=0; i--) if (devs[i].raw.name.startsWith('Capture Audio')) await t.deleteDevice(i);
  await song.view.set('selected_track', t.raw.id);
  await browser.loadItem(dev);
  await h.sleep(4000);
  return (await t.get('devices', false)).map(d=>d.raw.name);
}
