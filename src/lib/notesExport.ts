import { invoke } from '@tauri-apps/api/core';
import { getNotesFragment, updateDerivedSummary } from './notesDoc';
import { useStore } from '../store/useStore';

/**
 * Serialización del contenido de bloques (BlockNote/Yjs) para exportación.
 *
 * El contenido real de los nodos "de texto" vive en un Y.XmlFragment
 * (`notes-<nodeId>`), no en node.summary (que es solo un preview derivado).
 * Aquí se convierte ese fragmento a bloques y de ahí a HTML/Markdown.
 *
 * BlockNote se importa dinámicamente para no meterlo en el bundle principal
 * (el editor ya se carga lazy en NotesEditor).
 */

let editorPromise: Promise<any> | null = null;

/** Editor headless compartido — solo se usa para conversiones, nunca se monta. */
const getHeadlessEditor = async (): Promise<any> => {
    if (!editorPromise) {
        editorPromise = (async () => {
            const [{ BlockNoteEditor }, { steelSchema }] = await Promise.all([
                import('@blocknote/core'),
                import('../components/notes/schema'),
            ]);
            return BlockNoteEditor.create({ schema: steelSchema });
        })();
    }
    return editorPromise;
};

/** Bloques del documento de un nodo, o null si nunca se editó / está vacío. */
export const getNodeBlocks = async (nodeId: string): Promise<any[] | null> => {
    const fragment = getNotesFragment(nodeId);
    if (fragment.length === 0) return null;
    const editor = await getHeadlessEditor();
    const { yXmlFragmentToBlocks } = await import('@blocknote/core/yjs');
    const blocks = yXmlFragmentToBlocks(editor, fragment);
    return blocks && blocks.length > 0 ? blocks : null;
};

/** true si el documento solo contiene párrafos vacíos (nada que exportar). */
export const blocksAreEmpty = (blocks: any[]): boolean =>
    blocks.every(b =>
        b.type === 'paragraph'
        && (!Array.isArray(b.content) || b.content.length === 0)
        && (!b.children || b.children.length === 0)
    );

const fileName = (path: string) => path.split(/[\\/]/).pop() || path;

/** Menciones @nodo (inline custom, React) → texto plano con el nombre del nodo. */
const normalizeInlineContent = (content: any): any => {
    if (!Array.isArray(content)) return content; // tablas: objeto tableContent, se deja tal cual
    return content.map((ic) => {
        if (ic?.type === 'nodeRef') {
            const node = useStore.getState().nodes.find(n => n.id === ic.props?.targetNodeId);
            return { type: 'text', text: `@${node?.name || 'node'}`, styles: { bold: true } };
        }
        return ic;
    });
};

/**
 * Los bloques custom de Steel se renderizan con React, así que el serializador
 * headless no puede exportarlos: se traducen a bloques core equivalentes.
 */
const normalizeBlock = async (block: any): Promise<any> => {
    const children = await Promise.all((block.children || []).map(normalizeBlock));

    if (block.type === 'codeSnippet') {
        let code = '';
        try {
            code = await invoke<string>('load_file', { path: block.props.filePath });
            const from = Number(block.props.fromLine) || 0;
            const to = Number(block.props.toLine) || 0;
            if (from > 0 && to >= from) {
                code = code.split('\n').slice(from - 1, to).join('\n');
            }
        } catch {
            code = `[Could not read file: ${block.props.filePath}]`;
        }
        return {
            type: 'codeBlock',
            props: { language: block.props.lang || 'text' },
            content: [{ type: 'text', text: code, styles: {} }],
            children,
        };
    }
    if (block.type === 'fileRef') {
        const path = block.props.filePath || '';
        return {
            type: 'paragraph',
            content: [{ type: 'text', text: `[File: ${fileName(path)}] ${path}`, styles: { italic: true } }],
            children,
        };
    }
    if (block.type === 'model3d') {
        const path = block.props.filePath || '';
        return {
            type: 'paragraph',
            content: [{ type: 'text', text: `[3D model: ${fileName(path)}]`, styles: { italic: true } }],
            children,
        };
    }
    if (Array.isArray(block.content)) {
        return { ...block, content: normalizeInlineContent(block.content), children };
    }
    return { ...block, children };
};

/** HTML semántico (h1-h3, p, ul/ol, table, img...) para el render del PDF. */
export const blocksToExportHtml = async (blocks: any[]): Promise<string> => {
    const editor = await getHeadlessEditor();
    const normalized = await Promise.all(blocks.map(normalizeBlock));
    return editor.blocksToHTMLLossy(normalized);
};

/** Markdown para exportaciones .md / .txt. */
export const blocksToExportMarkdown = async (blocks: any[]): Promise<string> => {
    const editor = await getHeadlessEditor();
    const normalized = await Promise.all(blocks.map(normalizeBlock));
    return editor.blocksToMarkdownLossy(normalized);
};

/** Markdown → bloques BlockNote (para escribir notas desde MCP). */
export const markdownToBlocks = async (markdown: string): Promise<any[]> => {
    const editor = await getHeadlessEditor();
    return editor.tryParseMarkdownToBlocks(markdown);
};

/**
 * Reemplaza el documento de bloques de un nodo y refresca el preview del
 * canvas. Escribe directamente sobre el Y.XmlFragment, así que sincroniza
 * por Weld y llega en vivo a cualquier editor abierto sobre ese nodo.
 */
export const setNodeBlocks = async (nodeId: string, blocks: any[]): Promise<void> => {
    const editor = await getHeadlessEditor();
    const { blocksToYXmlFragment } = await import('@blocknote/core/yjs');
    blocksToYXmlFragment(editor, blocks, getNotesFragment(nodeId));
    updateDerivedSummary(nodeId, blocks);
};
