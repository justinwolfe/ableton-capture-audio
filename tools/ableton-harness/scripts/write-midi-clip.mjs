export const description =
  "Create (or replace) a Session-view MIDI clip on a track and fill it with notes, in one undo step.";
export const params = {
  track: "string | number — MIDI track name or 0-based index",
  slot: "number — 0-based clip slot (scene row)",
  length: "number — clip length in beats (default 4)",
  notes: "array of { pitch, time, duration, velocity?=100, muted?=false } — time/duration in beats",
  name: "string, optional clip name",
  replace: "boolean — delete an existing clip in that slot first (default false)",
};

export default async function ({ h }, args) {
  const { track, slot, length = 4, notes = [], name, replace = false } = args;
  if (track === undefined || slot === undefined) throw new Error("args.track and args.slot are required");
  const t = await h.track(track);
  if (!(await t.get("has_midi_input", false))) throw new Error(`"${t.raw.name}" is not a MIDI track`);
  const slots = await t.get("clip_slots", false);
  const cs = slots[slot];
  if (!cs) throw new Error(`Track has ${slots.length} slots; slot ${slot} doesn't exist`);

  return h.undoable(async () => {
    if (await cs.get("has_clip", false)) {
      if (!replace) throw new Error(`Slot ${slot} on "${t.raw.name}" already has a clip (pass replace: true)`);
      await cs.deleteClip();
    }
    await cs.createClip(length);
    const clip = await cs.get("clip", false);
    if (name) await clip.set("name", name);
    if (notes.length) {
      await clip.setNotes(
        notes.map((n) => ({
          pitch: n.pitch,
          time: n.time,
          duration: n.duration,
          velocity: n.velocity ?? 100,
          muted: n.muted ?? false,
        }))
      );
    }
    return { track: t.raw.name, slot, clip_id: clip.raw.id, length, note_count: notes.length };
  });
}
