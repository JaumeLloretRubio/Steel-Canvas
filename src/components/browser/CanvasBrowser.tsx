import { useCallback, useEffect, useRef, useState } from 'react';
import { useStore } from '../../store/useStore';
import {
    CanvasMeta, listCanvases, createCanvas,
    renameCanvas, deleteCanvas, duplicateCanvas
} from '../../lib/canvasLibrary';
import { loadStateFromPath, loadStateFromFile } from '../../lib/persistence';
import { isMobile } from '../../lib/platform';
import { Plus, FolderOpen, Copy, Trash2, Pencil, RefreshCw } from 'lucide-react';

const formatDate = (ms: number): string => {
    if (!ms) return '—';
    const d = new Date(ms);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const formatSize = (bytes: number): string => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

export const CanvasBrowser = () => {
    const setView = useStore((s) => s.setView);
    const showError = useStore((s) => s.showError);
    const cliToast = useStore((s) => s.cliToast);

    const [canvases, setCanvases] = useState<CanvasMeta[]>([]);
    const [loading, setLoading] = useState(true);
    const [creating, setCreating] = useState(false);
    const [newName, setNewName] = useState('');
    const [renamingFile, setRenamingFile] = useState<string | null>(null);
    const [renameValue, setRenameValue] = useState('');
    const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
    const [opening, setOpening] = useState<string | null>(null);
    const newInputRef = useRef<HTMLInputElement>(null);

    const refresh = useCallback(async () => {
        try {
            setCanvases(await listCanvases());
        } catch (e) {
            console.error('[CanvasBrowser] list failed:', e);
            showError(`Library scan failed: ${e}`);
        } finally {
            setLoading(false);
        }
    }, [showError]);

    useEffect(() => { refresh(); }, [refresh]);

    // Badges can change if steel-canvas-server writes a hosted file — rescan on focus.
    useEffect(() => {
        const onFocus = () => refresh();
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
    }, [refresh]);

    useEffect(() => {
        if (creating) newInputRef.current?.focus();
    }, [creating]);

    const openCanvas = async (meta: CanvasMeta) => {
        if (opening) return;
        setOpening(meta.fileName);
        try {
            await loadStateFromPath(meta.path);
            setView('canvas');
        } catch (e) {
            showError(`Open failed: ${e}`);
        } finally {
            setOpening(null);
        }
    };

    const handleCreate = async () => {
        const name = newName.trim();
        if (!name) { setCreating(false); return; }
        try {
            const meta = await createCanvas(name);
            setCreating(false);
            setNewName('');
            await openCanvas(meta);
        } catch (e) {
            showError(`Create failed: ${e}`);
        }
    };

    const handleOpenFile = async () => {
        await loadStateFromFile();
        // loadStateFromFile no-ops on cancel — only switch when a file was loaded.
        if (useStore.getState().activeWorkspacePath) setView('canvas');
    };

    const handleRename = async (meta: CanvasMeta) => {
        const value = renameValue.trim();
        setRenamingFile(null);
        if (!value || value === meta.name) return;
        try {
            await renameCanvas(meta, value);
            await refresh();
        } catch (e) {
            showError(`${e}`);
        }
    };

    const handleDelete = async (meta: CanvasMeta) => {
        setConfirmDelete(null);
        try {
            await deleteCanvas(meta);
            await refresh();
        } catch (e) {
            showError(`Delete failed: ${e}`);
        }
    };

    const handleDuplicate = async (meta: CanvasMeta) => {
        try {
            await duplicateCanvas(meta);
            await refresh();
        } catch (e) {
            showError(`Duplicate failed: ${e}`);
        }
    };

    return (
        <div
            className="absolute inset-0 z-50 flex flex-col bg-[#0f0f0f] text-neutral-200 font-mono overflow-hidden"
            // En móvil la webview se mete bajo la barra de estado (viewport-fit=cover)
            style={isMobile() ? { paddingTop: 'max(env(safe-area-inset-top), 28px)' } : undefined}
        >
            {/* Header */}
            <header className="flex items-center justify-between border-b border-neutral-800 px-6 h-16 shrink-0">
                <div className="flex items-baseline gap-3">
                    <span className="text-xl font-bold tracking-[0.3em] text-white select-none">STEEL</span>
                    <span className="text-[10px] uppercase tracking-widest text-neutral-400">CANVAS LIBRARY</span>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => refresh()}
                        title="Rescan library"
                        aria-label="Rescan library"
                        className="border border-neutral-800 p-2 text-neutral-500 hover:text-white hover:border-neutral-600 transition-colors"
                    >
                        <RefreshCw className="w-4 h-4" />
                    </button>
                    {!isMobile() && (
                        <button
                            onClick={handleOpenFile}
                            className="border border-neutral-800 px-4 py-2 text-xs uppercase tracking-widest text-neutral-400 hover:text-white hover:border-neutral-600 transition-colors flex items-center gap-2"
                        >
                            <FolderOpen className="w-4 h-4" /> Open file…
                        </button>
                    )}
                    <button
                        onClick={() => setCreating(true)}
                        className="border border-white bg-white px-4 py-2 text-xs uppercase tracking-widest font-bold text-black hover:bg-neutral-200 transition-colors flex items-center gap-2"
                    >
                        <Plus className="w-4 h-4" /> New canvas
                    </button>
                </div>
            </header>

            {/* List */}
            <div className="flex-1 overflow-y-auto px-6 py-4">
                <div className="mx-auto max-w-3xl flex flex-col">
                    {creating && (
                        <div className="flex items-center gap-3 border border-white px-4 py-3 mb-px bg-[#161616]">
                            <Plus className="w-4 h-4 text-neutral-500 shrink-0" />
                            <input
                                ref={newInputRef}
                                value={newName}
                                onChange={(e) => setNewName(e.target.value)}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') handleCreate();
                                    if (e.key === 'Escape') { setCreating(false); setNewName(''); }
                                }}
                                onBlur={handleCreate}
                                placeholder="CANVAS NAME"
                                aria-label="New canvas name"
                                className="flex-1 bg-transparent outline-none text-sm text-white placeholder:text-neutral-500 uppercase tracking-widest"
                            />
                        </div>
                    )}

                    {loading && (
                        <div className="border border-neutral-800 px-4 py-8 text-center text-xs uppercase tracking-widest text-neutral-400">
                            Scanning…
                        </div>
                    )}

                    {!loading && canvases.length === 0 && !creating && (
                        <div className="border border-neutral-800 px-4 py-12 text-center">
                            <p className="text-xs uppercase tracking-widest text-neutral-400">No canvases yet</p>
                            <p className="mt-2 text-[10px] uppercase tracking-widest text-neutral-500">[ NEW CANVAS ] to start</p>
                        </div>
                    )}

                    {canvases.map((meta) => (
                        <div
                            key={meta.fileName}
                            onClick={() => renamingFile !== meta.fileName && openCanvas(meta)}
                            className={`group flex items-center gap-4 border border-neutral-800 px-4 py-3 mb-px cursor-pointer transition-colors hover:bg-[#161616] hover:border-neutral-600 ${opening === meta.fileName ? 'opacity-50 pointer-events-none' : ''}`}
                        >
                            <div className="flex-1 min-w-0">
                                {renamingFile === meta.fileName ? (
                                    <input
                                        autoFocus
                                        value={renameValue}
                                        onChange={(e) => setRenameValue(e.target.value)}
                                        onClick={(e) => e.stopPropagation()}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') handleRename(meta);
                                            if (e.key === 'Escape') setRenamingFile(null);
                                        }}
                                        onBlur={() => handleRename(meta)}
                                        className="w-full bg-transparent outline-none border-b border-neutral-600 text-sm font-bold text-white"
                                    />
                                ) : (
                                    <div className="text-sm font-bold text-white truncate">{meta.name}</div>
                                )}
                                <div className="mt-1 text-[10px] uppercase tracking-widest text-neutral-400 truncate">
                                    {meta.external
                                        ? <>{formatDate(meta.modifiedMs)} · <span title={meta.path}>{meta.path}</span></>
                                        : <>{formatDate(meta.modifiedMs)} · {formatSize(meta.sizeBytes)}</>}
                                </div>
                            </div>

                            {/* Service badges */}
                            <div className="flex items-center gap-1 shrink-0">
                                {meta.external && (
                                    <span className="border border-neutral-600 px-2 py-0.5 text-[10px] uppercase tracking-widest text-neutral-400">Ext</span>
                                )}
                                {meta.hasWeld && (
                                    <span className="border border-cyan-500 px-2 py-0.5 text-[10px] uppercase tracking-widest text-cyan-400">Weld</span>
                                )}
                                {meta.mcpAutoStart && (
                                    <span className="border border-green-500 px-2 py-0.5 text-[10px] uppercase tracking-widest text-green-400">MCP</span>
                                )}
                            </div>

                            {/* Row actions — sin hover en touch: siempre visibles en móvil */}
                            <div className={`flex items-center gap-1 shrink-0 transition-opacity ${isMobile() ? '' : 'opacity-0 group-hover:opacity-100'}`}>
                                {!meta.external && (
                                    <button
                                        title="Rename"
                                        onClick={(e) => { e.stopPropagation(); setRenamingFile(meta.fileName); setRenameValue(meta.name); }}
                                        className="border border-neutral-800 p-1.5 text-neutral-500 hover:text-white hover:border-neutral-600 transition-colors"
                                    >
                                        <Pencil className="w-3.5 h-3.5" />
                                    </button>
                                )}
                                <button
                                    title={meta.external ? 'Copy into library' : 'Duplicate'}
                                    onClick={(e) => { e.stopPropagation(); handleDuplicate(meta); }}
                                    className="border border-neutral-800 p-1.5 text-neutral-500 hover:text-white hover:border-neutral-600 transition-colors"
                                >
                                    <Copy className="w-3.5 h-3.5" />
                                </button>
                                {confirmDelete === meta.fileName ? (
                                    <button
                                        title={meta.external ? 'Confirm remove from list' : 'Confirm delete'}
                                        onClick={(e) => { e.stopPropagation(); handleDelete(meta); }}
                                        onMouseLeave={() => setConfirmDelete(null)}
                                        className="border border-red-500 bg-red-500/10 px-2 py-1.5 text-[10px] uppercase tracking-widest text-red-400 transition-colors"
                                    >
                                        Sure?
                                    </button>
                                ) : (
                                    <button
                                        title={meta.external ? 'Remove from list (file is kept)' : 'Delete'}
                                        onClick={(e) => { e.stopPropagation(); setConfirmDelete(meta.fileName); }}
                                        className="border border-neutral-800 p-1.5 text-neutral-500 hover:text-red-400 hover:border-red-500 transition-colors"
                                    >
                                        <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            </div>

            {/* Footer */}
            <footer className="border-t border-neutral-800 px-6 h-8 shrink-0 flex items-center justify-between">
                <span className="text-[10px] uppercase tracking-widest text-neutral-700">
                    {canvases.length} canvas{canvases.length === 1 ? '' : 'es'}
                </span>
                <span className="text-[10px] uppercase tracking-widest text-neutral-700">Local-first</span>
            </footer>

            {/* Toast (CliBar is not mounted in browser view) */}
            {cliToast && (
                <div className={`absolute bottom-12 left-1/2 -translate-x-1/2 border px-4 py-2 text-xs font-mono ${cliToast.type === 'error' ? 'border-red-500 bg-red-500/10 text-red-400' : 'border-green-500 bg-green-500/10 text-green-400'}`}>
                    {cliToast.message}
                </div>
            )}
        </div>
    );
};
