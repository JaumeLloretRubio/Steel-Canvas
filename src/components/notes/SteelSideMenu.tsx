import { useRef } from 'react';
import {
    SideMenu,
    SideMenuController,
    AddBlockButton,
    DragHandleButton,
    useBlockNoteEditor,
    useExtension,
    useExtensionState,
} from '@blocknote/react';
import { SideMenuExtension } from '@blocknote/core/extensions';

const DRAG_THRESHOLD = 5;

interface DragSession {
    startX: number;
    startY: number;
    blockId: string;
    dragging: boolean;
    targetId: string | null;
    side: 'before' | 'after';
    indicator: HTMLDivElement | null;
    moveHandler: (e: PointerEvent) => void;
    upHandler: (e: PointerEvent) => void;
}

/**
 * Tirador de bloque con drag manual por pointer events.
 *
 * El DragHandleButton de BlockNote usa drag&drop HTML5, que en Windows queda
 * bloqueado por el handler nativo de Tauri (dragDropEnabled intercepta OLE,
 * necesario para soltar ficheros con ruta absoluta en el canvas). Aquí se
 * reimplementa el movimiento con pointermove/pointerup, que además funciona
 * en táctil (Android). El click sin arrastre sigue abriendo el menú del
 * DragHandleButton original.
 */
const PointerDragHandle = () => {
    const editor = useBlockNoteEditor();
    const sideMenu = useExtension(SideMenuExtension);
    const block = useExtensionState(SideMenuExtension, { selector: (s: any) => s?.block }) as any;
    const session = useRef<DragSession | null>(null);
    const suppressClick = useRef(false);

    const cleanup = () => {
        const s = session.current;
        if (!s) return;
        window.removeEventListener('pointermove', s.moveHandler);
        window.removeEventListener('pointerup', s.upHandler);
        window.removeEventListener('pointercancel', s.upHandler);
        s.indicator?.remove();
        document.body.style.cursor = '';
        session.current = null;
    };

    if (!block) return null;

    const handlePointerDown = (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const blockId: string | undefined = block?.id;
        if (!blockId || session.current) return;

        const moveHandler = (ev: PointerEvent) => {
            const s = session.current;
            if (!s) return;
            if (!s.dragging) {
                if (Math.hypot(ev.clientX - s.startX, ev.clientY - s.startY) < DRAG_THRESHOLD) return;
                s.dragging = true;
                sideMenu?.freezeMenu();
                const ind = document.createElement('div');
                ind.className = 'steel-block-drop-indicator';
                document.body.appendChild(ind);
                s.indicator = ind;
                document.body.style.cursor = 'grabbing';
            }

            const root = editor.domElement as HTMLElement | undefined;
            if (!root) return;
            const draggedEl = root.querySelector(`.bn-block-outer[data-id="${s.blockId}"]`);
            // Candidato: el bloque (más interno) cuya franja vertical contiene el cursor,
            // excluyendo el bloque arrastrado y sus descendientes
            let target: { id: string; rect: DOMRect } | null = null;
            root.querySelectorAll('.bn-block-outer[data-id]').forEach((el) => {
                if (el === draggedEl || (draggedEl && draggedEl.contains(el))) return;
                const rect = el.getBoundingClientRect();
                if (ev.clientY >= rect.top && ev.clientY <= rect.bottom) {
                    target = { id: el.getAttribute('data-id')!, rect };
                }
            });

            if (!target) {
                s.targetId = null;
                if (s.indicator) s.indicator.style.display = 'none';
                return;
            }
            const { id, rect } = target as { id: string; rect: DOMRect };
            s.targetId = id;
            s.side = ev.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
            if (s.indicator) {
                s.indicator.style.display = 'block';
                s.indicator.style.left = `${rect.left}px`;
                s.indicator.style.width = `${rect.width}px`;
                s.indicator.style.top = `${(s.side === 'before' ? rect.top : rect.bottom) - 1.5}px`;
            }
        };

        const upHandler = () => {
            const s = session.current;
            cleanup();
            if (!s) return;
            if (!s.dragging) return;
            suppressClick.current = true;
            if (s.targetId && s.targetId !== s.blockId) {
                const dragged = editor.getBlock(s.blockId);
                const targetBlock = editor.getBlock(s.targetId);
                if (dragged && targetBlock) {
                    editor.removeBlocks([s.blockId]);
                    editor.insertBlocks([dragged], s.targetId, s.side);
                }
            }
            sideMenu?.unfreezeMenu();
        };

        session.current = {
            startX: e.clientX,
            startY: e.clientY,
            blockId,
            dragging: false,
            targetId: null,
            side: 'after',
            indicator: null,
            moveHandler,
            upHandler,
        };
        window.addEventListener('pointermove', moveHandler);
        window.addEventListener('pointerup', upHandler);
        window.addEventListener('pointercancel', upHandler);
    };

    return (
        <div
            style={{ display: 'contents' }}
            onPointerDown={handlePointerDown}
            // Cancelar el drag HTML5 nativo del botón (en Windows nunca llegaría a soltar)
            onDragStartCapture={(e) => {
                e.preventDefault();
                e.stopPropagation();
            }}
            // Tras un arrastre, el pointerup también dispara click: no abrir el menú
            onClickCapture={(e) => {
                if (suppressClick.current) {
                    suppressClick.current = false;
                    e.preventDefault();
                    e.stopPropagation();
                }
            }}
        >
            <DragHandleButton />
        </div>
    );
};

/** Side menu de BlockNote con el tirador de arrastre por pointer events. */
export const SteelSideMenuController = () => (
    <SideMenuController
        sideMenu={() => (
            <SideMenu>
                <AddBlockButton />
                <PointerDragHandle />
            </SideMenu>
        )}
    />
);
