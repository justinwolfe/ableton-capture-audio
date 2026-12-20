export const description =
  "Set mixer state on one track in a single undo step: volume (0–1, Live's fader scale; ~0.85 = 0 dB), pan (-1…1), mute, solo, arm, sends.";
export const params = {
  track: "string | number — track name (case-insensitive) or 0-based index",
  volume: "number 0–1, optional",
  pan: "number -1…1, optional",
  mute: "boolean, optional",
  solo: "boolean, optional",
  arm: "boolean, optional",
  sends: "object { [sendIndex]: 0–1 }, optional",
};

export default async function ({ h }, args) {
  if (args.track === undefined) throw new Error("args.track is required");
  const t = await h.track(args.track);
  const mixer = await t.get("mixer_device", false);
  const changed = {};
  await h.undoable(async () => {
    const ops = [];
    if (args.volume !== undefined) ops.push(mixer.get("volume", false).then((p) => p.set("value", args.volume)).then(() => (changed.volume = args.volume)));
    if (args.pan !== undefined) ops.push(mixer.get("panning", false).then((p) => p.set("value", args.pan)).then(() => (changed.pan = args.pan)));
    for (const k of ["mute", "solo", "arm"]) {
      if (args[k] !== undefined) ops.push(t.set(k, !!args[k]).then(() => (changed[k] = !!args[k])));
    }
    if (args.sends) {
      const sends = await mixer.get("sends", false);
      for (const [i, v] of Object.entries(args.sends)) {
        const p = sends[Number(i)];
        if (!p) throw new Error(`Track has no send ${i} (it has ${sends.length})`);
        ops.push(p.set("value", v).then(() => ((changed.sends ??= {})[i] = v)));
      }
    }
    await Promise.all(ops);
  });
  return { track: t.raw.name, changed };
}
