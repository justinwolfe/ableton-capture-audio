export const description = 'Measure how long Live stays unresponsive after creating (and then deleting) a plain audio track at the end of the set';
export const params = { trials: 'number of create/delete rounds (default 2)' };
export default async function ({ song, h }, args) {
  const trials = (args && args.trials) || 2;
  async function waitResponsive(t0) {
    for (;;) { try { await song.get('tempo'); return Date.now() - t0; } catch (e) { if (Date.now() - t0 > 90000) return -1; } }
  }
  const out = [];
  for (let k = 0; k < trials; k++) {
    let t0 = Date.now();
    try { await song.createAudioTrack(-1); } catch (e) {}
    const create = await waitResponsive(t0);
    await h.sleep(3000);
    const n = (await song.get('tracks', false)).length;
    t0 = Date.now();
    try { await song.deleteTrack(n - 1); } catch (e) {}
    const del = await waitResponsive(t0);
    out.push({ createMs: create, deleteMs: del });
    await h.sleep(3000);
  }
  return { trials: out, tracks: (await song.get('tracks', false)).length };
}