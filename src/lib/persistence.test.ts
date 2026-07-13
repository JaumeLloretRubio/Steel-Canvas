import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as Y from 'yjs';

// Sistema de ficheros en memoria detrás de los comandos Tauri
const memFiles = new Map<string, string>();

vi.mock('@tauri-apps/api/core', () => ({
    invoke: vi.fn(async (cmd: string, args: any) => {
        if (cmd === 'save_graph') { memFiles.set(args.path, args.data); return null; }
        if (cmd === 'load_graph') {
            if (!memFiles.has(args.path)) throw new Error(`File not found: ${args.path}`);
            return memFiles.get(args.path);
        }
        return null;
    }),
    convertFileSrc: (p: string) => `http://asset.localhost/${encodeURIComponent(p)}`,
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
    save: vi.fn(async () => 'C:/mem/test.steel'),
    open: vi.fn(async () => 'C:/mem/test.steel'),
}));

// Réplica mínima del runtime Yjs de weldNetwork: doc real en memoria,
// applyWeldBinary intercambia el doc igual que el real (sin red ni observers)
vi.mock('./weldNetwork', async () => {
    const Y = await import('yjs');
    const makeDoc = () => {
        const ydoc = new Y.Doc();
        return { ydoc, yNodes: ydoc.getMap('nodes'), yEdges: ydoc.getMap('edges'), yFolders: ydoc.getMap('folders') };
    };
    const weldState: any = makeDoc();
    return {
        weldState,
        applyWeldBinary: vi.fn((binary: Uint8Array | null) => {
            Object.assign(weldState, makeDoc());
            if (binary) Y.applyUpdate(weldState.ydoc, binary);
        }),
        startWeld: vi.fn(),
        stopWeld: vi.fn(),
        getAwareness: () => null,
        setWeldSyncCallback: vi.fn(),
        testWeldConnectivity: vi.fn(),
        weldUndo: vi.fn(),
        weldRedo: vi.fn(),
    };
});

import { weldState, startWeld } from './weldNetwork';
import { useStore } from '../store/useStore';
import { saveStateToFile, loadStateFromPath, newCanvas } from './persistence';

const PATH = 'C:/mem/test.steel';

const seedNode = (id: string) =>
    weldState.yNodes.set(id, { id, name: id, x: 1, y: 2, summary: 'contenido', type: 'text' });

beforeEach(() => {
    memFiles.clear();
    newCanvas();
    useStore.setState({ activeWorkspacePath: null, swarmKey: null });
});

describe('save -> load round trip (.steel v1.2)', () => {
    it('preserves graph content, tags, transform and view mode', async () => {
        seedNode('n1');
        weldState.yEdges.set('e1', { id: 'e1', source: 'n1', target: 'n1', type: 'dependency' });
        weldState.ydoc.getXmlFragment('notion-n1').insert(0, [new Y.XmlElement('paragraph')]);
        useStore.setState({
            recentTags: ['uno'],
            allTags: ['uno', 'dos'],
            transform: { x: 10, y: 20, scale: 1.5 },
            canvasViewMode: 'notes',
        });

        await saveStateToFile();
        expect(memFiles.has(PATH)).toBe(true);

        newCanvas(); // limpiar todo antes de recargar
        expect(weldState.yNodes.size).toBe(0);

        await loadStateFromPath(PATH);
        const s = useStore.getState();
        expect((weldState.yNodes.get('n1') as any).summary).toBe('contenido');
        expect(weldState.yEdges.size).toBe(1);
        expect(weldState.ydoc.getXmlFragment('notion-n1').length).toBe(1);
        expect(s.recentTags).toEqual(['uno']);
        expect(s.allTags).toEqual(['uno', 'dos']);
        expect(s.transform).toEqual({ x: 10, y: 20, scale: 1.5 });
        expect(s.canvasViewMode).toBe('notes');
        expect(s.activeWorkspacePath).toBe(PATH);
    });

    it('compacts the snapshot when no Weld session is attached', async () => {
        seedNode('n1');
        // Churn de edición de nota: los structs CRDT sobreviven aunque haya GC
        const frag = weldState.ydoc.getXmlFragment('notion-n1');
        for (let i = 0; i < 200; i++) {
            weldState.yNodes.set('n1', { id: 'n1', name: `v${i}`, x: i, y: i, summary: 'x'.repeat(40), type: 'text' });
            const p = new Y.XmlElement('paragraph');
            p.insert(0, [new Y.XmlText(`linea ${i}`)]);
            frag.insert(frag.length, [p]);
            if (i % 2 === 0) frag.delete(frag.length - 1, 1);
        }
        const rawSize = Y.encodeStateAsUpdate(weldState.ydoc).byteLength;

        await saveStateToFile();
        const saved = JSON.parse(memFiles.get(PATH)!);
        const savedBinary = Uint8Array.from(atob(saved.yjs_binary), c => c.charCodeAt(0));
        expect(savedBinary.byteLength).toBeLessThan(rawSize);

        // Y el contenido sigue siendo el último estado
        await loadStateFromPath(PATH);
        expect((weldState.yNodes.get('n1') as any).name).toBe('v199');
        expect(weldState.ydoc.getXmlFragment('notion-n1').length).toBe(100);
    });

    it('does NOT compact while a Weld session is active (peer re-sync would duplicate)', async () => {
        seedNode('n1');
        for (let i = 0; i < 50; i++) {
            weldState.yNodes.set('n1', { id: 'n1', name: `v${i}`, x: 0, y: 0, summary: 'x'.repeat(40), type: 'text' });
        }
        useStore.setState({ swarmKey: 'sala-test' });
        const rawSize = Y.encodeStateAsUpdate(weldState.ydoc).byteLength;

        await saveStateToFile();
        const saved = JSON.parse(memFiles.get(PATH)!);
        const savedBinary = Uint8Array.from(atob(saved.yjs_binary), c => c.charCodeAt(0));
        expect(savedBinary.byteLength).toBe(rawSize);
        expect(saved.swarm_key).toBe('sala-test');
    });
});

describe('loadStateFromPath compatibility', () => {
    it('maps the legacy canvas_view_mode "notion" to "notes"', async () => {
        memFiles.set(PATH, JSON.stringify({ version: '1.2', canvas_view_mode: 'notion', yjs_binary: null, nodes: [] }));
        await loadStateFromPath(PATH);
        expect(useStore.getState().canvasViewMode).toBe('notes');
    });

    it('migrates legacy plain-JSON files (nodes/edges arrays)', async () => {
        memFiles.set(PATH, JSON.stringify({
            nodes: [{ id: 'old1', name: 'viejo', x: 5, y: 5, summary: '', type: 'text' }],
            edges: [{ id: 'oe1', source: 'old1', target: 'old1' }],
        }));
        await loadStateFromPath(PATH);
        expect((weldState.yNodes.get('old1') as any).name).toBe('viejo');
        expect(weldState.yEdges.size).toBe(1);
    });

    it('sanitizes a corrupt transform to the default', async () => {
        memFiles.set(PATH, JSON.stringify({ version: '1.2', transform: { x: NaN, y: 'no', scale: -4 } }));
        await loadStateFromPath(PATH);
        expect(useStore.getState().transform).toEqual({ x: 0, y: 0, scale: 1 });
    });

    it('clamps an out-of-range scale into [0.2, 3]', async () => {
        memFiles.set(PATH, JSON.stringify({ version: '1.2', transform: { x: 1, y: 2, scale: 99 } }));
        await loadStateFromPath(PATH);
        expect(useStore.getState().transform.scale).toBe(3);
    });

    it('rejects non-array tag lists', async () => {
        memFiles.set(PATH, JSON.stringify({ version: '1.2', recentTags: 'hack', allTags: { a: 1 } }));
        await loadStateFromPath(PATH);
        expect(useStore.getState().recentTags).toEqual([]);
        expect(useStore.getState().allTags).toEqual([]);
    });

    it('starts Weld when the file has a swarm key', async () => {
        memFiles.set(PATH, JSON.stringify({ version: '1.2', swarm_key: 'sala-x' }));
        await loadStateFromPath(PATH);
        expect(startWeld).toHaveBeenCalledWith('sala-x');
        expect(useStore.getState().swarmKey).toBe('sala-x');
    });
});

describe('newCanvas', () => {
    it('clears the graph and resets file association and view state', async () => {
        seedNode('n1');
        useStore.setState({ activeWorkspacePath: PATH, canvasViewMode: 'notes', recentTags: ['t'] });
        newCanvas();
        expect(weldState.yNodes.size).toBe(0);
        const s = useStore.getState();
        expect(s.activeWorkspacePath).toBeNull();
        expect(s.canvasViewMode).toBe('graph');
        expect(s.recentTags).toEqual([]);
    });
});
