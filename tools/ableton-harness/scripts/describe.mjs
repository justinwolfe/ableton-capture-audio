export const description =
  "Explore Live's API: list every property, observable property and function Live exposes on the song, a track, or a track's device.";
export const params = {
  target: "'song' (default), or a track name / 0-based index",
  device: "number, optional — 0-based device index on that track",
};

export default async function ({ song, h }, args) {
  const target = args.target ?? "song";
  if (target === "song") return h.describe(song);
  const t = await h.track(target);
  if (args.device === undefined) return h.describe(t);
  const devices = await t.get("devices", false);
  const d = devices[args.device];
  if (!d) throw new Error(`Track has ${devices.length} devices`);
  return { device: d.raw.name, ...(await h.describe(d)) };
}
