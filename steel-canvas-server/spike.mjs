// Spike Fase 0 — gate de interop: Node (y-webrtc + @roamhq/wrtc) <-> peers Steel.
// Uso: node spike.mjs <roomId> [signalingUrl] [--name <display>]
//
// Verificación manual con desktop:
//   1. En Steel desktop: /weld start  (copiar room id)
//   2. node spike.mjs <roomId>
//   3. Esperado: spike lista nodos del desktop; a los 8s inserta nodo "FROM NODE"
//      visible en canvas desktop; awareness "NodeSpike" aparece en GhostCursors.
import ws from 'ws';
if (typeof globalThis.WebSocket === 'undefined') globalThis.WebSocket = ws;

import * as Y from 'yjs';
import { WebrtcProvider } from 'y-webrtc';
import wrtc from '@roamhq/wrtc';

const args = process.argv.slice(2);
const roomId = args[0];
if (!roomId) {
    console.error('Uso: node spike.mjs <roomId> [signalingUrl] [--name <display>]');
    process.exit(1);
}
const signaling = args[1] && !args[1].startsWith('--') ? args[1] : 'wss://steelserver.onrender.com';
const nameIdx = args.indexOf('--name');
const displayName = nameIdx !== -1 ? args[nameIdx + 1] : 'NodeSpike';

const ydoc = new Y.Doc();
const nodes = ydoc.getMap('nodes');

console.log(`[spike] room=${roomId} signaling=${signaling} node=${process.version}`);

const provider = new WebrtcProvider(roomId, ydoc, {
    signaling: [signaling],
    peerOpts: {
        wrtc,
        config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] }
    }
});

provider.awareness.setLocalStateField('name', displayName);
provider.awareness.setLocalStateField('peerId', `spike-${Math.random().toString(36).slice(2, 8)}`);

provider.on('peers', (info) => {
    console.log(`[spike] peers — webrtc: ${info.webrtcPeers?.length ?? 0}, bc: ${info.bcPeers?.length ?? 0}`);
});
provider.on('synced', (info) => {
    console.log(`[spike] synced:`, info.synced, `— ${nodes.size} nodos visibles`);
    nodes.forEach((v, k) => console.log(`  - ${k}: ${v?.name ?? '(sin nombre)'} [${v?.type ?? '?'}]`));
});

nodes.observe((event) => {
    event.changes.keys.forEach((change, key) => {
        const val = nodes.get(key);
        console.log(`[spike] nodes.${change.action}: ${key} → ${val?.name ?? '(borrado)'}`);
    });
});

provider.awareness.on('change', () => {
    const names = [...provider.awareness.getStates().values()]
        .map((s) => s?.name)
        .filter(Boolean);
    console.log(`[spike] awareness: [${names.join(', ')}]`);
});

setTimeout(() => {
    const id = `spike-node-${Date.now()}`;
    nodes.set(id, {
        id,
        name: 'FROM NODE',
        type: 'md',
        x: 100,
        y: 100,
        summary: 'Insertado por steel-canvas-server spike',
        ownerId: 'spike'
    });
    console.log(`[spike] nodo de prueba insertado: ${id}`);
}, 8000);

const shutdown = () => {
    console.log('[spike] shutdown');
    provider.awareness.setLocalState(null);
    provider.destroy();
    process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
