import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { compactDoc, compactedSnapshot } from './compactDoc';

/** Doc representativo de Steel: maps de grafo + fragment de nota + array de sketch. */
const buildDoc = () => {
    const doc = new Y.Doc();
    const nodes = doc.getMap('nodes');
    nodes.set('a', { id: 'a', name: 'A', x: 0, y: 0, summary: '', type: 'text' });
    nodes.set('b', { id: 'b', name: 'B', x: 10, y: 10, summary: 's', type: 'md' });
    doc.getMap('edges').set('e1', { id: 'e1', source: 'a', target: 'b', type: 'dependency' });
    doc.getMap('folders').set('f1', { id: 'f1', name: 'F', x: 0, y: 0, w: 100, h: 100 });

    const frag = doc.getXmlFragment('notion-a');
    const para = new Y.XmlElement('paragraph');
    para.insert(0, [new Y.XmlText('hola mundo')]);
    frag.insert(0, [para]);

    doc.getArray('sketch-b').insert(0, [{ id: 's1', type: 'path', points: [[0, 0], [5, 5]] }]);
    return doc;
};

describe('compactDoc', () => {
    it('preserves graph maps, note fragments and sketch arrays', () => {
        const doc = buildDoc();
        const fresh = compactDoc(doc);

        expect(fresh.getMap('nodes').toJSON()).toEqual(doc.getMap('nodes').toJSON());
        expect(fresh.getMap('edges').toJSON()).toEqual(doc.getMap('edges').toJSON());
        expect(fresh.getMap('folders').toJSON()).toEqual(doc.getMap('folders').toJSON());
        expect(fresh.getXmlFragment('notion-a').toString()).toBe(doc.getXmlFragment('notion-a').toString());
        expect(fresh.getArray('sketch-b').toJSON()).toEqual(doc.getArray('sketch-b').toJSON());
    });

    it('drops CRDT history: the compacted snapshot is much smaller after churn', () => {
        const doc = buildDoc();
        const nodes = doc.getMap('nodes');
        const frag = doc.getXmlFragment('notion-a');
        // Simular uso real: cientos de ediciones que el historial CRDT retiene
        for (let i = 0; i < 300; i++) {
            nodes.set('churn', { id: 'churn', name: `v${i}`, x: i, y: i, summary: 'x'.repeat(50), type: 'text' });
            const p = new Y.XmlElement('paragraph');
            p.insert(0, [new Y.XmlText(`edicion ${i}`)]);
            frag.insert(frag.length, [p]);
            frag.delete(frag.length - 1, 1);
        }
        nodes.delete('churn');

        const raw = Y.encodeStateAsUpdate(doc).byteLength;
        const compacted = compactedSnapshot(doc).byteLength;
        expect(compacted).toBeLessThan(raw / 2);

        // Y el contenido sobrevive intacto
        const reloaded = new Y.Doc();
        Y.applyUpdate(reloaded, compactedSnapshot(doc));
        expect(reloaded.getMap('nodes').toJSON()).toEqual(doc.getMap('nodes').toJSON());
        expect(reloaded.getXmlFragment('notion-a').toString()).toBe(frag.toString());
    });

    it('round-trips through encode/apply like a .steel save/load', () => {
        const doc = buildDoc();
        const reloaded = new Y.Doc();
        Y.applyUpdate(reloaded, compactedSnapshot(doc));
        expect(reloaded.getMap('nodes').toJSON()).toEqual(doc.getMap('nodes').toJSON());
        expect(reloaded.getXmlFragment('notion-a').toString()).toBe(doc.getXmlFragment('notion-a').toString());
        expect(reloaded.getArray('sketch-b').toJSON()).toEqual(doc.getArray('sketch-b').toJSON());
    });

    it('skips empty fragments and arrays without creating roots', () => {
        const doc = new Y.Doc();
        doc.getXmlFragment('notion-empty');
        doc.getArray('sketch-empty');
        doc.getMap('nodes').set('a', { id: 'a' });
        const fresh = compactDoc(doc);
        expect(fresh.share.has('notion-empty')).toBe(false);
        expect(fresh.share.has('sketch-empty')).toBe(false);
        expect(fresh.getMap('nodes').size).toBe(1);
    });

    it('warns and skips unknown root types instead of corrupting them', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => { });
        const doc = new Y.Doc();
        doc.getText('mystery').insert(0, 'dato');
        doc.getMap('nodes').set('a', { id: 'a' });
        const fresh = compactDoc(doc);
        expect(fresh.share.has('mystery')).toBe(false);
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('mystery'));
        warn.mockRestore();
    });
});
