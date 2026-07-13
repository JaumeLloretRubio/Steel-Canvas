import { useStore } from '../../../store/useStore';
import { Paperclip, ArrowUpRight } from 'lucide-react';

/**
 * Reference chip to a local file. If a node is linked to that file, clicking
 * navigates to it (in whichever view is active); otherwise opens it with the OS.
 */
export const FileRefBlock = ({ filePath }: { filePath: string }) => {
    const theme = useStore((s) => s.theme);
    const fileName = filePath.split(/[\\/]/).pop() || filePath;

    const handleOpen = async () => {
        const state = useStore.getState();
        const target = state.nodes.find(n => n.filePath === filePath);
        if (target) {
            if (state.canvasViewMode === 'notes') state.setNotesPageId(target.id);
            else state.setActiveNoteId(target.id);
            return;
        }
        const { openPath } = await import('@tauri-apps/plugin-opener');
        await openPath(filePath).catch(() => state.showError(`Cannot open: ${filePath}`));
    };

    return (
        <button
            contentEditable={false}
            onClick={handleOpen}
            title={filePath}
            className={`inline-flex items-center gap-1.5 my-0.5 px-2.5 py-1 rounded-md border text-sm max-w-full transition-colors
                ${theme === 'dark'
                    ? 'bg-[#161616] border-neutral-800 text-neutral-300 hover:border-neutral-600 hover:text-white'
                    : 'bg-white border-neutral-200 text-neutral-700 hover:border-neutral-400 hover:text-black'}`}
        >
            <Paperclip className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{fileName}</span>
            <ArrowUpRight className="w-3 h-3 shrink-0 opacity-50" />
        </button>
    );
};
