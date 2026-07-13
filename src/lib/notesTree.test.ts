import { describe, it, expect } from 'vitest';
import { buildNotesTree, isNodeInFolder } from './notesTree';
import { Node, Edge, Folder } from '../types';

const folder = (id: string, x: number, y: number, w: number, h: number): Folder =>
    ({ id, name: id, x, y, w, h } as Folder);
const node = (id: string, x: number, y: number): Node =>
    ({ id, name: id, x, y, summary: '', type: 'text' });
const folderLink = (source: string, target: string): Edge =>
    ({ id: `${source}-${target}`, source, target, type: 'folder-link' } as Edge);

describe('isNodeInFolder', () => {
    const f = folder('A', 0, 0, 400, 300);

    it('includes nodes inside and on the boundary', () => {
        expect(isNodeInFolder(node('n', 100, 100), f)).toBe(true);
        expect(isNodeInFolder(node('n', 0, 0), f)).toBe(true);
        expect(isNodeInFolder(node('n', 400, 300), f)).toBe(true);
    });

    it('excludes nodes outside the rect', () => {
        expect(isNodeInFolder(node('n', 401, 100), f)).toBe(false);
        expect(isNodeInFolder(node('n', -1, 100), f)).toBe(false);
    });
});

describe('buildNotesTree', () => {
    // A contiene físicamente a B; C está enlazada a A por folder-link sin solapar
    const folders = [
        folder('A', 0, 0, 400, 300),
        folder('B', 50, 50, 150, 100),
        folder('C', 1000, 0, 300, 200),
    ];
    const nodes = [
        node('inA', 300, 200),
        node('inB', 100, 100), // dentro de B y de A: gana la carpeta más pequeña
        node('inC', 1100, 100),
        node('loose', 2000, 2000),
    ];
    const edges = [folderLink('A', 'C')];

    it('assigns each node to its smallest containing folder', () => {
        const tree = buildNotesTree(nodes, edges, folders);
        const a = tree.roots.find(r => r.folder.id === 'A')!;
        expect(a.nodes.map(n => n.id)).toEqual(['inA']);
        const b = a.children.find(c => c.folder.id === 'B')!;
        expect(b.nodes.map(n => n.id)).toEqual(['inB']);
    });

    it('nests folders by physical containment and by folder-link edges', () => {
        const tree = buildNotesTree(nodes, edges, folders);
        expect(tree.roots.map(r => r.folder.id)).toEqual(['A']);
        const a = tree.roots[0];
        expect(a.children.map(c => c.folder.id).sort()).toEqual(['B', 'C']);
    });

    it('collects unassigned nodes as looseNodes', () => {
        const tree = buildNotesTree(nodes, edges, folders);
        expect(tree.looseNodes.map(n => n.id)).toEqual(['loose']);
    });

    it('surfaces folders trapped in link cycles as roots', () => {
        const cyc = [folder('X', 0, 0, 100, 100), folder('Y', 500, 0, 100, 100)];
        const cycEdges = [folderLink('X', 'Y'), folderLink('Y', 'X')];
        const tree = buildNotesTree([], cycEdges, cyc);
        // Ambas son hijas de la otra → ninguna raíz natural, pero deben aparecer
        const ids = tree.roots.map(r => r.folder.id);
        expect(ids.length).toBeGreaterThan(0);
        const seen = new Set<string>();
        const walk = (item: { folder: Folder; children: any[] }) => {
            seen.add(item.folder.id);
            item.children.forEach(walk);
        };
        tree.roots.forEach(walk);
        expect([...seen].sort()).toEqual(['X', 'Y']);
    });

    it('sorts folders and nodes alphabetically', () => {
        const fs = [folder('zeta', 0, 0, 100, 100), folder('alfa', 500, 0, 100, 100)];
        const ns = [node('b', 600, 2000), node('a', 700, 2000)];
        const tree = buildNotesTree(ns, [], fs);
        expect(tree.roots.map(r => r.folder.id)).toEqual(['alfa', 'zeta']);
        expect(tree.looseNodes.map(n => n.id)).toEqual(['a', 'b']);
    });
});
