export const description = 'Print song position minus clip position (mod loop length) for playing clips on CA* tracks, to check launch phase';
export default async function ({ song, h }, a) {
  const out=[];
  for (let k=0;k<((a&&a.n)||4);k++){
    for (const tr of await song.get('tracks', false)) {
      if (!/^CA /.test(tr.raw.name)) continue;
      for (const s of await tr.get('clip_slots', false)) { const c = await s.get('clip', false); if (!c) continue;
        if (!(await c.get('is_playing'))) continue;
        const [cst, pp, L, sm] = await Promise.all([song.get('current_song_time'), c.get('playing_position'), c.get('loop_end'), c.get('start_marker')]);
        out.push([tr.raw.name, cst.toFixed(2), pp.toFixed(2), ((((cst-pp)%L)+L)%L).toFixed(3), 'sm', sm]); }
    }
    await h.sleep(500);
  }
  return out;
}
