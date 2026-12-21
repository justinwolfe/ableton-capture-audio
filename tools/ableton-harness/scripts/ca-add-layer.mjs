export const description = 'Add an empty playback layer track right after a source track (and after its existing layers): No Input, monitor Auto, same output and colour as the source';
export const params = { source: 'source track name', name: 'new track name' };
export default async function ({ song, h }, args) {
  let tr = await song.get('tracks', false);
  const names = tr.map(x => x.raw.name);
  if (names.includes(args.name)) return { skipped: args.name + ' exists' };
  const si = names.indexOf(args.source);
  if (si < 0) throw new Error('no track ' + args.source);
  let at = si + 1;
  while (at < tr.length && names[at].startsWith(args.source + ' L')) at++;
  const src = tr[si];
  const color = await src.get('color'); const out = await src.get('output_routing_type');
  try { await song.createAudioTrack(at); } catch (e) {}
  await h.sleep(14000);
  tr = await song.get('tracks', false);
  const t = tr[at];
  await t.set('name', args.name);
  const ins = await t.get('available_input_routing_types'); await t.set('input_routing_type', ins.find(x => x.display_name === 'No Input'));
  const outs = await t.get('available_output_routing_types'); const o = outs.find(x => x.display_name === out.display_name); if (o) await t.set('output_routing_type', o);
  try { await t.set('color', color.color !== undefined ? parseInt(color.color, 16) : color); } catch (e) {}
  try { await t.set('current_monitoring_state', 'AUTO'); } catch (e) {}
  return { index: at, name: await t.get('name'), input: (await t.get('input_routing_type')).display_name, output: (await t.get('output_routing_type')).display_name, grouped: await t.get('is_grouped'), mon: await t.get('current_monitoring_state'), color: await t.get('color') };
}