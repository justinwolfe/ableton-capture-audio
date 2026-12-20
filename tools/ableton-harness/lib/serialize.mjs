// Turns ableton-js results into plain JSON-safe data.
// Live objects (Track, Clip, Device, ...) become { _type, _id, ...raw }.

const MAX_DEPTH = 8;

export function serialize(value, depth = 0, seen = new WeakSet()) {
  if (value === null || value === undefined) return value ?? null;
  const t = typeof value;
  if (t === "number" || t === "string" || t === "boolean") return value;
  if (t === "bigint") return value.toString();
  if (t === "function") return `[Function ${value.name || "anonymous"}]`;
  if (t === "symbol") return value.toString();
  if (depth > MAX_DEPTH) return "[MaxDepth]";

  if (seen.has(value)) return "[Circular]";
  seen.add(value);
  try {
    if (Array.isArray(value)) return value.map((v) => serialize(v, depth + 1, seen));
    if (value instanceof Map) {
      return Object.fromEntries([...value].map(([k, v]) => [String(k), serialize(v, depth + 1, seen)]));
    }
    if (value instanceof Set) return [...value].map((v) => serialize(v, depth + 1, seen));
    if (value instanceof Error) return { error: value.message, name: value.name };
    if (value instanceof Date) return value.toISOString();

    // ableton-js namespace objects keep their Live data in `.raw`
    if (value.raw && typeof value.raw === "object" && typeof value.get === "function") {
      return {
        _type: value.constructor?.name ?? "LiveObject",
        _id: value.raw.id ?? null,
        ...serialize(value.raw, depth + 1, seen),
      };
    }
    if (typeof value.get === "function" && value.ableton) {
      return { _type: value.constructor?.name ?? "LiveObject" };
    }

    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k === "ableton") continue;
      out[k] = serialize(v, depth + 1, seen);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

export function toText(value, maxChars = 60000) {
  let s;
  try {
    s = JSON.stringify(serialize(value), null, 2);
  } catch (e) {
    s = String(value);
  }
  if (s === undefined) s = "undefined";
  if (s.length > maxChars) {
    s = s.slice(0, maxChars) + `\n… [truncated ${s.length - maxChars} chars — return less data or filter in code]`;
  }
  return s;
}
