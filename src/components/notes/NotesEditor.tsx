import React, { useEffect, useRef } from 'react';
import { useCreateBlockNote, SuggestionMenuController } from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import { filterSuggestionItems } from '@blocknote/core';
import { SuggestionMenu as SuggestionMenuExtension } from '@blocknote/core/extensions';
import '@blocknote/shadcn/style.css';
import '../../styles/notes.css';
import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { useStore } from '../../store/useStore';
import { getAwareness, weldState } from '../../lib/weldNetwork';
import { importLegacySummaryIfNeeded, updateDerivedSummary, reconcileNodeRefEdges, getNotesFragment } from '../../lib/notesDoc';
import { steelSchema } from './schema';
import { getSteelSlashMenuItems, getNodeMentionItems } from './slashItems';
import { SteelSideMenuController } from './SteelSideMenu';
import { isMobile } from '../../lib/platform';
import { EXT_TO_PRISM } from './blocks/CodeSnippetBlock';

// Same palette as GhostCursors so a peer's text cursor matches their canvas cursor
const CURSOR_COLORS = [
    '#f87171', '#fb923c', '#fbbf24', '#a3e635',
    '#34d399', '#2dd4bf', '#38bdf8', '#818cf8',
    '#c084fc', '#f472b6'
];

/** Uint8Array -> base64, chunked to avoid stack overflow on large files */
const uint8ToBase64 = (bytes: Uint8Array): string => {
    const CHUNK = 8192;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
        const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
        binary += String.fromCharCode.apply(null, slice as unknown as number[]);
    }
    return btoa(binary);
};

// Pasted/dropped files: persist to a temp file and serve via the asset
// protocol (blob URLs are blocked in Tauri's webview)
const uploadFile = async (file: File): Promise<string> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const tempPath: string = await invoke('save_temp_binary', {
        name: file.name,
        contentBase64: uint8ToBase64(bytes),
    });
    return convertFileSrc(tempPath);
};

interface NotesEditorProps {
    nodeId: string;
}

/** Mapea una ruta soltada desde el gestor de archivos al bloque correspondiente. */
const buildBlockForPath = (path: string): any | null => {
    if (/^https?:\/\//.test(path)) {
        return { type: 'paragraph', content: [{ type: 'link', href: path, content: path }] };
    }
    const name = path.split(/[\\/]/).pop() || path;
    const ext = (name.includes('.') ? name.split('.').pop()! : '').toLowerCase();
    // Blob URLs are blocked in Tauri's webview — asset protocol via convertFileSrc
    if (/^(png|jpg|jpeg|gif|webp|svg|ico|bmp)$/.test(ext)) {
        return { type: 'image', props: { url: convertFileSrc(path), name } };
    }
    if (/^(mp4|webm)$/.test(ext)) {
        return { type: 'video', props: { url: convertFileSrc(path), name } };
    }
    if (/^(mp3|wav|flac|ogg|aac|m4a)$/.test(ext)) {
        return { type: 'audio', props: { url: convertFileSrc(path), name } };
    }
    if (/^(obj|stl|fbx|glb|gltf)$/.test(ext)) {
        return { type: 'model3d', props: { filePath: path } };
    }
    if (EXT_TO_PRISM[ext]) {
        return { type: 'codeSnippet', props: { filePath: path, lang: EXT_TO_PRISM[ext] } };
    }
    return { type: 'fileRef', props: { filePath: path } };
};

/**
 * Collaborative block editor bound to a node's Y.XmlFragment.
 *
 * IMPORTANT: mount this with key={`${nodeId}-${docEpoch}-${swarmKey ?? 'local'}`}
 * so it remounts cleanly when the Yjs doc is replaced (file load) or the Weld
 * provider changes. Memoized on nodeId only: derived-summary updates flow
 * through the store without remounting the editor (no feedback loop).
 */
const NotesEditorInner = ({ nodeId }: NotesEditorProps) => {
    const theme = useStore((s) => s.theme);
    const playerName = useStore((s) => s.playerName);

    const fragment = getNotesFragment(nodeId);
    const awareness = getAwareness();
    const color = CURSOR_COLORS[(awareness?.clientID ?? weldState.ydoc.clientID) % CURSOR_COLORS.length];

    const editor = useCreateBlockNote({
        schema: steelSchema,
        uploadFile,
        collaboration: {
            fragment,
            user: { name: playerName || 'Anon', color },
            // Awareness only exists when Weld is running; without it the editor
            // still syncs through the fragment, just without remote cursors.
            provider: awareness ? { awareness } : undefined,
            showCursorLabels: 'activity',
        },
    }, [nodeId]);

    // One-time legacy content migration
    useEffect(() => {
        importLegacySummaryIfNeeded(nodeId, editor);
    }, [editor, nodeId]);

    // Android: el teclado inserta texto por composición IME, que no pasa por el
    // handleTextInput de ProseMirror donde BlockNote detecta los triggers "/" y
    // "@" — el menú nunca se abre. Fallback: tras cada cambio, si el carácter
    // anterior al cursor es un trigger recién escrito, se borra y se reabre el
    // menú por la vía estándar (openSuggestionMenu reinserta el carácter).
    const lastImeTrigger = useRef(0);
    useEffect(() => {
        if (!isMobile()) return;
        const TRIGGERS = ['/', '@'];
        const unsubscribe = editor.onChange(() => {
            try {
                if (Date.now() - lastImeTrigger.current < 300) return;
                const ext: any = editor.getExtension(SuggestionMenuExtension as any);
                if (!ext || ext.shown()) return;
                const view: any = (editor as any).prosemirrorView;
                if (!view) return;
                const { selection } = view.state;
                const $from = selection.$from;
                if (!selection.empty || $from.parent.type.spec.code) return;
                const offset = $from.parentOffset;
                if (offset === 0) return;
                const textBefore = $from.parent.textBetween(Math.max(0, offset - 2), offset, undefined, '￼');
                const lastChar = textBefore.slice(-1);
                if (!TRIGGERS.includes(lastChar)) return;
                // Solo al inicio del bloque o tras un espacio (mismo criterio que escribirlo a mano)
                const prevChar = textBefore.length > 1 ? textBefore.slice(0, -1) : '';
                if (prevChar && !/\s/.test(prevChar)) return;
                lastImeTrigger.current = Date.now();
                view.dispatch(view.state.tr.delete(selection.from - 1, selection.from));
                ext.openSuggestionMenu(lastChar, { deleteTriggerCharacter: true });
            } catch { /* best-effort: si la API interna cambia, no romper la edición */ }
        });
        return unsubscribe;
    }, [editor]);

    // Soltar archivos desde el gestor del SO → bloque del tipo correspondiente.
    // Tauri intercepta el drag&drop nativo, así que escuchamos su evento (no el DOM).
    useEffect(() => {
        if (isMobile()) return;
        let unlisten: (() => void) | null = null;
        let mounted = true;
        (async () => {
            try {
                const { getCurrentWebview } = await import('@tauri-apps/api/webview');
                const fn = await getCurrentWebview().onDragDropEvent((event: any) => {
                    if (!mounted || event.payload.type !== 'drop') return;
                    const paths: string[] = event.payload.paths || [];
                    if (paths.length === 0) return;
                    const blocks = paths.map(buildBlockForPath).filter(Boolean);
                    if (blocks.length === 0) return;
                    try {
                        const ref = editor.getTextCursorPosition().block;
                        editor.insertBlocks(blocks as any[], ref, 'after');
                    } catch {
                        // Sin cursor activo: insertar al final del documento
                        const doc = editor.document;
                        if (doc.length > 0) editor.insertBlocks(blocks as any[], doc[doc.length - 1], 'after');
                    }
                });
                if (mounted) unlisten = fn; else fn();
            } catch { /* entorno sin Tauri */ }
        })();
        return () => {
            mounted = false;
            unlisten?.();
        };
    }, [editor]);

    // Derive the canvas preview + reconcile nodeRef edges (debounced, loop-safe)
    const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => {
        if (debounceTimer.current) clearTimeout(debounceTimer.current);
    }, []);

    const handleChange = () => {
        if (debounceTimer.current) clearTimeout(debounceTimer.current);
        debounceTimer.current = setTimeout(() => {
            const blocks = editor.document;
            updateDerivedSummary(nodeId, blocks);
            reconcileNodeRefEdges(nodeId, blocks);
        }, 800);
    };

    return (
        <BlockNoteView
            editor={editor}
            theme={theme}
            onChange={handleChange}
            className="notes-editor"
            slashMenu={false}
            sideMenu={false}
        >
            {/* Side menu: + por defecto y tirador con drag por pointer events
                (el drag HTML5 no funciona con el drag&drop nativo de Tauri en Windows) */}
            <SteelSideMenuController />
            {/* Slash menu: BlockNote defaults + Steel items (snippets, refs, local media) */}
            <SuggestionMenuController
                triggerCharacter="/"
                getItems={async (query) => filterSuggestionItems(getSteelSlashMenuItems(editor), query)}
            />
            {/* @ mention menu: reference other nodes (mirrored as graph arrows) */}
            <SuggestionMenuController
                triggerCharacter="@"
                getItems={async (query) => filterSuggestionItems(getNodeMentionItems(editor, nodeId), query)}
            />
        </BlockNoteView>
    );
};

export const NotesEditor = React.memo(NotesEditorInner, (prev, next) => prev.nodeId === next.nodeId);
