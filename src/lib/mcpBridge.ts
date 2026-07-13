// MCP bridge (frontend side).
//
// The Rust backend owns the MCP HTTP socket and protocol. Every `tools/call`
// is forwarded here via the `mcp-tool-call` Tauri event. We execute the tool
// against the Zustand/Yjs store (reusing the same mutation actions the UI
// uses, so ownerId enrichment, observer-driven re-renders, undo and autosave
// all stay intact) and return the result via the `mcp_tool_result` command.

import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { useStore } from '../store/useStore';
import { Node } from '../types';
import {
    getNodeBlocks, blocksAreEmpty, blocksToExportMarkdown,
    markdownToBlocks, setNodeBlocks,
} from './notesExport';

interface ToolCallPayload {
    id: string;
    tool: string;
    args: Record<string, any>;
}

let initialized = false;

/** Register the MCP tool-call listener. Safe to call once at app startup. */
export async function initMcpBridge(): Promise<void> {
    if (initialized) return;
    initialized = true;

    await listen<ToolCallPayload>('mcp-tool-call', async (event) => {
        const { id, tool, args } = event.payload;
        try {
            const data = await runTool(tool, args || {});
            await invoke('mcp_tool_result', { id, result: { ok: true, data: data ?? null } });
        } catch (err: any) {
            await invoke('mcp_tool_result', {
                id,
                result: { ok: false, error: err?.message || String(err) },
            });
        }
    });
}

/** A scattered position near the current viewport center (world coordinates). */
const defaultPos = (): { x: number; y: number } => {
    const t = useStore.getState().transform;
    const cx = (window.innerWidth / 2 - t.x) / t.scale;
    const cy = (window.innerHeight / 2 - t.y) / t.scale;
    const jitter = () => (Math.random() - 0.5) * 320;
    return { x: Math.round(cx + jitter()), y: Math.round(cy + jitter()) };
};

/**
 * Resolve where to place a node. Folder membership in Steel is SPATIAL
 * (a node belongs to a folder when its x/y fall inside the folder rect), so a
 * `folderId` arg must translate into a position inside that folder's bounds —
 * setting the field alone does nothing visually.
 */
const resolvePos = (args: Record<string, any>): { x: number; y: number } => {
    if (args.x != null && args.y != null) return { x: Number(args.x), y: Number(args.y) };
    if (args.folderId) {
        const f = useStore.getState().folders.find((fo) => fo.id === args.folderId);
        if (f) {
            const pad = 40;
            const x = f.x + pad + Math.random() * Math.max(1, f.w - pad * 2);
            const y = f.y + pad + Math.random() * Math.max(1, f.h - pad * 2);
            return { x: Math.round(x), y: Math.round(y) };
        }
    }
    return defaultPos();
};

/** Extension (without dot, lowercased) used as the node `type` for file nodes. */
const extOf = (path: string): string => {
    const base = path.split(/[/\\]/).pop() || '';
    const dot = base.lastIndexOf('.');
    return dot > 0 ? base.slice(dot + 1).toLowerCase() : 'default';
};

const baseName = (path: string): string => path.split(/[/\\]/).pop() || path;

const nodeSummary = (n: Node) => ({
    id: n.id,
    name: n.name,
    type: n.type,
    x: n.x,
    y: n.y,
    filePath: n.filePath ?? null,
    folderId: n.folderId ?? null,
    tags: n.tags ?? [],
    color: n.color ?? null,
    summary: n.summary ?? '',
});

async function runTool(tool: string, args: Record<string, any>): Promise<any> {
    const store = useStore.getState();

    switch (tool) {
        case 'list_nodes':
            return useStore.getState().nodes.map(nodeSummary);

        case 'get_node': {
            const n = useStore.getState().nodes.find((x) => x.id === args.id);
            if (!n) throw new Error(`Node not found: ${args.id}`);
            return { ...n };
        }

        case 'list_folders':
            return useStore.getState().folders.map((f) => ({
                id: f.id, name: f.name, x: f.x, y: f.y, w: f.w, h: f.h, color: f.color ?? null,
            }));

        case 'create_text_node': {
            if (!args.name) throw new Error('name is required');
            const pos = resolvePos(args);
            const id = crypto.randomUUID();
            store.addNode({
                id,
                name: String(args.name),
                summary: args.content != null ? String(args.content) : '',
                type: 'md',
                x: args.x ?? pos.x,
                y: args.y ?? pos.y,
                folderId: args.folderId,
                color: args.color,
                tags: Array.isArray(args.tags) ? args.tags : undefined,
            });
            return { id };
        }

        case 'create_node': {
            if (!args.name) throw new Error('name is required');
            const pos = resolvePos(args);
            const id = crypto.randomUUID();
            store.addNode({
                id,
                name: String(args.name),
                summary: args.summary != null ? String(args.summary) : '',
                type: args.type ? String(args.type) : 'default',
                x: args.x ?? pos.x,
                y: args.y ?? pos.y,
                folderId: args.folderId,
                color: args.color,
            });
            return { id };
        }

        case 'create_svg_node': {
            if (!args.name) throw new Error('name is required');
            if (!args.svg) throw new Error('svg is required');
            const pos = resolvePos(args);
            const id = crypto.randomUUID();
            store.addNode({
                id,
                name: String(args.name),
                summary: String(args.svg),
                type: 'svg',
                x: args.x ?? pos.x,
                y: args.y ?? pos.y,
                folderId: args.folderId,
            });
            return { id };
        }

        case 'update_node': {
            if (!args.id) throw new Error('id is required');
            const exists = useStore.getState().nodes.some((n) => n.id === args.id);
            if (!exists) throw new Error(`Node not found: ${args.id}`);
            const patch: Partial<Node> = {};
            if (args.name != null) patch.name = String(args.name);
            if (args.summary != null) patch.summary = String(args.summary);
            if (args.color != null) patch.color = String(args.color);
            if (args.type != null) patch.type = String(args.type);
            if (args.x != null) patch.x = Number(args.x);
            if (args.y != null) patch.y = Number(args.y);
            if (args.folderId != null) patch.folderId = String(args.folderId);
            // Folder membership is spatial: moving a node into a folder requires
            // repositioning it inside the folder rect, not just setting folderId.
            if (args.folderId != null && args.x == null && args.y == null) {
                const fp = resolvePos({ folderId: args.folderId });
                patch.x = fp.x;
                patch.y = fp.y;
            }
            if (Array.isArray(args.tags)) patch.tags = args.tags;
            store.updateNode(args.id, patch);
            return { id: args.id };
        }

        case 'delete_node': {
            if (!args.id) throw new Error('id is required');
            store.deleteNode(args.id);
            return { id: args.id };
        }

        case 'create_folder': {
            if (!args.name) throw new Error('name is required');
            const pos = resolvePos(args);
            const id = crypto.randomUUID();
            store.addFolder({
                id,
                name: String(args.name),
                x: args.x ?? pos.x,
                y: args.y ?? pos.y,
                w: args.w ?? 480,
                h: args.h ?? 360,
                color: args.color,
            });
            return { id };
        }

        case 'create_edge': {
            if (!args.source || !args.target) throw new Error('source and target are required');
            const nodes = useStore.getState().nodes;
            if (!nodes.some((n) => n.id === args.source)) throw new Error(`Source node not found: ${args.source}`);
            if (!nodes.some((n) => n.id === args.target)) throw new Error(`Target node not found: ${args.target}`);
            const id = crypto.randomUUID();
            store.addEdge({ id, source: String(args.source), target: String(args.target) });
            return { id };
        }

        case 'delete_edge': {
            if (!args.id) throw new Error('id is required');
            store.deleteEdge(args.id);
            return { id: args.id };
        }

        case 'link_file': {
            if (!args.path) throw new Error('path is required');
            const path = String(args.path);
            const pos = resolvePos(args);
            const id = crypto.randomUUID();
            store.addNode({
                id,
                name: args.name ? String(args.name) : baseName(path),
                summary: '',
                type: extOf(path),
                filePath: path,
                x: args.x ?? pos.x,
                y: args.y ?? pos.y,
                folderId: args.folderId,
            });
            return { id, filePath: path };
        }

        case 'create_file': {
            if (!args.path) throw new Error('path is required');
            if (args.content == null) throw new Error('content is required');
            const path = String(args.path);
            await invoke('save_file', { path, content: String(args.content) });
            const pos = resolvePos(args);
            const id = crypto.randomUUID();
            store.addNode({
                id,
                name: args.name ? String(args.name) : baseName(path),
                summary: '',
                type: extOf(path),
                filePath: path,
                x: args.x ?? pos.x,
                y: args.y ?? pos.y,
                folderId: args.folderId,
            });
            return { id, filePath: path };
        }

        case 'read_file': {
            if (!args.path) throw new Error('path is required');
            const content: string = await invoke('load_file', { path: String(args.path) });
            return { path: String(args.path), content };
        }

        case 'read_file_base64': {
            if (!args.path) throw new Error('path is required');
            const base64: string = await invoke('load_file_binary', { path: String(args.path) });
            return { path: String(args.path), base64 };
        }

        // ---- Contenido de notas (documento de bloques, no el summary) ----

        case 'get_note_content': {
            if (!args.id) throw new Error('id is required');
            const n = useStore.getState().nodes.find((x) => x.id === args.id);
            if (!n) throw new Error(`Node not found: ${args.id}`);
            const blocks = await getNodeBlocks(String(args.id));
            if (!blocks || blocksAreEmpty(blocks)) {
                // Nodo nunca editado con bloques: el summary es todo su contenido
                return { id: args.id, markdown: n.summary || '', source: 'summary' };
            }
            return { id: args.id, markdown: await blocksToExportMarkdown(blocks), source: 'blocks' };
        }

        case 'set_note_content': {
            if (!args.id) throw new Error('id is required');
            if (args.markdown == null) throw new Error('markdown is required');
            const n = useStore.getState().nodes.find((x) => x.id === args.id);
            if (!n) throw new Error(`Node not found: ${args.id}`);
            if (n.filePath) throw new Error('Node is linked to a file — edit the file instead (save_file/create_file)');
            const blocks = await markdownToBlocks(String(args.markdown));
            await setNodeBlocks(String(args.id), blocks);
            return { id: args.id, blocks: blocks.length };
        }

        case 'append_to_note': {
            if (!args.id) throw new Error('id is required');
            if (args.markdown == null) throw new Error('markdown is required');
            const n = useStore.getState().nodes.find((x) => x.id === args.id);
            if (!n) throw new Error(`Node not found: ${args.id}`);
            if (n.filePath) throw new Error('Node is linked to a file — edit the file instead (save_file/create_file)');
            const existing = await getNodeBlocks(String(args.id));
            const appended = await markdownToBlocks(String(args.markdown));
            const combined = [...(existing && !blocksAreEmpty(existing) ? existing : []), ...appended];
            await setNodeBlocks(String(args.id), combined);
            return { id: args.id, blocks: combined.length };
        }

        default:
            throw new Error(`Unknown tool: ${tool}`);
    }
}
