import { describe, it, expect, beforeEach, vi } from 'vitest';
import * as Y from 'yjs';

vi.mock('./weldNetwork', () => {
    const ydoc = new Y.Doc();
    return {
        weldState: { ydoc, yNodes: ydoc.getMap('nodes'), yEdges: ydoc.getMap('edges'), yFolders: ydoc.getMap('folders') },
        getAwareness: () => null,
        setWeldSyncCallback: vi.fn(),
    };
});

import { weldState } from './weldNetwork';
import { getNotesFragment } from './notesDoc';
import { markdownToBlocks, setNodeBlocks, getNodeBlocks, blocksToExportMarkdown, blocksAreEmpty } from './notesExport';

// Round trip completo de las herramientas MCP de notas:
// markdown -> bloques -> Y.XmlFragment -> bloques -> markdown
describe('notes content round trip (MCP get/set_note_content)', () => {
    beforeEach(() => {
        weldState.yNodes.clear();
        weldState.yNodes.set('n1', { id: 'n1', name: 'N1', x: 0, y: 0, summary: '', type: 'text' });
    });

    it('writes markdown into the node fragment and reads it back', async () => {
        const md = '# Titulo\n\nParrafo de prueba.\n\n- uno\n- dos';
        const blocks = await markdownToBlocks(md);
        expect(blocks.length).toBeGreaterThan(0);

        await setNodeBlocks('n1', blocks);
        expect(getNotesFragment('n1').length).toBeGreaterThan(0);

        const readBack = await getNodeBlocks('n1');
        expect(readBack).not.toBeNull();
        const out = await blocksToExportMarkdown(readBack!);
        expect(out).toContain('# Titulo');
        expect(out).toContain('Parrafo de prueba.');
        expect(out).toMatch(/[-*] uno/); // BlockNote emite viñetas con '*'
    });

    it('replaces existing content instead of appending', async () => {
        await setNodeBlocks('n1', await markdownToBlocks('contenido viejo'));
        await setNodeBlocks('n1', await markdownToBlocks('contenido nuevo'));
        const out = await blocksToExportMarkdown((await getNodeBlocks('n1'))!);
        expect(out).toContain('contenido nuevo');
        expect(out).not.toContain('contenido viejo');
    });

    it('updates the derived canvas summary on write', async () => {
        await setNodeBlocks('n1', await markdownToBlocks('# Resumen visible\n\nmas texto'));
        const node = weldState.yNodes.get('n1') as any;
        expect(node.summary).toBe('Resumen visible');
    });

    it('returns null for nodes without a block document', async () => {
        expect(await getNodeBlocks('jamas-editado')).toBeNull();
    });

    it('blocksAreEmpty detects an all-empty document', async () => {
        const blocks = await markdownToBlocks('');
        expect(blocks.length === 0 || blocksAreEmpty(blocks)).toBe(true);
    });
});
