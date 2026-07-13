import { Node, Edge, Folder } from '../types';

/**
 * Folder membership is spatial: a node belongs to a folder when its x/y
 * falls inside the folder rect (same semantics as the canvas and MCP bridge).
 */
export const isNodeInFolder = (node: Node, folder: Folder): boolean =>
    node.x >= folder.x && node.x <= folder.x + folder.w &&
    node.y >= folder.y && node.y <= folder.y + folder.h;

export interface FolderTreeItem {
    folder: Folder;
    children: FolderTreeItem[];
    nodes: Node[];
}

export interface NotesTree {
    roots: FolderTreeItem[];
    looseNodes: Node[];
}

const byName = (a: { name: string }, b: { name: string }) =>
    (a.name || '').localeCompare(b.name || '');

/** Folder rect fully contained in another (same semantics as canvas folder drag). */
const isFolderInFolder = (child: Folder, parent: Folder): boolean =>
    child.id !== parent.id &&
    child.x >= parent.x && child.x + child.w <= parent.x + parent.w &&
    child.y >= parent.y && child.y + child.h <= parent.y + parent.h;

/**
 * Derives the sidebar hierarchy for the Notes view:
 * - folders nest via folder-link edges AND physical containment (rect fully
 *   inside another folder, smallest container wins) — links take priority
 * - nodes assigned to their smallest containing folder (deterministic on overlap)
 * - root folders = folders without a parent by either mechanism
 * - remaining nodes go to the loose section
 */
export const buildNotesTree = (nodes: Node[], edges: Edge[], folders: Folder[]): NotesTree => {
    const folderById = new Map(folders.map(f => [f.id, f]));

    // Assign each node to the smallest folder that spatially contains it
    const folderNodes = new Map<string, Node[]>();
    const looseNodes: Node[] = [];
    for (const n of nodes) {
        let best: Folder | null = null;
        for (const f of folders) {
            if (isNodeInFolder(n, f) && (!best || f.w * f.h < best.w * best.h)) best = f;
        }
        if (best) {
            const list = folderNodes.get(best.id) || [];
            list.push(n);
            folderNodes.set(best.id, list);
        } else {
            looseNodes.push(n);
        }
    }

    // Folder nesting: explicit folder-link edges take priority
    const childIds = new Set<string>();
    const childrenOf = new Map<string, string[]>();
    for (const e of edges) {
        if (e.type === 'folder-link' && folderById.has(e.source) && folderById.has(e.target)) {
            const list = childrenOf.get(e.source) || [];
            list.push(e.target);
            childrenOf.set(e.source, list);
            childIds.add(e.target);
        }
    }

    // Then physical containment: a folder fully inside another nests under its
    // smallest container (mirrors how the canvas drags folders together)
    for (const child of folders) {
        if (childIds.has(child.id)) continue; // already parented by a link
        let best: Folder | null = null;
        for (const parent of folders) {
            if (isFolderInFolder(child, parent) && (!best || parent.w * parent.h < best.w * best.h)) {
                best = parent;
            }
        }
        if (best) {
            const list = childrenOf.get(best.id) || [];
            list.push(child.id);
            childrenOf.set(best.id, list);
            childIds.add(child.id);
        }
    }

    const visited = new Set<string>();
    const build = (f: Folder): FolderTreeItem => {
        visited.add(f.id);
        const children = (childrenOf.get(f.id) || [])
            .filter(id => !visited.has(id))
            .map(id => build(folderById.get(id)!));
        children.sort((a, b) => byName(a.folder, b.folder));
        return { folder: f, children, nodes: (folderNodes.get(f.id) || []).sort(byName) };
    };

    const roots = folders.filter(f => !childIds.has(f.id)).sort(byName).map(build);
    // Folders trapped in link cycles have no root — surface them as roots anyway
    folders.filter(f => !visited.has(f.id)).sort(byName).forEach(f => roots.push(build(f)));

    return { roots, looseNodes: looseNodes.sort(byName) };
};
