#!/usr/bin/env node
// Run harness scripts from Terminal, without Claude.
//   node bin/run.mjs                      list scripts
//   node bin/run.mjs <name> ['{"json":"args"}']
//   node bin/run.mjs --eval "return await song.get('tempo')"
import { closeAbleton, listScripts, runCode, runScript } from "../lib/runtime.mjs";
import { toText } from "../lib/serialize.mjs";

const [first, second] = process.argv.slice(2);
let code = 0;
try {
  if (!first) {
    for (const s of await listScripts()) console.log(`${s.name.padEnd(24)} ${s.description ?? s.error ?? ""}`);
  } else {
    const out =
      first === "--eval"
        ? await runCode(second ?? "")
        : await runScript(first, second ? JSON.parse(second) : {});
    for (const l of out.logs) console.error(l);
    console.log(toText(out.result));
  }
} catch (e) {
  console.error(`Error: ${e.message}`);
  code = 1;
} finally {
  await closeAbleton();
  process.exit(code);
}
