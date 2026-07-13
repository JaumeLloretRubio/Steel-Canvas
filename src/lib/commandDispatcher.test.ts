import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('@tauri-apps/api/core', () => ({
    invoke: vi.fn(async () => null),
    convertFileSrc: (p: string) => p,
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ save: vi.fn(), open: vi.fn() }));

vi.mock('./weldNetwork', async () => {
    const Y = await import('yjs');
    const ydoc = new Y.Doc();
    return {
        weldState: { ydoc, yNodes: ydoc.getMap('nodes'), yEdges: ydoc.getMap('edges'), yFolders: ydoc.getMap('folders') },
        applyWeldBinary: vi.fn(),
        startWeld: vi.fn(),
        stopWeld: vi.fn(),
        getAwareness: () => null,
        setWeldSyncCallback: vi.fn(),
        testWeldConnectivity: vi.fn(),
        weldUndo: vi.fn(),
        weldRedo: vi.fn(),
    };
});

import { weldState } from './weldNetwork';
import { useStore } from '../store/useStore';
import { dispatchCommand } from './commandDispatcher';

beforeEach(() => {
    weldState.yNodes.clear();
    weldState.yEdges.clear();
    weldState.yFolders.clear();
    useStore.setState({ canvasViewMode: 'graph' });
});

describe('dispatchCommand', () => {
    it('ignores input that is not a slash command', async () => {
        await dispatchCommand('hola mundo');
        expect(weldState.yNodes.size).toBe(0);
    });

    it('reports unknown commands as an error instead of throwing', async () => {
        const showError = vi.spyOn(useStore.getState(), 'showError');
        await expect(dispatchCommand('/nopenope')).resolves.toBeUndefined();
        expect(showError).toHaveBeenCalled();
        showError.mockRestore();
    });
});

describe('/node', () => {
    it('creates a node with the given name and position', async () => {
        await dispatchCommand('/node Tarea 100 200');
        expect(weldState.yNodes.size).toBe(1);
        const n = [...weldState.yNodes.values()][0] as any;
        expect(n.name).toBe('Tarea');
        expect(n.x).toBe(100);
        expect(n.y).toBe(200);
    });

    it('sanitizes path traversal in the name (CWE-22)', async () => {
        await dispatchCommand('/node ..\\..\\evil<x>:y');
        const n = [...weldState.yNodes.values()][0] as any;
        expect(n.name).not.toContain('..');
        expect(n.name).not.toMatch(/[/\\<>:]/);
    });

    it('requires a name', async () => {
        const showError = vi.spyOn(useStore.getState(), 'showError');
        await dispatchCommand('/node');
        expect(weldState.yNodes.size).toBe(0);
        expect(showError).toHaveBeenCalled();
        showError.mockRestore();
    });
});

describe('/link', () => {
    it('creates an edge between two ids', async () => {
        await dispatchCommand('/node A');
        await dispatchCommand('/node B');
        const [a, b] = [...weldState.yNodes.keys()];
        await dispatchCommand(`/link ${a} ${b}`);
        expect(weldState.yEdges.size).toBe(1);
        const e = [...weldState.yEdges.values()][0] as any;
        expect(e.source).toBe(a);
        expect(e.target).toBe(b);
    });
});

describe('/view', () => {
    it('switches to notes and back to graph', async () => {
        await dispatchCommand('/view note');
        expect(useStore.getState().canvasViewMode).toBe('notes');
        await dispatchCommand('/view graph');
        expect(useStore.getState().canvasViewMode).toBe('graph');
    });

    it('accepts the legacy alias "notion"', async () => {
        await dispatchCommand('/view notion');
        expect(useStore.getState().canvasViewMode).toBe('notes');
    });

    it('toggles between modes', async () => {
        await dispatchCommand('/view toggle');
        expect(useStore.getState().canvasViewMode).toBe('notes');
        await dispatchCommand('/view toggle');
        expect(useStore.getState().canvasViewMode).toBe('graph');
    });

    it('rejects invalid arguments', async () => {
        const showError = vi.spyOn(useStore.getState(), 'showError');
        await dispatchCommand('/view sideways');
        expect(useStore.getState().canvasViewMode).toBe('graph');
        expect(showError).toHaveBeenCalled();
        showError.mockRestore();
    });
});

describe('/folder', () => {
    it('creates a folder with the given rect', async () => {
        await dispatchCommand('/folder Docs 10 20 300 200');
        expect(weldState.yFolders.size).toBe(1);
        const f = [...weldState.yFolders.values()][0] as any;
        expect(f.name).toBe('Docs');
        expect(f).toMatchObject({ x: 10, y: 20, w: 300, h: 200 });
    });

    it('requires the full rect arguments', async () => {
        const showError = vi.spyOn(useStore.getState(), 'showError');
        await dispatchCommand('/folder Docs');
        expect(weldState.yFolders.size).toBe(0);
        expect(showError).toHaveBeenCalled();
        showError.mockRestore();
    });
});
