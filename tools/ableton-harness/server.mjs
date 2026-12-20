#!/usr/bin/env node
// MCP server (stdio) exposing ableton-js to Claude.
// Keep stdout clean: everything human-readable goes to stderr.
console.log = console.info = console.debug = (...a) => console.error(...a);

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  apiReference,
  closeAbleton,
  deleteScript,
  getAbleton,
  listScripts,
  readScript,
  runCode,
  runScript,
  saveScript,
  SCRIPTS_DIR,
} from "./lib/runtime.mjs";
import { toText } from "./lib/serialize.mjs";

const server = new McpServer(
  { name: "ableton-js", version: "1.0.0" },
  {
    instructions:
      "Full programmatic access to Ableton Live through ableton-js. " +
      "Use run_js for ad-hoc work; turn anything you'd want again into a saved script (save_script) and run it with run_script. " +
      "Call api_reference to read the typed API for a namespace (song, track, clip, device, …). " +
      "Live object results are returned as { _type, _id, ...raw }. " +
      "IMPORTANT: obj.get(prop) caches list results and can return a STALE list after structural changes (creating/deleting tracks, clips, devices) — use obj.get(prop, false) for fresh data, and target objects by id (h.trackById), never by position or a name you just assigned. " +
      "Wrap multi-step edits in h.undoable(async () => …) so one Cmd+Z reverts them.",
  }
);

const ok = (text) => ({ content: [{ type: "text", text }] });
const fail = (e) => ({ content: [{ type: "text", text: `Error: ${e?.message ?? e}` }], isError: true });
const report = ({ result, logs, ms }) =>
  ok((logs.length ? `--- log ---\n${logs.join("\n")}\n--- result (${ms} ms) ---\n` : "") + toText(result));

server.registerTool(
  "status",
  {
    description: "Check the connection to Live: Live version, tempo, track count, ping, and where saved scripts live.",
    inputSchema: {},
  },
  async () => {
    try {
      const ab = await getAbleton();
      const [major, minor, bugfix, tempo, tracks] = await Promise.all([
        ab.application.get("major_version"),
        ab.application.get("minor_version"),
        ab.application.get("bugfix_version"),
        ab.song.get("tempo"),
        ab.song.get("tracks"),
      ]);
      return ok(
        toText({
          connected: true,
          live_version: `${major}.${minor}.${bugfix}`,
          tempo,
          track_count: tracks.length,
          ping_ms: ab.getPing(),
          scripts_dir: SCRIPTS_DIR,
        })
      );
    } catch (e) {
      return fail(e);
    }
  }
);

server.registerTool(
  "run_js",
  {
    description:
      "Run JavaScript against Live. `code` is the body of an async function (use await, and `return` the value you want back). " +
      "In scope: ableton (ableton-js client), song (= ableton.song), " +
      "h (helpers: tracks(), returnTracks(), track(nameOrIndex), trackById(id), props(obj, names[]), describe(obj), undoable(fn), sleep(ms)), " +
      "log(...) (captured and returned), scripts.run(name, args) to call saved scripts. " +
      "Any Live API member is reachable: obj.get(prop), obj.set(prop, v), obj.sendCommand(fnName, args). " +
      "Use obj.get(prop, false) after structural changes — cached lists go stale. " +
      "Calls started together (Promise.all) are batched into one round-trip.",
    inputSchema: {
      code: z.string().describe("Async function body, e.g. `const t = await song.get('tracks'); return t.map(x => x.raw.name);`"),
      timeout_ms: z.number().int().min(1000).max(600000).optional().describe("Default 30000"),
    },
  },
  async ({ code, timeout_ms }) => {
    try {
      return report(await runCode(code, { timeoutMs: timeout_ms ?? 30000 }));
    } catch (e) {
      return fail(e);
    }
  }
);

server.registerTool(
  "list_scripts",
  { description: "List saved scripts in the library with their descriptions and params.", inputSchema: {} },
  async () => {
    try {
      return ok(toText(await listScripts()));
    } catch (e) {
      return fail(e);
    }
  }
);

server.registerTool(
  "read_script",
  { description: "Show the source of a saved script.", inputSchema: { name: z.string() } },
  async ({ name }) => {
    try {
      return ok(await readScript(name));
    } catch (e) {
      return fail(e);
    }
  }
);

server.registerTool(
  "save_script",
  {
    description:
      "Save a reusable script to the library (an ES module). Shape:\n" +
      "export const description = 'What it does';\n" +
      "export const params = { track: 'string, track name or index', bars: 'number, default 4' };\n" +
      "export default async function ({ ableton, song, h, log, scripts }, args) { … return result; }\n" +
      "Replacing an existing script needs overwrite: true; the old version is kept in scripts/.history.",
    inputSchema: {
      name: z.string().describe("lowercase-with-dashes, no extension"),
      code: z.string(),
      overwrite: z.boolean().optional(),
    },
  },
  async ({ name, code, overwrite }) => {
    try {
      const file = await saveScript(name, code, { overwrite: !!overwrite });
      return ok(`Saved ${file}`);
    } catch (e) {
      return fail(e);
    }
  }
);

server.registerTool(
  "run_script",
  {
    description: "Run a saved script by name with a JSON args object.",
    inputSchema: {
      name: z.string(),
      args: z.record(z.string(), z.any()).optional(),
      timeout_ms: z.number().int().min(1000).max(600000).optional().describe("Default 60000"),
    },
  },
  async ({ name, args, timeout_ms }) => {
    try {
      return report(await runScript(name, args ?? {}, { timeoutMs: timeout_ms ?? 60000 }));
    } catch (e) {
      return fail(e);
    }
  }
);

server.registerTool(
  "delete_script",
  {
    description: "Remove a script from the library (it's moved to scripts/.history, not destroyed).",
    inputSchema: { name: z.string() },
  },
  async ({ name }) => {
    try {
      await deleteScript(name);
      return ok(`Moved "${name}" to scripts/.history`);
    } catch (e) {
      return fail(e);
    }
  }
);

server.registerTool(
  "api_reference",
  {
    description:
      "Read ableton-js's typed API (TypeScript declarations) for a namespace: song, track, clip, clip-slot, device, device-parameter, " +
      "mixer-device, scene, rack-device, envelope, browser, song-view, … Omit namespace to list them all.",
    inputSchema: { namespace: z.string().optional() },
  },
  async ({ namespace }) => {
    try {
      return ok(await apiReference(namespace));
    } catch (e) {
      return fail(e);
    }
  }
);

const shutdown = async () => {
  await closeAbleton();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("close", shutdown);

await server.connect(new StdioServerTransport());
console.error(`[ableton-harness] ready — scripts in ${SCRIPTS_DIR}`);
