// Debe importarse ANTES que y-webrtc: lib0/websocket usa globalThis.WebSocket.
// Node >= 22 trae WebSocket nativo; en Node 20 se rellena con 'ws'.
import ws from 'ws';

if (typeof globalThis.WebSocket === 'undefined') {
    (globalThis as any).WebSocket = ws;
}
