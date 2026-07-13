import { useEffect, useState } from 'react';
import { useStore } from '../../store/useStore';
import { NotesSidebar } from './NotesSidebar';
import { NotesPage } from './NotesPage';
import { isMobile } from '../../lib/platform';
import { PanelLeftOpen } from 'lucide-react';

/**
 * Notes-style view: collapsible sidebar tree + block-based document page.
 * Alternative display mode for the same graph state (toggled via /view).
 */
export const NotesView = () => {
    const theme = useStore((s) => s.theme);
    const nodes = useStore((s) => s.nodes);
    const notesPageId = useStore((s) => s.notesPageId);
    const setNotesPageId = useStore((s) => s.setNotesPageId);
    // On mobile the sidebar is a drawer overlay, closed by default
    const [sidebarVisible, setSidebarVisible] = useState(!isMobile());

    // Auto-select a page when none is open (or the open one was deleted remotely)
    useEffect(() => {
        if ((!notesPageId || !nodes.some(n => n.id === notesPageId)) && nodes.length > 0) {
            const first = [...nodes].sort((a, b) => (a.name || '').localeCompare(b.name || ''))[0];
            setNotesPageId(first.id);
        }
    }, [notesPageId, nodes, setNotesPageId]);

    // Canvas.tsx is unmounted in this mode, so global shortcuts live here
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            const isTyping = ['INPUT', 'TEXTAREA'].includes(target.tagName) || target.isContentEditable;
            // Ctrl+S → save
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                e.preventDefault();
                import('../../lib/persistence').then(m => m.saveStateToFile());
                return;
            }
            // Ctrl+Z / Ctrl+Shift+Z → graph undo/redo, but never inside the block editor
            // (BlockNote has its own undo scoped to the page document)
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
                if (isTyping) return;
                e.preventDefault();
                if (e.shiftKey) {
                    import('../../lib/weldNetwork').then(m => m.weldRedo());
                } else {
                    import('../../lib/weldNetwork').then(m => m.weldUndo());
                }
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    return (
        <div className={`absolute inset-0 flex ${theme === 'dark' ? 'bg-[#0f0f0f]' : 'bg-white'}`}>
            {sidebarVisible && (
                isMobile() ? (
                    <>
                        <div className="fixed inset-0 z-[60] bg-black/40" onClick={() => setSidebarVisible(false)} />
                        <div className="fixed inset-y-0 left-0 z-[70]">
                            <NotesSidebar onHide={() => setSidebarVisible(false)} />
                        </div>
                    </>
                ) : (
                    <NotesSidebar onHide={() => setSidebarVisible(false)} />
                )
            )}
            {/* Sidebar toggle — only when hidden; the sidebar header has its own close button */}
            {!sidebarVisible && (
                <button
                    onClick={() => setSidebarVisible(true)}
                    title="Show sidebar"
                    aria-label="Show sidebar"
                    className={`fixed top-3 z-[90] border p-2 backdrop-blur-sm transition-colors
                        ${theme === 'dark'
                            ? 'border-neutral-800 bg-[#0f0f0f]/80 text-neutral-500 hover:text-white hover:border-neutral-600'
                            : 'border-neutral-200 bg-white/80 text-neutral-400 hover:text-black hover:border-neutral-400'}`}
                    style={{
                        left: '5.25rem',
                        ...(isMobile() ? { top: 'max(env(safe-area-inset-top), 28px)' } : {})
                    }}
                >
                    <PanelLeftOpen className="w-4 h-4" />
                </button>
            )}
            {notesPageId ? (
                <NotesPage nodeId={notesPageId} />
            ) : (
                <div className={`flex-1 flex items-center justify-center text-sm ${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>
                    No pages yet — create a node with /node or switch to graph view
                </div>
            )}
        </div>
    );
};

export default NotesView;
