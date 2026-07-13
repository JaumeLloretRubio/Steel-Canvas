// Espejo de src/lib/persistence.ts — mantener versión sincronizada (.steel v1.2).
// Duplicado deliberado: persistence.ts está atado a Tauri invoke/Zustand.
import { readFile, writeFile, rename } from 'node:fs/promises';
import * as Y from 'yjs';

/**
 * Campos no-yjs del envelope v1.2. Se preserva el objeto completo tal cual se
 * leyó (round-trip) para que desktop no pierda campos al reabrir el fichero.
 */
export interface SteelMeta {
    version: string;
    swarm_key: string | null;
    recentTags: unknown[];
    allTags: unknown[];
    transform: { x: number; y: number; scale: number };
    mcp_auto_start: boolean;
    mcp_token: string | null;
    [extra: string]: unknown;
}

export interface SteelFile {
    ydoc: Y.Doc;
    meta: SteelMeta;
}

const defaultMeta = (): SteelMeta => ({
    version: '1.2',
    swarm_key: null,
    recentTags: [],
    allTags: [],
    transform: { x: 0, y: 0, scale: 1 },
    mcp_auto_start: false,
    mcp_token: null
});

export const loadSteelFile = async (path: string): Promise<SteelFile> => {
    const raw = await readFile(path, 'utf8');
    const parsed = JSON.parse(raw);
    const ydoc = new Y.Doc();

    if (parsed.yjs_binary) {
        Y.applyUpdate(ydoc, Buffer.from(parsed.yjs_binary, 'base64'));
    } else if (parsed.nodes || parsed.edges || parsed.folders) {
        // Formato legacy: arrays planos → seed de los maps (igual que persistence.ts)
        console.log('[steelFile] Migrando formato legacy a v1.2...');
        const yNodes = ydoc.getMap('nodes');
        const yEdges = ydoc.getMap('edges');
        const yFolders = ydoc.getMap('folders');
        ydoc.transact(() => {
            (parsed.nodes ?? []).forEach((n: any) => yNodes.set(n.id, n));
            (parsed.edges ?? []).forEach((e: any) => yEdges.set(e.id, e));
            (parsed.folders ?? []).forEach((f: any) => yFolders.set(f.id, f));
        });
    }

    // Round-trip: conservar todo lo que no sea el binario yjs ni arrays legacy.
    const { yjs_binary: _y, nodes: _n, edges: _e, folders: _f, ...rest } = parsed;
    const meta: SteelMeta = { ...defaultMeta(), ...rest, version: '1.2' };
    return { ydoc, meta };
};

/** Escritura atómica: .tmp + rename para no corromper ante un corte. */
export const saveSteelFile = async (path: string, ydoc: Y.Doc, meta: SteelMeta): Promise<void> => {
    const data = {
        ...meta,
        yjs_binary: Buffer.from(Y.encodeStateAsUpdate(ydoc)).toString('base64')
    };
    const tmp = `${path}.tmp`;
    await writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
    await rename(tmp, path);
};

/** Crea un .steel v1.2 nuevo con ydoc vacío y el swarm_key dado. */
export const createSteelFile = async (path: string, swarmKey: string): Promise<SteelFile> => {
    const ydoc = new Y.Doc();
    const meta: SteelMeta = { ...defaultMeta(), swarm_key: swarmKey };
    await saveSteelFile(path, ydoc, meta);
    return { ydoc, meta };
};
