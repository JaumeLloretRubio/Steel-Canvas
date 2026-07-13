import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as Y from 'yjs';

// weldNetwork arrastra y-webrtc y todo el runtime P2P: se sustituye por un
// Y.Doc real en memoria, suficiente para probar la lógica de notesDoc
vi.mock('./weldNetwork', () => {
    const ydoc = new Y.Doc();
    return {
        weldState: {
            ydoc,
            yNodes: ydoc.getMap('nodes'),
            yEdges: ydoc.getMap('edges'),
            yFolders: ydoc.getMap('folders'),
        },
    };
});

import { weldState } from './weldNetwork';
import {
    getNotesFragment,
    deriveSummary,
    docIsEmpty,
    reconcileNodeRefEdges,
    updateDerivedSummary,
    importLegacySummaryIfNeeded,
} from './notesDoc';

const text = (t: string) => ({ type: 'text', text: t, styles: {} });
const paragraph = (t = '') => ({ type: 'paragraph', content: t ? [text(t)] : [], children: [] });
const mention = (targetNodeId: string) => ({ type: 'nodeRef', props: { targetNodeId } });

const setNode = (id: string, extra: Record<string, unknown> = {}) =>
    weldState.yNodes.set(id, { id, x: 0, y: 0, name: id, summary: '', type: 'text', ...extra });

beforeEach(() => {
    weldState.yNodes.clear();
    weldState.yEdges.clear();
});

describe('getNotesFragment', () => {
    it('uses the legacy "notion-" key so existing .steel files keep loading', () => {
        // Guardia de compatibilidad: cambiar esta clave dejaría ilegibles las notas guardadas
        const fragment = getNotesFragment('abc');
        expect(fragment).toBe(weldState.ydoc.getXmlFragment('notion-abc'));
    });
});

describe('deriveSummary', () => {
    it('returns the first non-empty plain text', () => {
        expect(deriveSummary([paragraph(), paragraph('hola'), paragraph('mundo')])).toBe('hola');
    });

    it('truncates long text at 200 chars with ellipsis', () => {
        const long = 'x'.repeat(250);
        const out = deriveSummary([paragraph(long)]);
        expect(out).toHaveLength(201);
        expect(out.endsWith('…')).toBe(true);
    });

    it('reads text inside links', () => {
        const block = { type: 'paragraph', content: [{ type: 'link', content: [text('enlace')] }], children: [] };
        expect(deriveSummary([block])).toBe('enlace');
    });

    it('returns empty string when there is no text', () => {
        expect(deriveSummary([paragraph()])).toBe('');
    });
});

describe('docIsEmpty', () => {
    it('is true for empty paragraphs only', () => {
        expect(docIsEmpty([paragraph(), paragraph()])).toBe(true);
    });

    it('is false with any text or non-paragraph block', () => {
        expect(docIsEmpty([paragraph('x')])).toBe(false);
        expect(docIsEmpty([{ type: 'image', content: undefined, children: [] }])).toBe(false);
    });
});

describe('reconcileNodeRefEdges', () => {
    it('creates a deterministic edge per mention', () => {
        setNode('a');
        setNode('b');
        reconcileNodeRefEdges('a', [{ type: 'paragraph', content: [mention('b')], children: [] }]);
        const edge = weldState.yEdges.get('nref-a-b') as any;
        expect(edge).toBeTruthy();
        expect(edge.source).toBe('a');
        expect(edge.target).toBe('b');
    });

    it('removes the edge when the mention disappears', () => {
        setNode('a');
        setNode('b');
        reconcileNodeRefEdges('a', [{ type: 'paragraph', content: [mention('b')], children: [] }]);
        reconcileNodeRefEdges('a', [paragraph('sin menciones')]);
        expect(weldState.yEdges.get('nref-a-b')).toBeUndefined();
    });

    it('ignores self-references and missing targets', () => {
        setNode('a');
        reconcileNodeRefEdges('a', [{
            type: 'paragraph',
            content: [mention('a'), mention('ghost')],
            children: [],
        }]);
        expect(weldState.yEdges.size).toBe(0);
    });

    it('finds mentions in nested children blocks', () => {
        setNode('a');
        setNode('b');
        const nested = { type: 'paragraph', content: [], children: [{ type: 'paragraph', content: [mention('b')], children: [] }] };
        reconcileNodeRefEdges('a', [nested]);
        expect(weldState.yEdges.get('nref-a-b')).toBeTruthy();
    });
});

describe('updateDerivedSummary', () => {
    it('writes the derived summary to the node', () => {
        setNode('a');
        updateDerivedSummary('a', [paragraph('resumen nuevo')]);
        expect((weldState.yNodes.get('a') as any).summary).toBe('resumen nuevo');
    });

    it('does not touch file-linked nodes (summary is the file preview)', () => {
        setNode('a', { filePath: 'C:/x.txt', summary: 'preview' });
        updateDerivedSummary('a', [paragraph('otra cosa')]);
        expect((weldState.yNodes.get('a') as any).summary).toBe('preview');
    });
});

describe('importLegacySummaryIfNeeded', () => {
    const makeEditor = (document: any[] = [paragraph()]) => ({
        document,
        tryParseMarkdownToBlocks: vi.fn(async (md: string) => [paragraph(md)]),
        replaceBlocks: vi.fn(),
    });

    it('imports the summary into an empty doc and marks notesImported', async () => {
        setNode('a', { summary: 'linea1\nlinea2' });
        const editor = makeEditor();
        await importLegacySummaryIfNeeded('a', editor);
        expect(editor.replaceBlocks).toHaveBeenCalled();
        expect((weldState.yNodes.get('a') as any).notesImported).toBe(true);
    });

    it('respects the legacy notionImported flag from older .steel files', async () => {
        setNode('a', { summary: 'algo', notionImported: true });
        const editor = makeEditor();
        await importLegacySummaryIfNeeded('a', editor);
        expect(editor.replaceBlocks).not.toHaveBeenCalled();
    });

    it('does not import into a doc that already has content', async () => {
        setNode('a', { summary: 'algo' });
        const editor = makeEditor([paragraph('contenido existente')]);
        await importLegacySummaryIfNeeded('a', editor);
        expect(editor.replaceBlocks).not.toHaveBeenCalled();
        expect((weldState.yNodes.get('a') as any).notesImported).toBe(true);
    });

    it('skips file-linked nodes', async () => {
        setNode('a', { summary: 'preview', filePath: 'C:/x.txt' });
        const editor = makeEditor();
        await importLegacySummaryIfNeeded('a', editor);
        expect(editor.replaceBlocks).not.toHaveBeenCalled();
        expect((weldState.yNodes.get('a') as any).notesImported).toBeUndefined();
    });
});
