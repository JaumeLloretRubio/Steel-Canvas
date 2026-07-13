import { useStore } from '../../store/useStore';
import { isMobile } from '../../lib/platform';
import { closeCanvasToMenu } from '../../lib/canvasLibrary';
import { saveStateToFile } from '../../lib/persistence';
import { weldUndo, weldRedo } from '../../lib/weldNetwork';
import { dispatchCommand } from '../../lib/commandDispatcher';
import { Home, Undo2, Redo2, Save, CircleDashed, Terminal, Wifi } from 'lucide-react';

/** Barra inferior fija, solo móvil: Home, Undo/Redo, Save, Tag Wheel, CLI. */
export const MobileToolbar = () => {
    const showSuccess = useStore((s) => s.showSuccess);
    const showError = useStore((s) => s.showError);

    if (!isMobile()) return null;

    const handleSave = async () => {
        try {
            await saveStateToFile();
            showSuccess('Workspace saved');
        } catch (e) {
            showError(`Save failed: ${e}`);
        }
    };

    const handleTagWheel = () => {
        useStore.getState().setTagWheel({
            x: window.innerWidth / 2,
            y: window.innerHeight / 2,
            sourceNodeIdForNew: 'KEYBOARD_SPAWN'
        });
    };

    const btn = 'flex-1 h-12 flex items-center justify-center border-l border-neutral-800 first:border-l-0 text-neutral-400 active:bg-neutral-800 active:text-white transition-colors';

    return (
        <div
            className="fixed bottom-0 left-0 right-0 z-[80] flex bg-[#0f0f0f] border-t border-neutral-800"
            // Android edge-to-edge: la nav bar del sistema solapa bottom-0 sin este padding
            style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        >
            <button className={btn} title="Library" aria-label="Library" onClick={() => closeCanvasToMenu()}>
                <Home className="w-5 h-5" />
            </button>
            <button className={btn} title="Undo" aria-label="Undo" onClick={() => weldUndo()}>
                <Undo2 className="w-5 h-5" />
            </button>
            <button className={btn} title="Redo" aria-label="Redo" onClick={() => weldRedo()}>
                <Redo2 className="w-5 h-5" />
            </button>
            <button className={btn} title="Save" aria-label="Save workspace" onClick={handleSave}>
                <Save className="w-5 h-5" />
            </button>
            <button className={btn} title="Tag wheel" aria-label="Open tag wheel" onClick={handleTagWheel}>
                <CircleDashed className="w-5 h-5" />
            </button>
            {/* Redes móviles suelen necesitar TURN — diagnóstico de conectividad Weld */}
            <button className={btn} title="Weld connectivity test" aria-label="Weld connectivity test" onClick={() => dispatchCommand('/weld test')}>
                <Wifi className="w-5 h-5" />
            </button>
            <button className={btn} title="Command line" aria-label="Focus command line" onClick={() => window.dispatchEvent(new Event('steel:focus-cli'))}>
                <Terminal className="w-5 h-5" />
            </button>
        </div>
    );
};
