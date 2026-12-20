// Small helpers passed to every run_js snippet and saved script as `h`.
import { serialize } from "./serialize.mjs";

export function makeHelpers(ableton) {
  const h = {
    serialize,

    /** All regular tracks in the set. */
    tracks: () => ableton.song.get("tracks", false),

    /** Return tracks. */
    returnTracks: () => ableton.song.get("return_tracks", false),

    /** Find a track by exact name (case-insensitive) or by 0-based index. Throws if missing. */
    async track(nameOrIndex) {
      const tracks = await ableton.song.get("tracks", false);
      if (typeof nameOrIndex === "number") {
        const t = tracks[nameOrIndex];
        if (!t) throw new Error(`No track at index ${nameOrIndex} (set has ${tracks.length})`);
        return t;
      }
      const want = String(nameOrIndex).toLowerCase();
      const t = tracks.find((x) => String(x.raw.name).toLowerCase() === want);
      if (!t) throw new Error(`No track named "${nameOrIndex}". Tracks: ${tracks.map((x) => x.raw.name).join(", ")}`);
      return t;
    },

    /** Read several properties of one Live object in a single round-trip. */
    async props(obj, names) {
      const vals = await Promise.all(names.map((n) => obj.get(n)));
      return Object.fromEntries(names.map((n, i) => [n, vals[i]]));
    },

    /** What can this Live object do? (properties, observable properties, functions). */
    async describe(obj) {
      const [properties, observable, functions] = await Promise.all([
        obj.getAvailableProperties(),
        obj.getObservableProperties(),
        obj.getAvailableFunctions(),
      ]);
      return { type: obj.constructor?.name, id: obj.raw?.id, properties, observable, functions };
    },

    /** Wrap several edits in one Live undo step. Works for parameter/property edits; Live may not record
     *  structural API changes (creating/deleting tracks) in undo history, so verify those instead of relying on undo. */
    async undoable(fn) {
      await ableton.song.beginUndoStep();
      try {
        return await fn();
      } finally {
        await ableton.song.endUndoStep();
      }
    },

    /** Find a track by its Live id (stable across renames/reorders). Fresh read. */
    async trackById(id) {
      const t = (await ableton.song.get("tracks", false)).find((x) => x.raw.id === id);
      if (!t) throw new Error(`No track with id ${id}`);
      return t;
    },

    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  };
  return h;
}
