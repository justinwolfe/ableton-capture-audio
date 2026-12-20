# ableton-harness

A local bridge that gives Claude (and you) full [ableton-js](https://github.com/leolabs/ableton-js) access to Ableton Live, plus a folder of reusable scripts.

```
Claude ⇄ (MCP, stdio) ⇄ server.mjs ⇄ ableton-js ⇄ ws://127.0.0.1:39031 ⇄ AbletonJS Remote Script (in Live)
```

## Tools Claude gets

| Tool | What it does |
|---|---|
| `status` | Connection check, Live version, tempo, track count |
| `run_js` | Run any JavaScript against Live (`ableton`, `song`, `h`, `log`, `scripts` in scope) |
| `save_script` / `run_script` | Save working code as a named script, run it again with JSON args |
| `list_scripts` / `read_script` / `delete_script` | Manage the library (old versions kept in `scripts/.history`) |
| `api_reference` | ableton-js's typed API for any namespace (song, track, clip, device, …) |

Anything in Live's API is reachable, typed or not: `obj.get(prop)`, `obj.set(prop, value)`, `obj.sendCommand(fn, args)`. `h.describe(obj)` lists what Live exposes on an object.

## Writing scripts

`scripts/<name>.mjs`:

```js
export const description = "Mute every track whose name contains a word";
export const params = { match: "string" };

export default async function ({ ableton, song, h, log, scripts }, args) {
  const tracks = await h.tracks();
  const hits = tracks.filter((t) => t.raw.name.toLowerCase().includes(args.match.toLowerCase()));
  await h.undoable(() => Promise.all(hits.map((t) => t.set("mute", true))));
  return hits.map((t) => t.raw.name);
}
```

Helpers (`h`): `tracks()`, `returnTracks()`, `track(nameOrIndex)`, `props(obj, names)`, `describe(obj)`, `undoable(fn)`, `sleep(ms)`.
Scripts can call each other: `await scripts.run("set-mixer", { track: "Bass", volume: 0.7 })`.

## From Terminal

```bash
cd ~/Projects/ableton-harness
node bin/run.mjs                                   # list scripts
node bin/run.mjs session-overview                  # run one
node bin/run.mjs set-mixer '{"track":"Bass","mute":true}'
node bin/run.mjs --eval "return await song.get('tempo')"
```

## Notes

- Live must be open with **AbletonJS** selected as a Control Surface (Settings → Tempo & MIDI).
- After updating ableton-js (`npm update`), re-run `install.sh` so the Remote Script in Live matches the library.
- `run_js` runs real code on your Mac with your user's permissions. It only listens over stdio to the Claude app; the Remote Script binds to 127.0.0.1.
