# Installing the ableton-js harness on another Mac

The harness is a small local MCP server (`server.mjs`) that lets Claude drive Live through
[ableton-js](https://github.com/leolabs/ableton-js). It needs three things on the Mac:

1. **The server**: copy this folder to `~/Projects/ableton-harness`, then in Terminal:
   ```
   cd ~/Projects/ableton-harness && npm install
   ```
   (Node 22 or newer.)
2. **Live's control script**: copy `node_modules/ableton-js/midi-script` to
   `~/Music/Ableton/User Library/Remote Scripts/AbletonJS` (the folder must be named `AbletonJS`).
   Restart Live, then Settings → Link, Tempo & MIDI → pick **AbletonJS** in a free Control Surface slot.
3. **Register it with the Claude desktop app** (only you can do this step): Settings → Developer →
   Edit Config, and add inside `"mcpServers"`:
   ```json
   "ableton-js": {
     "command": "node",
     "args": ["/Users/<your user name>/Projects/ableton-harness/server.mjs"]
   }
   ```
   If `node` isn't found, use its full path (`which node` in Terminal). Restart the Claude app.

Check: ask Claude to run the ableton-js `status` tool; it should report Live's version and track count.
The `ca-*` and `cn-*` scripts in `scripts/` are the Capture Audio / Capture Notes test helpers.
