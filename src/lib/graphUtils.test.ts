import { describe, it, expect } from 'vitest';
import { getConnectedSubgraph } from './graphUtils';
import { Node, Edge } from '../types';

const node = (id: string): Node => ({ id, x: 0, y: 0, name: id, summary: '', type: 'text' });
const edge = (id: string, source: string, target: string, type = 'dependency'): Edge =>
    ({ id, source, target, type } as Edge);

describe('getConnectedSubgraph', () => {
    const nodes = ['a', 'b', 'c', 'd', 'e'].map(node);

    it('traverses edges in both directions', () => {
        // a -> b, c -> b: desde a se alcanzan b y c (BFS bidireccional)
        const edges = [edge('1', 'a', 'b'), edge('2', 'c', 'b')];
        const result = getConnectedSubgraph('a', nodes, edges).map(n => n.id).sort();
        expect(result).toEqual(['a', 'b', 'c']);
    });

    it('returns only the start node when isolated', () => {
        const result = getConnectedSubgraph('e', nodes, [edge('1', 'a', 'b')]);
        expect(result.map(n => n.id)).toEqual(['e']);
    });

    it('ignores folder-link edges', () => {
        const edges = [edge('1', 'a', 'b', 'folder-link'), edge('2', 'b', 'c')];
        const result = getConnectedSubgraph('a', nodes, edges).map(n => n.id);
        expect(result).toEqual(['a']);
    });

    it('handles cycles without infinite loops', () => {
        const edges = [edge('1', 'a', 'b'), edge('2', 'b', 'c'), edge('3', 'c', 'a')];
        const result = getConnectedSubgraph('b', nodes, edges).map(n => n.id).sort();
        expect(result).toEqual(['a', 'b', 'c']);
    });
});
