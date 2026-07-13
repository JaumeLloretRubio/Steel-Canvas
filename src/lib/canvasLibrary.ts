import {
    readDir, stat, mkdir, remove, rename, copyFile,
    readTextFile, writeTextFile, exists, BaseDirectory
} from '@tauri-apps/plugin-fs';
import { appDataDir, join } from '@tauri-apps/api/path';
import * as Y from 'yjs';
import * as base64 from 'base64-js';
import { useStore } from '../store/useStore';

/**
 * Managed canvas library: a `canvases/` folder under AppData listed by the
 * CanvasBrowser menu. Files outside this folder still work via OPEN FILE /
 * file association — they just don't appear in the list.
 */

const LIB_DIR = 'canvases';
const INDEX_FILE = `${LIB_DIR}/index.json`;
const EXTERNAL_FILE = `${LIB_DIR}/external.json`;
const FS_OPTS = { baseDir: BaseDirectory.AppData };

export interface CanvasMeta {
    fileName: string;
    name: string;
    path: string;          // absolute path (for loadStateFromPath / save_graph)
    modifiedMs: number;
    hasWeld: boolean;
    mcpAutoStart: boolean;
    sizeBytes: number;
    external?: boolean;    // lives outside the library folder (registered by path)
}

// index.json caches the fields that require parsing the (potentially large)
// .steel JSON. Entries are reused only when the file mtime matches.
interface IndexEntry {
    modifiedMs: number;
    hasWeld: boolean;
    mcpAutoStart: boolean;
}
type LibraryIndex = Record<string, IndexEntry>;

// external.json tracks .steel files opened/saved outside the library folder so
// they show up in the browser. The fs scope is restricted to $APPDATA/canvases,
// so metadata is cached here (refreshed on every open/save via the Rust
// load_graph/save_graph commands, which are not scope-restricted).
interface ExternalEntry {
    name: string;
    hasWeld: boolean;
    mcpAutoStart: boolean;
    lastOpenedMs: number;
    sizeBytes: number;
}
type ExternalIndex = Record<string, ExternalEntry>; // keyed by absolute path

const sanitizeName = (name: string): string => {
    return name
        .replace(/\.\.[/\\]/g, '')
        .replace(/[/\\]/g, '-')
        .replace(/[\x00-\x1f]/g, '')
        .replace(/[<>:"|?*]/g, '')
        .trim();
};

let _libraryDirCache: string | null = null;

export const getLibraryDir = async (): Promise<string> => {
    if (!_libraryDirCache) {
        _libraryDirCache = await join(await appDataDir(), LIB_DIR);
    }
    return _libraryDirCache;
};

const ensureLibraryDir = async () => {
    if (!(await exists(LIB_DIR, FS_OPTS))) {
        await mkdir(LIB_DIR, { ...FS_OPTS, recursive: true });
    }
};

const readIndex = async (): Promise<LibraryIndex> => {
    try {
        if (await exists(INDEX_FILE, FS_OPTS)) {
            return JSON.parse(await readTextFile(INDEX_FILE, FS_OPTS));
        }
    } catch (e) {
        console.warn('[CanvasLibrary] index.json unreadable — rebuilding.', e);
    }
    return {};
};

const writeIndex = async (index: LibraryIndex) => {
    try {
        await writeTextFile(INDEX_FILE, JSON.stringify(index), FS_OPTS);
    } catch (e) {
        console.warn('[CanvasLibrary] Failed to write index.json:', e);
    }
};

const readExternal = async (): Promise<ExternalIndex> => {
    try {
        if (await exists(EXTERNAL_FILE, FS_OPTS)) {
            return JSON.parse(await readTextFile(EXTERNAL_FILE, FS_OPTS));
        }
    } catch (e) {
        console.warn('[CanvasLibrary] external.json unreadable — resetting.', e);
    }
    return {};
};

const writeExternal = async (index: ExternalIndex) => {
    try {
        await ensureLibraryDir();
        await writeTextFile(EXTERNAL_FILE, JSON.stringify(index), FS_OPTS);
    } catch (e) {
        console.warn('[CanvasLibrary] Failed to write external.json:', e);
    }
};

/**
 * Records a .steel opened or saved outside the library folder so the browser
 * lists it. Called after every successful loadStateFromPath / saveStateToFile.
 */
export const registerExternalCanvas = async (filePath: string, sizeBytes = 0): Promise<void> => {
    try {
        const libDir = await getLibraryDir();
        if (filePath.startsWith(libDir)) return; // managed by the normal index
        const store = useStore.getState();
        const fileName = filePath.split(/[\\/]/).pop() || filePath;
        const index = await readExternal();
        index[filePath] = {
            name: fileName.replace(/\.steel$/, ''),
            hasWeld: !!store.swarmKey,
            mcpAutoStart: store.mcpAutoStart,
            lastOpenedMs: Date.now(),
            sizeBytes: sizeBytes || index[filePath]?.sizeBytes || 0
        };
        await writeExternal(index);
    } catch (e) {
        console.warn('[CanvasLibrary] registerExternalCanvas failed:', e);
    }
};

export const unregisterExternalCanvas = async (filePath: string): Promise<void> => {
    const index = await readExternal();
    if (filePath in index) {
        delete index[filePath];
        await writeExternal(index);
    }
};

/** Parses badge fields from a .steel file inside the library. */
const parseBadges = async (fileName: string): Promise<{ hasWeld: boolean; mcpAutoStart: boolean }> => {
    try {
        const raw = await readTextFile(`${LIB_DIR}/${fileName}`, FS_OPTS);
        const parsed = JSON.parse(raw);
        return {
            hasWeld: !!parsed.swarm_key,
            mcpAutoStart: parsed.mcp_auto_start === true
        };
    } catch (e) {
        console.warn(`[CanvasLibrary] Could not parse ${fileName}:`, e);
        return { hasWeld: false, mcpAutoStart: false };
    }
};

export const listCanvases = async (): Promise<CanvasMeta[]> => {
    await ensureLibraryDir();
    const libDir = await getLibraryDir();
    const index = await readIndex();
    const nextIndex: LibraryIndex = {};
    const metas: CanvasMeta[] = [];

    const entries = await readDir(LIB_DIR, FS_OPTS);
    for (const entry of entries) {
        if (!entry.isFile || !entry.name.endsWith('.steel')) continue;

        let modifiedMs = 0;
        let sizeBytes = 0;
        try {
            const info = await stat(`${LIB_DIR}/${entry.name}`, FS_OPTS);
            modifiedMs = info.mtime ? new Date(info.mtime).getTime() : 0;
            sizeBytes = info.size;
        } catch { /* race: file deleted between readDir and stat */ continue; }

        const cached = index[entry.name];
        const badges = (cached && cached.modifiedMs === modifiedMs)
            ? { hasWeld: cached.hasWeld, mcpAutoStart: cached.mcpAutoStart }
            : await parseBadges(entry.name);

        nextIndex[entry.name] = { modifiedMs, ...badges };
        metas.push({
            fileName: entry.name,
            name: entry.name.replace(/\.steel$/, ''),
            path: await join(libDir, entry.name),
            modifiedMs,
            sizeBytes,
            ...badges
        });
    }

    await writeIndex(nextIndex);

    // Externally registered canvases (metadata cached at open/save time — the
    // fs scope doesn't allow stat'ing arbitrary paths)
    const external = await readExternal();
    for (const [path, entry] of Object.entries(external)) {
        metas.push({
            fileName: path, // unique key for the UI
            name: entry.name,
            path,
            modifiedMs: entry.lastOpenedMs,
            sizeBytes: entry.sizeBytes,
            hasWeld: entry.hasWeld,
            mcpAutoStart: entry.mcpAutoStart,
            external: true
        });
    }

    return metas.sort((a, b) => b.modifiedMs - a.modifiedMs);
};

/** Creates a minimal v1.2 .steel (empty ydoc) and returns its meta. */
export const createCanvas = async (rawName: string): Promise<CanvasMeta> => {
    await ensureLibraryDir();
    const name = sanitizeName(rawName) || 'untitled';

    // Dedupe: "name", "name-2", "name-3", ...
    let fileName = `${name}.steel`;
    let n = 2;
    while (await exists(`${LIB_DIR}/${fileName}`, FS_OPTS)) {
        fileName = `${name}-${n++}.steel`;
    }

    const ydoc = new Y.Doc();
    const data = {
        version: '1.2',
        swarm_key: null,
        recentTags: [],
        allTags: [],
        transform: { x: 0, y: 0, scale: 1 },
        mcp_auto_start: false,
        mcp_token: null,
        yjs_binary: base64.fromByteArray(Y.encodeStateAsUpdate(ydoc))
    };
    await writeTextFile(`${LIB_DIR}/${fileName}`, JSON.stringify(data, null, 2), FS_OPTS);

    const libDir = await getLibraryDir();
    return {
        fileName,
        name: fileName.replace(/\.steel$/, ''),
        path: await join(libDir, fileName),
        modifiedMs: Date.now(),
        hasWeld: false,
        mcpAutoStart: false,
        sizeBytes: 0
    };
};

export const renameCanvas = async (meta: CanvasMeta, rawNewName: string): Promise<void> => {
    if (meta.external) throw new Error('External canvases are managed by their original folder');
    const newName = sanitizeName(rawNewName);
    if (!newName || newName === meta.name) return;
    const newFileName = `${newName}.steel`;
    if (await exists(`${LIB_DIR}/${newFileName}`, FS_OPTS)) {
        throw new Error(`A canvas named '${newName}' already exists`);
    }
    await rename(`${LIB_DIR}/${meta.fileName}`, `${LIB_DIR}/${newFileName}`, {
        oldPathBaseDir: BaseDirectory.AppData,
        newPathBaseDir: BaseDirectory.AppData
    });
    // If the renamed canvas is currently open, keep the save target in sync.
    const store = useStore.getState();
    if (store.activeWorkspacePath === meta.path) {
        store.setActiveWorkspacePath(await join(await getLibraryDir(), newFileName));
    }
};

export const deleteCanvas = async (meta: CanvasMeta): Promise<void> => {
    if (meta.external) {
        // Never delete the file itself — just forget the registration
        await unregisterExternalCanvas(meta.path);
        return;
    }
    await remove(`${LIB_DIR}/${meta.fileName}`, FS_OPTS);
    const store = useStore.getState();
    if (store.activeWorkspacePath === meta.path) {
        store.setActiveWorkspacePath(null);
    }
};

export const duplicateCanvas = async (meta: CanvasMeta): Promise<void> => {
    await ensureLibraryDir();
    let copyName = `${meta.name}-copy.steel`;
    let n = 2;
    while (await exists(`${LIB_DIR}/${copyName}`, FS_OPTS)) {
        copyName = `${meta.name}-copy-${n++}.steel`;
    }
    if (meta.external) {
        // Copy INTO the library — read via the Rust command (fs scope is
        // restricted to the library folder, load_graph is not)
        const { invoke } = await import('@tauri-apps/api/core');
        const raw: string = await invoke('load_graph', { path: meta.path });
        await writeTextFile(`${LIB_DIR}/${copyName}`, raw, FS_OPTS);
        return;
    }
    await copyFile(`${LIB_DIR}/${meta.fileName}`, `${LIB_DIR}/${copyName}`, {
        fromPathBaseDir: BaseDirectory.AppData,
        toPathBaseDir: BaseDirectory.AppData
    });
};

/**
 * Saves the open canvas (if it has a path), disconnects Weld, resets the doc
 * and returns to the CanvasBrowser menu.
 */
export const closeCanvasToMenu = async (): Promise<void> => {
    const store = useStore.getState();
    if (store.activeWorkspacePath) {
        const { saveStateToFile } = await import('./persistence');
        await saveStateToFile();
    }
    const { newCanvas } = await import('./persistence');
    newCanvas();
    useStore.getState().setView('browser');
};

/**
 * Hook called after every saveStateToFile: refreshes the index entry when the
 * saved path lives inside the library, so badges stay current without a rescan.
 */
export const notifyCanvasSaved = async (filePath: string): Promise<void> => {
    try {
        const libDir = await getLibraryDir();
        if (!filePath.startsWith(libDir)) {
            // Saved outside the library (Save As / external file) — keep it listed
            await registerExternalCanvas(filePath);
            return;
        }
        const fileName = filePath.slice(libDir.length).replace(/^[\\/]/, '');
        if (!fileName || fileName.includes('/') || fileName.includes('\\')) return;

        const info = await stat(`${LIB_DIR}/${fileName}`, FS_OPTS);
        const store = useStore.getState();
        const index = await readIndex();
        index[fileName] = {
            modifiedMs: info.mtime ? new Date(info.mtime).getTime() : 0,
            hasWeld: !!store.swarmKey,
            mcpAutoStart: store.mcpAutoStart
        };
        await writeIndex(index);
    } catch (e) {
        console.warn('[CanvasLibrary] notifyCanvasSaved failed:', e);
    }
};
