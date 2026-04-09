# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What is Steel?

Steel is a local-first infinite canvas workspace built with **Tauri v2** (Rust backend) and **React 19 + TypeScript** (frontend). It supports file nodes, code editing, drawing/sketch nodes, terminal nodes (PTY), web embeds, P2P multiplayer collaboration (Weld), and media previews.

## Build & Dev Commands

```bash
npm run dev              # Vite dev server only (port 1420)
npm run build            # TypeScript check + Vite production build
npm run tauri dev        # Full app: Rust backend + React frontend (recommended for development)
npm run tauri build      # Compile native binary (.exe/.dmg/.app)
```

Rust backend lives in `src-tauri/`. After changing Rust code, `tauri dev` auto-recompiles. Frontend hot-reloads via Vite.

## Architecture Overview

### State: Zustand + Yjs CRDT

All graph state (nodes, edges, folders) lives in Yjs Maps (`weldState.yNodes`, `yEdges`, `yFolders`) and is exposed via a Zustand store (`src/store/useStore.ts`). Mutations must go through Yjs (e.g., `weldState.yNodes.set(id, {...})`) to broadcast to P2P peers. The store has three slices: GraphState, CliSliceState, UIState.

Sync flow: Yjs update → RAF-debounced `handleYjsUpdate()` → `quickHash` change detection → Zustand `syncFromYjs()` → React re-render. The `quickHash` function in `weldNetwork.ts` must include any field that should trigger re-renders (position, name, color, stroke, routing, etc.).

### Rust Backend (`src-tauri/src/lib.rs`)

Tauri commands exposed via `#[tauri::command]`:
- **File I/O**: `save_file`, `load_file`, `load_file_binary` (base64), `save_file_binary`, `save_temp_binary`
- **Directory drop**: `process_directory_drop` — recursive scan with AST-based edge detection (SWC for JS/TS, RustPython for Python imports)
- **PTY**: `spawn_pty`, `write_pty`, `resize_pty` — native terminal via portable-pty
- **Webview**: `create_webview`, `resize_webview`, `destroy_webview`

Binary file transfer between Rust and frontend uses **base64 encoding** (not `Vec<u8>` which serializes as a massive JSON array).

### P2P Multiplayer (Weld)

- `src/lib/weldNetwork.ts` — Yjs + y-webrtc provider, signaling poller, awareness (cursors)
- `src/lib/fileTransfer.ts` — WebRTC DataChannel file transfer with 64KB chunks, backpressure, base64 binary encoding
- Signaling server URL configurable via env or `/config weld <url>`
- File transfer uses separate WebRTC connections (STUN-only, no TURN relay)

### Canvas Rendering (`src/components/canvas/`)

- `Canvas.tsx` — pan/zoom with GPU-composited transforms, selection box, context menu, keyboard shortcuts
- `EdgesLayer.tsx` — SVG paths (Bézier/straight/step routing) with circle intersection math for arrow alignment
- `GhostCursors.tsx` — remote peer cursor rendering via Yjs awareness

### Key Patterns

- **Node ownership**: `ownerId` field tracks which peer created a node. Remote files trigger P2P transfer; web nodes are excluded (URL is in `filePath`, synced via Yjs).
- **Tauri asset protocol**: Use `convertFileSrc()` for rendering local files in img/video/audio/iframe. Blob URLs are blocked in Tauri webview iframes — save to temp file + `convertFileSrc()` instead.
- **CLI commands**: `src/lib/commandDispatcher.ts` handles 20+ slash commands. Names are sanitized against path traversal (CWE-22).
- **Persistence**: `.steel` files are JSON v1.2 with base64-encoded Yjs binary state. Handled by `src/lib/persistence.ts`.
- **Undo/redo**: Via Yjs UndoManager (100-item stack), triggered by Ctrl+Z / Ctrl+Shift+Z.

### GPU Performance Considerations

- `will-change: transform` on canvas container is applied only during pan/zoom, then removed after 200ms to force rasterization.
- CSS animations on edges are paused when tab is hidden (`visibilitychange` listener).
- Signaling poller uses sequential `setTimeout` (not `setInterval`) to prevent race conditions.
- Yjs sync is debounced with `requestAnimationFrame` + hash-based change detection to avoid unnecessary React re-renders.

## Environment Variables

Copy `.env.example` to `.env`. Key vars:
- `VITE_SIGNALING_URL` — P2P signaling server (default: steelserver.onrender.com)
- `VITE_TURN_URL`, `VITE_TURN_USERNAME`, `VITE_TURN_CREDENTIAL` — NAT traversal (optional)
