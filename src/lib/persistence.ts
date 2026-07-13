import { invoke } from '@tauri-apps/api/core';
import { save, open } from '@tauri-apps/plugin-dialog';
import { useStore } from '../store/useStore';
import * as Y from 'yjs';
import * as base64 from 'base64-js';
import { weldState, startWeld, applyWeldBinary, stopWeld } from './weldNetwork';
import { compactedSnapshot } from './compactDoc';

/**
 * Resets to a blank, unsaved canvas.
 * Clears all nodes/edges/folders, disconnects multiplayer, and detaches the file path.
 */
/**
 * Destruye las webviews nativas minimizadas (quedan vivas fuera de pantalla
 * si no se limpian al cerrar o cambiar de canvas).
 */
const destroyMinimizedWebviews = () => {
    const { minimizedWebviews } = useStore.getState();
    if (minimizedWebviews.length === 0) return;
    import('../components/ui/NativeWebview')
        .then(m => minimizedWebviews.forEach(id => m.destroyNodeWebview(id)))
        .catch(() => { });
    useStore.setState({ minimizedWebviews: [] });
};

/** Valida el transform leído de un .steel — datos corruptos rompen el canvas */
const sanitizeTransform = (t: any): { x: number; y: number; scale: number } => {
    if (t && Number.isFinite(t.x) && Number.isFinite(t.y) && Number.isFinite(t.scale) && t.scale > 0) {
        return { x: t.x, y: t.y, scale: Math.min(Math.max(t.scale, 0.2), 3) };
    }
    return { x: 0, y: 0, scale: 1 };
};

export const newCanvas = () => {
    const store = useStore.getState();
    // Disconnect multiplayer if active
    if (store.swarmKey) {
        stopWeld();
        store.setSwarmKey(null);
    }
    destroyMinimizedWebviews();
    // Reset Yjs to a clean doc
    applyWeldBinary(null, null);
    // Clear file association and metadata
    store.setActiveWorkspacePath(null);
    store.setMcpAutoStart(false);
    store.setMcpToken(null);
    useStore.setState({
        recentTags: [],
        allTags: [],
        transform: { x: 0, y: 0, scale: 1 },
        activeNodeId: null,
        selectedNodeIds: [],
        selectedEdgeIds: [],
        selectedFolderIds: [],
        canvasViewMode: 'graph',
        notesPageId: null
    });
};

export const saveStateToFile = async () => {
    const store = useStore.getState();

    try {
        let filePath = store.activeWorkspacePath;
        if (!filePath) {
            filePath = await save({
                filters: [{
                    name: 'Steel Knowledge Map',
                    extensions: ['steel']
                }]
            });
        }

        if (!filePath) return;

        // Serialize the YJS CRDT state as a binary snapshot.
        // Sin sesión Weld se guarda compactado (sin historial CRDT — los docs
        // muy editados crecen sin límite). Con swarmKey activo NO: un peer con
        // el doc original duplicaría contenido al re-sincronizar (ver compactDoc).
        let stateVector: Uint8Array;
        if (store.swarmKey) {
            stateVector = Y.encodeStateAsUpdate(weldState.ydoc);
        } else {
            const raw = Y.encodeStateAsUpdate(weldState.ydoc);
            stateVector = compactedSnapshot(weldState.ydoc);
            if (raw.byteLength > stateVector.byteLength) {
                console.log(`[Persistence] Compacted Yjs snapshot: ${raw.byteLength} -> ${stateVector.byteLength} bytes`);
            }
        }
        const base64Yjs = base64.fromByteArray(stateVector);

        const dataToSave = {
            version: "1.2",
            swarm_key: store.swarmKey,
            recentTags: store.recentTags,
            allTags: store.allTags,
            transform: store.transform,
            mcp_auto_start: store.mcpAutoStart,
            mcp_token: store.mcpToken,
            canvas_view_mode: store.canvasViewMode,
            yjs_binary: base64Yjs
        };

        const json = JSON.stringify(dataToSave, null, 2);
        await invoke('save_graph', { path: filePath, data: json });
        store.setActiveWorkspacePath(filePath);

        // Keep the CanvasBrowser index fresh when saving into the library.
        // Dynamic import avoids a static cycle (canvasLibrary imports persistence).
        import('./canvasLibrary').then(m => m.notifyCanvasSaved(filePath!)).catch(() => { });

    } catch (error) {
        console.error('Failed to save state:', error);
        store.showError(`Save failed: ${error}`);
    }
};

/**
 * Loads a .steel workspace from a given file path (no dialog).
 * Used by both the dialog-based loader and the file association handler.
 */
export const loadStateFromPath = async (filePath: string) => {
    const store = useStore.getState();

    try {
        const data: string = await invoke('load_graph', { path: filePath });
        const parsedData = JSON.parse(data);

        destroyMinimizedWebviews();

        // -------------------------------------------------------------------
        // CASE 1: Modern v1.2 format — has yjs_binary
        // -------------------------------------------------------------------
        if (parsedData.yjs_binary) {
            const binary = base64.toByteArray(parsedData.yjs_binary);
            applyWeldBinary(binary, null);
        }
        // -------------------------------------------------------------------
        // CASE 2: Legacy format — plain JSON arrays for nodes/edges/folders
        // -------------------------------------------------------------------
        else if (parsedData.nodes || parsedData.edges || parsedData.folders) {
            console.log('[Persistence] Migrating legacy .steel file to v1.2 format...');
            applyWeldBinary(null, null);
            if (parsedData.nodes?.length) {
                parsedData.nodes.forEach((n: any) => weldState.yNodes.set(n.id, n));
            }
            if (parsedData.edges?.length) {
                parsedData.edges.forEach((e: any) => weldState.yEdges.set(e.id, e));
            }
            if (parsedData.folders?.length) {
                parsedData.folders.forEach((f: any) => weldState.yFolders.set(f.id, f));
            }
        }
        // -------------------------------------------------------------------
        // CASE 3: Completely empty / unrecognized file
        // -------------------------------------------------------------------
        else {
            console.warn('[Persistence] Empty or unrecognized file format.');
            applyWeldBinary(null, null);
        }

        useStore.setState({
            recentTags: Array.isArray(parsedData.recentTags) ? parsedData.recentTags : [],
            allTags: Array.isArray(parsedData.allTags) ? parsedData.allTags : [],
            transform: sanitizeTransform(parsedData.transform),
            activeNodeId: null,
            selectedNodeIds: [],
            selectedEdgeIds: [],
            selectedFolderIds: [],
            // 'notion' es el valor legacy guardado por versiones anteriores
            canvasViewMode: parsedData.canvas_view_mode === 'notes' || parsedData.canvas_view_mode === 'notion' ? 'notes' : 'graph',
            notesPageId: null
        });

        const swarmKey = parsedData.swarm_key || null;
        store.setSwarmKey(swarmKey);
        if (swarmKey) {
            await startWeld(swarmKey);
        }

        store.setActiveWorkspacePath(filePath);

        // Keep externally opened files listed in the CanvasBrowser.
        // Dynamic import avoids a static cycle (canvasLibrary imports persistence).
        import('./canvasLibrary').then(m => m.registerExternalCanvas(filePath, data.length)).catch(() => { });

        // Restore MCP exposure preference + stable token, and auto-start if set.
        const mcpAutoStart = parsedData.mcp_auto_start === true;
        const mcpToken = parsedData.mcp_token || null;
        store.setMcpAutoStart(mcpAutoStart);
        store.setMcpToken(mcpToken);
        if (mcpAutoStart) {
            try {
                const info: { url: string; port: number; token: string } =
                    await invoke('start_mcp_server', { token: mcpToken });
                store.setMcpToken(info.token);
                store.showSuccess(`MCP auto-started on port ${info.port}`);
            } catch (e) {
                store.showError(`MCP auto-start failed: ${e}`);
            }
        }

    } catch (error) {
        console.error('Failed to load state:', error);
        store.showError(`Load failed: ${error}`);
    }
};

export const loadStateFromFile = async () => {
    try {
        const file = await open({
            multiple: false,
            filters: [{
                name: 'Steel Knowledge Map',
                extensions: ['steel']
            }]
        });

        if (!file) return;

        const filePath = Array.isArray(file) ? file[0] : file;
        await loadStateFromPath(filePath);

    } catch (error) {
        console.error('Failed to load state:', error);
        useStore.getState().showError(`Load failed: ${error}`);
    }
};
