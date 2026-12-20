// Shared runtime: one ableton-js connection, code execution, and the script library.
import { Ableton } from "ableton-js";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { makeHelpers } from "./helpers.mjs";
import { serialize } from "./serialize.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SCRIPTS_DIR = process.env.ABLETON_HARNESS_SCRIPTS || path.join(ROOT, "scripts");
const NAME_RE = /^[a-z0-9][a-z0-9-_]{0,63}$/;
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// ableton-js logs go to stderr so they never corrupt an MCP stdio stream.
const stderrLogger = {
  debug: () => {},
  info: () => {},
  log: () => {},
  warn: (...a) => console.error("[ableton-js]", ...a),
  error: (...a) => console.error("[ableton-js]", ...a),
};

let ableton = null;
let starting = null;

export async function getAbleton({ timeoutMs = 5000 } = {}) {
  if (ableton && ableton.isConnected()) return ableton;
  if (!ableton) {
    ableton = new Ableton({
      logger: stderrLogger,
      port: Number(process.env.ABLETON_JS_PORT || 39031),
      commandTimeoutMs: Number(process.env.ABLETON_JS_COMMAND_TIMEOUT || 10000),
    });
  }
  if (!starting) {
    starting = ableton.start(timeoutMs).finally(() => {
      starting = null;
    });
  }
  try {
    await starting;
  } catch (e) {
    throw new Error(
      `Couldn't reach Live's AbletonJS Remote Script on 127.0.0.1:${process.env.ABLETON_JS_PORT || 39031} (${e.message}). ` +
        `Is Live open with "AbletonJS" selected as a Control Surface in Settings → Tempo & MIDI?`
    );
  }
  return ableton;
}

export async function closeAbleton() {
  if (ableton) await ableton.close().catch(() => {});
  ableton = null;
}

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, rej) => {
      timer = setTimeout(() => rej(new Error(`${label} timed out after ${ms} ms (it may still be running in Live)`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

function makeLogger(logs) {
  return (...args) =>
    logs.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(serialize(a)))).join(" "));
}

async function context(logs) {
  const ab = await getAbleton();
  const ctx = { ableton: ab, song: ab.song, h: makeHelpers(ab), log: makeLogger(logs) };
  ctx.scripts = {
    run: (name, args = {}) => runScriptWith(ctx, name, args),
    list: listScripts,
  };
  return ctx;
}

/** Run a JS snippet as the body of an async function. */
export async function runCode(code, { timeoutMs = 30000 } = {}) {
  const logs = [];
  const ctx = await context(logs);
  const fn = new AsyncFunction("ableton", "song", "h", "log", "scripts", code);
  const started = Date.now();
  const result = await withTimeout(
    fn(ctx.ableton, ctx.song, ctx.h, ctx.log, ctx.scripts),
    timeoutMs,
    "Snippet"
  );
  return { result, logs, ms: Date.now() - started };
}

// ---------- script library ----------

function scriptPath(name) {
  if (!NAME_RE.test(name)) throw new Error(`Invalid script name "${name}". Use lowercase letters, digits, - and _.`);
  return path.join(SCRIPTS_DIR, `${name}.mjs`);
}

async function importScript(name) {
  const file = scriptPath(name);
  await fs.access(file).catch(() => {
    throw new Error(`No script named "${name}" in ${SCRIPTS_DIR}`);
  });
  const url = pathToFileURL(file).href + `?v=${Date.now()}`;
  const mod = await import(url);
  if (typeof mod.default !== "function") throw new Error(`Script "${name}" has no default export function`);
  return mod;
}

export async function listScripts() {
  await fs.mkdir(SCRIPTS_DIR, { recursive: true });
  const files = (await fs.readdir(SCRIPTS_DIR)).filter((f) => f.endsWith(".mjs")).sort();
  const out = [];
  for (const f of files) {
    const name = f.replace(/\.mjs$/, "");
    try {
      const mod = await importScript(name);
      out.push({ name, description: mod.description ?? "", params: mod.params ?? {} });
    } catch (e) {
      out.push({ name, error: e.message });
    }
  }
  return out;
}

export async function readScript(name) {
  return fs.readFile(scriptPath(name), "utf8");
}

export async function saveScript(name, code, { overwrite = false } = {}) {
  await fs.mkdir(SCRIPTS_DIR, { recursive: true });
  const file = scriptPath(name);
  const exists = await fs.access(file).then(() => true, () => false);
  if (exists && !overwrite) throw new Error(`Script "${name}" already exists. Pass overwrite: true to replace it.`);
  const tmp = file + ".tmp-check.mjs";
  await fs.writeFile(tmp, code, "utf8");
  try {
    const mod = await import(pathToFileURL(tmp).href + `?v=${Date.now()}`);
    if (typeof mod.default !== "function") throw new Error("Script must `export default async function (ctx, args) {…}`");
  } finally {
    await fs.rm(tmp, { force: true });
  }
  if (exists) {
    const bak = path.join(SCRIPTS_DIR, ".history");
    await fs.mkdir(bak, { recursive: true });
    await fs.copyFile(file, path.join(bak, `${name}.${Date.now()}.mjs`));
  }
  await fs.writeFile(file, code, "utf8");
  return file;
}

export async function deleteScript(name) {
  const file = scriptPath(name);
  const bak = path.join(SCRIPTS_DIR, ".history");
  await fs.mkdir(bak, { recursive: true });
  await fs.rename(file, path.join(bak, `${name}.deleted.${Date.now()}.mjs`));
}

async function runScriptWith(ctx, name, args) {
  const mod = await importScript(name);
  return mod.default(ctx, args ?? {});
}

export async function runScript(name, args = {}, { timeoutMs = 60000 } = {}) {
  const logs = [];
  const ctx = await context(logs);
  const started = Date.now();
  const result = await withTimeout(runScriptWith(ctx, name, args), timeoutMs, `Script "${name}"`);
  return { result, logs, ms: Date.now() - started };
}

// ---------- API reference ----------

const AJS_DIR = path.join(ROOT, "node_modules", "ableton-js");

export async function apiReference(namespace) {
  const nsDir = path.join(AJS_DIR, "ns");
  const available = (await fs.readdir(nsDir))
    .filter((f) => f.endsWith(".d.ts") && f !== "index.d.ts")
    .map((f) => f.replace(/\.d\.ts$/, ""));
  if (!namespace) {
    return (
      `ableton-js namespaces: ${available.join(", ")}\n` +
      `Also: "core" (the Ableton class), "namespace" (get/set/addListener/sendCommand/introspection shared by all), "note".\n` +
      `At runtime, h.describe(obj) lists every property/function Live itself exposes on an object, and ` +
      `obj.sendCommand(name, args) / obj.get(prop) reach Live API members that have no typed wrapper.`
    );
  }
  const map = {
    core: path.join(AJS_DIR, "index.d.ts"),
    namespace: path.join(nsDir, "index.d.ts"),
    note: path.join(AJS_DIR, "util", "note.d.ts"),
  };
  const file = map[namespace] ?? path.join(nsDir, `${namespace}.d.ts`);
  try {
    return await fs.readFile(file, "utf8");
  } catch {
    throw new Error(`Unknown namespace "${namespace}". Available: ${available.join(", ")}, core, namespace, note`);
  }
}
