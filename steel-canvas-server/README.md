# steel-canvas-server

Headless always-on Weld peer. Hosts a `.steel` canvas in a P2P room and keeps it
saved to disk: people join the room and the canvas stays updated even when no
desktop client is open.

## Usage

```bash
npm install

# Host an existing canvas (room = swarm_key from the file)
npm start -- host path/to/canvas.steel

# Create and host a new canvas
npm start -- new --name my-canvas --out ./canvases

# Against the official signaling server (requires license JWT)
npm start -- host canvas.steel --license <jwt>

# Options: --room <id> --signaling <url> --save-interval <s> --name <display>
#          --turn <url> --turn-username <u> --turn-credential <c>
# Env: STEEL_SIGNALING_URL, TURN_URL, TURN_USERNAME, TURN_CREDENTIAL
```

The banner prints the full room ID — join from desktop with `/weld join <id>`.

## Rules

- **Do not open the same `.steel` in desktop while the server hosts it.** The
  CRDT room is the sync channel, not the file. Join the room instead.
- Persistence: debounced 2s after changes (max-wait 30s), periodic safety save
  (default 60s), final save on Ctrl+C. Writes are atomic (`.tmp` + rename).
- File-transfer responder is not implemented yet: file nodes owned by the
  server show "owner offline" on peers.

## Packaging (.exe)

```bash
node build.mjs
npx @yao-pkg/pkg dist/steel-server.cjs --targets node24-win-x64 --output dist/steel-server.exe
# next to the exe:
#   dist/node_modules/node-datachannel  (copied from ./node_modules)
Compress-Archive dist/steel-server.exe, dist/node_modules dist/steel-server-win-x64.zip
```

Native addons cannot live inside the pkg snapshot (`process.dlopen` needs real
files), so `node_modules/node-datachannel` ships next to the exe.

**Why node-datachannel inside the exe:** `@roamhq/wrtc` hard-crashes
(0xC0000005) under the pkg-patched runtime (both node22 and node24 base
binaries). Under `process.pkg` the loader switches to `node-datachannel/polyfill`,
wrapped so simple-peer can mutate session descriptions (its
RTCSessionDescription is getter-only; unwrapped it fails with
ERR_CREATE_OFFER). Outside pkg (npm start / node dist/steel-server.cjs) the
server keeps using `@roamhq/wrtc`. Interop polyfill ↔ wrtc verified E2E:
exe-hosted room, spike peer joined, node synced and persisted to disk.
