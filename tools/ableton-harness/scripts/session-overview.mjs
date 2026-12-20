export const description =
  "Snapshot of the set: tempo, time signature, transport, scenes, and every track/return with mixer state and devices.";
export const params = {};

const safe = (p) => p.catch(() => null);

async function trackInfo(t) {
  const [mute, solo, arm, canArm, mixer, devices, isMidi, grouped] = await Promise.all([
    safe(t.get("mute", false)),
    safe(t.get("solo", false)),
    safe(t.get("arm", false)),
    safe(t.get("can_be_armed", false)),
    safe(t.get("mixer_device", false)),
    safe(t.get("devices", false)),
    safe(t.get("has_midi_input", false)),
    safe(t.get("is_grouped", false)),
  ]);
  let volume = null, pan = null, sends = [];
  if (mixer) {
    const [v, p, s] = await Promise.all([safe(mixer.get("volume", false)), safe(mixer.get("panning", false)), safe(mixer.get("sends", false))]);
    [volume, pan] = await Promise.all([v ? safe(v.get("value", false)) : null, p ? safe(p.get("value", false)) : null]);
    sends = s ? await Promise.all(s.map((x) => safe(x.get("value", false)))) : [];
  }
  return {
    id: t.raw.id,
    name: t.raw.name,
    kind: isMidi ? "midi" : "audio/other",
    grouped,
    mute,
    solo,
    arm: canArm ? arm : null,
    volume,
    pan,
    sends,
    devices: (devices ?? []).map((d) => d.raw.name),
  };
}

export default async function ({ song }) {
  const [tempo, num, den, playing, tracks, returns, scenes] = await Promise.all([
    song.get("tempo", false),
    song.get("signature_numerator", false),
    song.get("signature_denominator", false),
    song.get("is_playing", false),
    song.get("tracks", false),
    song.get("return_tracks", false),
    song.get("scenes", false),
  ]);
  return {
    tempo,
    time_signature: `${num}/${den}`,
    is_playing: playing,
    scene_count: scenes.length,
    tracks: await Promise.all(tracks.map((t, i) => trackInfo(t).then((x) => ({ index: i, ...x })))),
    returns: await Promise.all(returns.map(trackInfo)),
  };
}
