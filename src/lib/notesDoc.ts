import * as Y from 'yjs';
import { weldState } from './weldNetwork';
import { Node } from '../types';

/**
 * Per-node block document for the Notes view. Lives in the shared Yjs doc
 * (same pattern as `sketch-${nodeId}` arrays) so it syncs over Weld and is
 * serialized into .steel files for free.
 *
 * All automatic graph writes triggered by the editor (derived summary, import
 * flag, nodeRef edges) use the 'notes-auto' transaction origin so the global
 * graph UndoManager (which only tracks origin null) never captures them.
 */
export const NOTES_AUTO_ORIGIN = 'notes-auto';

// El prefijo 'notion-' es la clave histórica con la que los documentos quedaron
// serializados dentro del estado Yjs de los .steel existentes — NO renombrar,
// cambiarlo dejaría ilegible el contenido de todas las notas ya guardadas.
export const getNotesFragment = (nodeId: string): Y.XmlFragment =>
    weldState.ydoc.getXmlFragment(`notion-${nodeId}`);

/** First non-empty plain text in the document, used as the canvas preview. */
export const deriveSummary = (blocks: any[]): string => {
    for (const block of blocks) {
        const text = blockPlainText(block);
        if (text) return text.length > 200 ? text.slice(0, 200) + '…' : text;
    }
    return '';
};

const blockPlainText = (block: any): string => {
    if (!block) return '';
    let text = '';
    if (Array.isArray(block.content)) {
        for (const inline of block.content) {
            if (typeof inline?.text === 'string') text += inline.text;
            else if (inline?.type === 'link' && Array.isArray(inline.content)) {
                for (const c of inline.content) if (typeof c?.text === 'string') text += c.text;
            }
        }
    }
    return text.trim();
};

/** True when the document has no visible text or non-paragraph blocks yet. */
export const docIsEmpty = (blocks: any[]): boolean =>
    blocks.every(b => b.type === 'paragraph' && !blockPlainText(b) && (!b.children || b.children.length === 0));

/**
 * One-time migration: when a node already had classic content (summary) but no
 * block document yet, seed the document with it. The notesImported flag is a
 * LWW marker so two peers don't import twice; the empty-doc re-check narrows
 * the race window further.
 */
export const importLegacySummaryIfNeeded = async (nodeId: string, editor: any): Promise<void> => {
    const node = weldState.yNodes.get(nodeId) as Node | undefined;
    // notionImported es el nombre legacy del marcador, persistido en .steel antiguos
    if (!node || node.notesImported || node.notionImported) return;
    // File-linked nodes: summary is a preview of the file, not block content
    if (node.filePath) return;

    const markImported = () => {
        const fresh = weldState.yNodes.get(nodeId) as Node | undefined;
        if (fresh && !fresh.notesImported && !fresh.notionImported) {
            weldState.ydoc.transact(() => {
                weldState.yNodes.set(nodeId, { ...fresh, notesImported: true });
            }, NOTES_AUTO_ORIGIN);
        }
    };

    if (!node.summary || !docIsEmpty(editor.document)) {
        markImported();
        return;
    }

    try {
        const blocks = node.type === 'md'
            ? await editor.tryParseMarkdownToBlocks(node.summary)
            : node.summary.split('\n').map((line: string) => ({ type: 'paragraph', content: line }));
        // Re-check emptiness right before writing — a remote peer may have imported meanwhile
        if (docIsEmpty(editor.document)) {
            editor.replaceBlocks(editor.document, blocks);
        }
    } catch (e) {
        console.warn('[Notes] Legacy summary import failed:', e);
    }
    markImported();
};

/**
 * Bidirectional nodeRef <-> edge sync. Edges created from nodeRef mentions use
 * the deterministic id `nref-${source}-${target}` so reconciliation is
 * idempotent across peers and never touches manually drawn edges.
 * Called from the editor's debounced onChange: inserting a mention creates the
 * arrow, deleting it (including editor undo) removes it.
 */
export const reconcileNodeRefEdges = (nodeId: string, blocks: any[]): void => {
    const targets = new Set<string>();
    const walk = (block: any) => {
        if (Array.isArray(block?.content)) {
            for (const inline of block.content) {
                if (inline?.type === 'nodeRef' && inline.props?.targetNodeId) {
                    targets.add(inline.props.targetNodeId);
                }
            }
        }
        if (Array.isArray(block?.children)) block.children.forEach(walk);
    };
    blocks.forEach(walk);
    targets.delete(nodeId); // no self-references

    const prefix = `nref-${nodeId}-`;
    const existing = new Set<string>();
    weldState.yEdges.forEach((_v: any, key: string) => {
        if (key.startsWith(prefix)) existing.add(key.slice(prefix.length));
    });

    const toAdd = [...targets].filter(t => !existing.has(t) && weldState.yNodes.has(t));
    const toRemove = [...existing].filter(t => !targets.has(t));
    if (toAdd.length === 0 && toRemove.length === 0) return;

    weldState.ydoc.transact(() => {
        for (const t of toAdd) {
            weldState.yEdges.set(`${prefix}${t}`, {
                id: `${prefix}${t}`,
                source: nodeId,
                target: t,
                type: 'dependency',
            });
        }
        for (const t of toRemove) {
            weldState.yEdges.delete(`${prefix}${t}`);
        }
    }, NOTES_AUTO_ORIGIN);
};

/** Updates the node's canvas preview from the block document (debounced caller). */
export const updateDerivedSummary = (nodeId: string, blocks: any[]): void => {
    const node = weldState.yNodes.get(nodeId) as Node | undefined;
    if (!node) return;
    // File-linked nodes keep their file-content preview as summary
    if (node.filePath) return;
    const summary = deriveSummary(blocks);
    if (summary === node.summary) return;
    weldState.ydoc.transact(() => {
        weldState.yNodes.set(nodeId, { ...node, summary });
    }, NOTES_AUTO_ORIGIN);
};
