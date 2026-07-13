import * as Y from 'yjs';
import { WebrtcProvider } from 'y-webrtc';
import { connectFileTransferSignaling, disconnectFileTransferSignaling } from './fileTransfer';

const _initDoc = new Y.Doc();

export const weldState = {
    ydoc: _initDoc,
    yNodes: _initDoc.getMap('nodes'),
    yEdges: _initDoc.getMap('edges'),
    yFolders: _initDoc.getMap('folders'),
    undoManager: new Y.UndoManager(
        [_initDoc.getMap('nodes'), _initDoc.getMap('edges'), _initDoc.getMap('folders')],
        { captureTimeout: 300 }
    )
};

// Cap undo/redo stacks to prevent unbounded memory growth
const MAX_UNDO_STACK = 100;
const trimUndoStacks = () => {
    const um = weldState.undoManager;
    while (um.undoStack.length > MAX_UNDO_STACK) {
        um.undoStack.shift();
    }
    while (um.redoStack.length > MAX_UNDO_STACK) {
        um.redoStack.shift();
    }
};
weldState.undoManager.on('stack-item-added', trimUndoStacks);

export const weldUndo = () => {
    if (weldState.undoManager.undoStack.length > 0) {
        weldState.undoManager.undo();
    }
};

export const weldRedo = () => {
    if (weldState.undoManager.redoStack.length > 0) {
        weldState.undoManager.redo();
    }
};

let webrtcProvider: WebrtcProvider | null = null;

export const getAwareness = () => webrtcProvider?.awareness || null;

// ICE servers built from environment variables (see .env.example)
// Falls back to STUN-only if TURN credentials aren't configured
const buildIceServers = (): RTCIceServer[] => {
    const servers: RTCIceServer[] = [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
    ];

    const turnUrl = import.meta.env.VITE_TURN_URL;
    const turnUser = import.meta.env.VITE_TURN_USERNAME;
    const turnCred = import.meta.env.VITE_TURN_CREDENTIAL;

    if (turnUrl && turnUser && turnCred) {
        servers.push({ urls: turnUrl, username: turnUser, credential: turnCred });
    } else {
        console.warn('[Weld] TURN credentials not configured — STUN-only mode. Cross-network connections may fail.');
    }

    return servers;
};

const getSignalingUrl = async () => {
    const { useStore } = await import('../store/useStore');
    const { weldServerUrl, licenseKey } = useStore.getState();
    const url = new URL(weldServerUrl);
    if (licenseKey) {
        url.searchParams.set('token', licenseKey);
    }
    return url.toString();
};

// Small delay helper to let y-webrtc clean up its internal rooms map
const delay = (ms: number) => new Promise(r => setTimeout(r, ms));

let _signalingPollTimer: ReturnType<typeof setTimeout> | null = null;
let _pollerStopped = false;

/** Pings the signaling server via WebSocket; resolves true if reachable */
const pingSignaling = async (): Promise<boolean> => {
    try {
        const url = await getSignalingUrl();
        return new Promise((resolve) => {
            const ws = new WebSocket(url);
            const timer = setTimeout(() => { try { ws.close(); } catch { } resolve(false); }, 2000);
            ws.onopen = () => { clearTimeout(timer); ws.close(); resolve(true); };
            ws.onerror = () => { clearTimeout(timer); resolve(false); };
        });
    } catch {
        return false;
    }
};

/**
 * Starts polling the signaling server. Stops permanently once reachable.
 * Uses sequential setTimeout (not setInterval) to avoid race conditions.
 */
const startSignalingPoller = () => {
    stopSignalingPoller();
    _pollerStopped = false;

    const poll = async () => {
        if (_pollerStopped) return;
        const reachable = await pingSignaling();
        if (_pollerStopped) return;

        import('../store/useStore').then(({ useStore }) => {
            useStore.getState().setWeldConnected(reachable);
        });

        if (reachable) {
            // Server is up — stop polling permanently (provider will handle reconnection)
            _signalingPollTimer = null;
            return;
        }

        // Server unreachable — retry in 3 seconds (not 1.5s to reduce churn)
        _signalingPollTimer = setTimeout(poll, 3000);
    };

    // First check immediately
    poll();
};

const stopSignalingPoller = () => {
    _pollerStopped = true;
    if (_signalingPollTimer) {
        clearTimeout(_signalingPollTimer);
        _signalingPollTimer = null;
    }
};

export const stopWeld = () => {
    stopSignalingPoller();
    disconnectFileTransferSignaling();
    if (webrtcProvider) {
        webrtcProvider.awareness.setLocalState(null);
        webrtcProvider.disconnect();
        webrtcProvider.destroy();
        console.log('[Weld] Disconnected from Swarm. Zombie providers destroyed.');
        webrtcProvider = null;
    }
    // Reset connection state
    import('../store/useStore').then(({ useStore }) => {
        useStore.getState().setWeldConnected(false);
    });
    // Clear undo/redo stacks to free CRDT history
    weldState.undoManager.clear();
};

export const startWeld = async (roomId: string) => {
    stopWeld();
    // Reset connection state (show loading spinner)
    import('../store/useStore').then(({ useStore }) => {
        useStore.getState().setWeldConnected(false);
    });

    // wait for state cleanup
    await delay(300);

    try {
        const url = await getSignalingUrl();
        webrtcProvider = new WebrtcProvider(roomId, weldState.ydoc, {
            signaling: [url],
            // @ts-ignore - y-webrtc exposes peerOpts but misses types sometimes
            peerOpts: {
                config: { iceServers: buildIceServers() }
            }
        });

        console.log(`[Weld] Connected to Swarm Room: ${roomId}`);

        // Publish localPeerId in awareness for file transfer identification
        import('../store/useStore').then(({ useStore }) => {
            const { localPeerId, playerName } = useStore.getState();
            webrtcProvider!.awareness.setLocalStateField('peerId', localPeerId);
            webrtcProvider!.awareness.setLocalStateField('name', playerName);
        });

        webrtcProvider.on('peers', (info: any) => {
            console.log(`[Weld] Peers update — WebRTC: ${info.webrtcPeers?.length || 0}, BC: ${info.bcPeers?.length || 0}`);
        });

        webrtcProvider.on('synced', (info: any) => {
            console.log(`[Weld] Synced with peers:`, info.synced);
        });

        // Start file transfer signaling on a parallel WebSocket (reuse resolved URL with token)
        import('../store/useStore').then(({ useStore }) => {
            const { localPeerId: pid } = useStore.getState();
            connectFileTransferSignaling(url, roomId, pid);
        });

        // Start active polling to check signaling server reachability
        startSignalingPoller();

    } catch (e) {
        console.error('[Weld] Failed to create WebrtcProvider:', e);
    }
};


/**
 * Diagnostic: test signaling server connectivity and TURN credential fetching.
 * Returns a string with the results.
 */
export const testWeldConnectivity = async (): Promise<string> => {
    const results: string[] = [];

    const iceServers = buildIceServers();
    results.push(`ICE Servers configured: ${iceServers.length} (${iceServers.length > 2 ? 'STUN + TURN' : 'STUN-only'})`);

    // Test signaling servers
    // Test signaling servers
    try {
        const url = await getSignalingUrl();
        for (const targetUrl of [url]) {
            try {
                const ws = new WebSocket(targetUrl);
                const connected = await new Promise<boolean>((resolve) => {
                    ws.onopen = () => { ws.close(); resolve(true); };
                    ws.onerror = () => resolve(false);
                    setTimeout(() => { ws.close(); resolve(false); }, 3000);
                });
                results.push(connected ? `✓ Signaling ${url}: reachable` : `✗ Signaling ${url}: unreachable`);
            } catch (e) {
                results.push(`✗ Signaling ${url}: ${e}`);
            }
        }

        const report = results.join('\n');
        console.log('[Weld Diagnostics]\n' + report);
        return report;
    } catch (e) {
        return "✗ Failed to query signaling URL: " + e;
    }
};

let syncCallback: ((nodes: any[], edges: any[], folders: any[]) => void) | null = null;

export const setWeldSyncCallback = (cb: typeof syncCallback) => {
    syncCallback = cb;
};

let _syncRafId: number | null = null;

/**
 * Schedules a graph → Zustand sync on the next animation frame.
 * Yjs map observers fire only when keys actually change (add/update/delete),
 * so no hashing/diffing is needed — Yjs already did the change detection.
 * This also means new node/edge fields propagate without touching this file
 * (the old quickHash had to enumerate every render-relevant field by hand).
 */
const scheduleGraphSync = () => {
    // Debounce with RAF — coalesce multiple rapid Yjs transactions into one React render
    if (_syncRafId !== null) return;
    _syncRafId = requestAnimationFrame(() => {
        _syncRafId = null;
        if (!syncCallback) return;
        syncCallback(
            Array.from(weldState.yNodes.values()) as any[],
            Array.from(weldState.yEdges.values()) as any[],
            Array.from(weldState.yFolders.values()) as any[]
        );
    });
};

// Observers live on the graph maps (not ydoc 'update') so Notes XmlFragment
// edits don't trigger graph re-renders at all.
const attachGraphObservers = () => {
    weldState.yNodes.observe(scheduleGraphSync);
    weldState.yEdges.observe(scheduleGraphSync);
    weldState.yFolders.observe(scheduleGraphSync);
};

const detachGraphObservers = () => {
    weldState.yNodes.unobserve(scheduleGraphSync);
    weldState.yEdges.unobserve(scheduleGraphSync);
    weldState.yFolders.unobserve(scheduleGraphSync);
};

attachGraphObservers();

/**
 * Replaces the entire local CRDT document with a loaded binary.
 */
export const applyWeldBinary = (binary: Uint8Array | null, currentRoomToRebind: string | null) => {
    if (webrtcProvider) {
        webrtcProvider.destroy();
        webrtcProvider = null;
    }

    // Unhook observers from the old maps before swapping them out
    detachGraphObservers();
    if (_syncRafId !== null) { cancelAnimationFrame(_syncRafId); _syncRafId = null; }

    weldState.ydoc = new Y.Doc();
    weldState.yNodes = weldState.ydoc.getMap('nodes');
    weldState.yEdges = weldState.ydoc.getMap('edges');
    weldState.yFolders = weldState.ydoc.getMap('folders');

    // Mounted BlockNote editors hold fragments of the old doc — force them to remount.
    // Dynamic import avoids a static cycle (useStore imports weldNetwork).
    import('../store/useStore').then(m => m.useStore.getState().bumpDocEpoch()).catch(() => { });

    attachGraphObservers();

    // Recreate UndoManager for the new doc
    weldState.undoManager = new Y.UndoManager(
        [weldState.yNodes, weldState.yEdges, weldState.yFolders],
        { captureTimeout: 300 }
    );

    if (binary) {
        try {
            Y.applyUpdate(weldState.ydoc, binary);
        } catch (e) {
            console.error("[Weld] Failed to apply Yjs binary update:", e);
        }
    }

    // The whole doc was replaced — force a sync even if the maps are empty
    scheduleGraphSync();

    if (currentRoomToRebind) {
        startWeld(currentRoomToRebind);
    }
};
