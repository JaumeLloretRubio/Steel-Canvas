import * as Y from 'yjs';

/**
 * Compactación del documento Yjs al serializar a .steel.
 *
 * Un Y.Doc acumula el historial CRDT (tombstones) de cada edición para
 * siempre: con uso intensivo de la vista Notes el binario crece sin límite
 * aunque se borre contenido. Al guardar se reconstruye el contenido actual
 * en un doc nuevo sin historial y se serializa ese.
 *
 * El doc en memoria NO se toca. IMPORTANTE: no compactar mientras el fichero
 * tiene una sesión Weld asociada — un peer con el doc original re-sincronizaría
 * contra el doc reconstruido (item ids distintos) y duplicaría el contenido de
 * los fragments. persistence.ts solo compacta cuando no hay swarmKey.
 */

/** Raíces conocidas del doc de Steel (ver weldNetwork / notesDoc / SketchEditor). */
const rootKind = (key: string): 'map' | 'fragment' | 'array' | null => {
    if (key === 'nodes' || key === 'edges' || key === 'folders') return 'map';
    if (key.startsWith('notion-')) return 'fragment'; // documentos de notas (clave legacy)
    if (key.startsWith('sketch-')) return 'array';    // trazos de sketch
    return null;
};

/** Copia el contenido actual de `doc` en un Y.Doc nuevo sin historial. */
export const compactDoc = (doc: Y.Doc): Y.Doc => {
    const fresh = new Y.Doc();
    fresh.transact(() => {
        for (const key of doc.share.keys()) {
            switch (rootKind(key)) {
                case 'map': {
                    const src = doc.getMap(key);
                    const dst = fresh.getMap(key);
                    src.forEach((value, k) => dst.set(k, value));
                    break;
                }
                case 'fragment': {
                    const src = doc.getXmlFragment(key);
                    if (src.length === 0) break; // fragments vacíos no aportan nada
                    const dst = fresh.getXmlFragment(key);
                    dst.insert(0, src.toArray().map(child => child.clone()) as any);
                    break;
                }
                case 'array': {
                    const src = doc.getArray(key);
                    if (src.length === 0) break;
                    fresh.getArray(key).insert(0, src.toArray());
                    break;
                }
                default:
                    // Raíz desconocida: no se puede copiar sin saber su tipo.
                    // Mejor avisar que perderla en silencio.
                    console.warn(`[compactDoc] Unknown root type for key "${key}" — skipped`);
            }
        }
    });
    return fresh;
};

/** Snapshot binario compactado, listo para el campo yjs_binary del .steel. */
export const compactedSnapshot = (doc: Y.Doc): Uint8Array =>
    Y.encodeStateAsUpdate(compactDoc(doc));
