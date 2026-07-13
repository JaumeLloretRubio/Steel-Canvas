import React, { useState, useEffect, useRef, Suspense } from 'react';
import { useStore } from '../../store/useStore';
import { X, Save, Lock, FileOutput, Download, Copy, Wifi, WifiOff } from 'lucide-react';
import { save } from '@tauri-apps/plugin-dialog';
import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { marked } from 'marked';
import Editor from 'react-simple-code-editor';
import Prism from 'prismjs';
import { NativeWebview } from './NativeWebview';
import { requestFile, isPeerOnline, FileTransferStatus, revokeBlobUrl } from '../../lib/fileTransfer';
import { SketchEditor } from '../sketch/SketchEditor';
import { isMobile } from '../../lib/platform';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { sanitizeSvg, sanitizeHtml } from '../../lib/sanitize';
import { useShallow } from 'zustand/react/shallow';
import 'prismjs/themes/prism-tomorrow.css';
import 'prismjs/components/prism-typescript';
import 'prismjs/components/prism-javascript';
import 'prismjs/components/prism-json';
import 'prismjs/components/prism-markdown';
import 'prismjs/components/prism-rust';
import 'prismjs/components/prism-python';
import 'prismjs/components/prism-c';
import 'prismjs/components/prism-cpp';
import 'prismjs/components/prism-csharp';
import 'prismjs/components/prism-go';
import 'prismjs/components/prism-ruby';
import 'prismjs/components/prism-java';
import 'prismjs/components/prism-css';
import 'prismjs/components/prism-markup'; // HTML is included in markup

// Lazy-load heavy deps only (xterm ~332KB, three.js ~600KB, BlockNote)
const LazyTerminalNode = React.lazy(() => import('../nodes/TerminalNode').then(m => ({ default: m.TerminalNode })));
const LazyModelViewer = React.lazy(() => import('./ModelViewer').then(m => ({ default: m.ModelViewer })));
const LazyNotesEditor = React.lazy(() => import('../notes/NotesEditor').then(m => ({ default: m.NotesEditor })));

/** Convert Uint8Array to base64 string safely (handles large files without stack overflow) */
const uint8ToBase64 = (bytes: Uint8Array): string => {
    const CHUNK = 8192;
    let binary = '';
    for (let i = 0; i < bytes.length; i += CHUNK) {
        const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
        binary += String.fromCharCode.apply(null, slice as unknown as number[]);
    }
    return btoa(binary);
};

export const NoteEditor = () => {
    // Selector con useShallow — useStore() a pelo re-renderizaba en cada frame de pan/zoom
    const { activeNoteId, setActiveNoteId, nodes, edges, updateNode, theme, docEpoch, swarmKey, weldConnected } = useStore(useShallow(state => ({
        activeNoteId: state.activeNoteId,
        setActiveNoteId: state.setActiveNoteId,
        nodes: state.nodes,
        edges: state.edges,
        updateNode: state.updateNode,
        theme: state.theme,
        docEpoch: state.docEpoch,
        swarmKey: state.swarmKey,
        weldConnected: state.weldConnected
    })));
    const activeNode = nodes.find(n => n.id === activeNoteId);

    const [content, setContent] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isEditingType, setIsEditingType] = useState(false);
    const [isRenamingNode, setIsRenamingNode] = useState(false);
    const [renameNodeValue, setRenameNodeValue] = useState('');
    const renameNodeInputRef = useRef<HTMLInputElement>(null);
    const [mdSplitRatio, setMdSplitRatio] = useState(0.5);
    const isSplitDragging = useRef(false);
    const [svgPreviewContent, setSvgPreviewContent] = useState('');
    const svgDebounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const [typeValue, setTypeValue] = useState('');
    const typeInputRef = useRef<HTMLInputElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    // Escape handling stays in the existing per-branch handlers (BlockNote needs scoped Escape)
    const dialogRef = useFocusTrap<HTMLDivElement>(!!activeNoteId && !!activeNode);

    // P2P Remote File Transfer state
    const [remoteStatus, setRemoteStatus] = useState<FileTransferStatus>({ state: 'idle' });
    const [remoteTempPath, setRemoteTempPath] = useState<string | null>(null);
    const localPeerId = useStore(state => state.localPeerId);
    // Solo es "remoto" si hay una sesión Weld activa. Sin Weld (p.ej. un .steel
    // abierto con otro id local), el nodo se trata como fichero local: si la ruta
    // existe se muestra, y si no, se avisa de que la ruta no es válida.
    const isRemoteFile = !!(swarmKey && activeNode?.filePath && activeNode?.ownerId && activeNode.ownerId !== localPeerId && activeNode.type !== 'web');
    const [fileMissing, setFileMissing] = useState(false);

    useEffect(() => {
        // Cleanup blob URLs from previous remote file when switching nodes
        return () => {
            if (remoteStatus.state === 'complete' && remoteStatus.result?.blobUrl) {
                revokeBlobUrl(remoteStatus.result.blobUrl);
            }
        };
    }, [activeNoteId]);

    useEffect(() => {
        if (activeNode) {
            // Reset remote status
            setRemoteStatus({ state: 'idle' });
            setRemoteTempPath(null);
            setFileMissing(false);

            const loadContent = async () => {
                // Remote file — request via P2P
                if (isRemoteFile) {
                    setRemoteStatus({ state: 'requesting' });
                    const peerOnline = await isPeerOnline(activeNode.ownerId!);
                    if (!peerOnline) {
                        setRemoteStatus({ state: 'error', message: 'Peer is offline' });
                        return;
                    }
                    try {
                        const result = await requestFile(activeNode.ownerId!, activeNode.id);
                        setContent(result.content);

                        // For binary media: save to temp file so we can use convertFileSrc
                        // (blob: URLs are blocked/unreliable in Tauri's webview for video/audio/pdf)
                        const ext = activeNode.type.toLowerCase().replace(/^\./, '');
                        const needsTempFile = /^(pdf|mp4|webm|ogg|mp3|wav|flac|aac|m4a|obj|stl|fbx|glb|gltf)$/i.test(ext);
                        if (needsTempFile && result.isBinary && result.rawBytes) {
                            const tempPath: string = await invoke('save_temp_binary', {
                                name: result.fileName,
                                contentBase64: uint8ToBase64(result.rawBytes)
                            });
                            setRemoteTempPath(tempPath);
                        }

                        setRemoteStatus({ state: 'complete', result });
                    } catch (e) {
                        setRemoteStatus({ state: 'error', message: String(e) });
                    }
                    return;
                }

                if (activeNode.filePath && activeNode.type !== 'web') {
                    // Verificar que la ruta existe en ESTE equipo (un .steel ajeno
                    // referencia rutas de otra máquina)
                    try {
                        const onDisk: boolean = await invoke('file_exists', { path: activeNode.filePath });
                        if (!onDisk) {
                            setFileMissing(true);
                            return;
                        }
                    } catch { /* comando no disponible — seguir con el flujo normal */ }

                    const normalizedType = activeNode.type.toLowerCase().replace(/^\./, '');
                    const isMediaNode = /^(png|jpg|jpeg|gif|webp|ico|mp4|webm|ogg|mp3|wav|flac|aac|m4a|pdf|obj|stl|fbx|glb|gltf)$/i.test(normalizedType);
                    if (isMediaNode) {
                        return;
                    }
                    setIsLoading(true);
                    try {
                        const fileContent: string = await invoke('load_file', { path: activeNode.filePath });
                        setContent(fileContent);
                    } catch (error) {
                        console.error('Failed to load file content:', error);
                        setContent(`Error loading file: ${error}`);
                    } finally {
                        setIsLoading(false);
                    }
                } else {
                    setContent(activeNode.summary || '');
                }
            };

            loadContent();

            setTimeout(() => {
                textareaRef.current?.focus();
            }, 50);
        }
    }, [activeNode]);

    // SVG debounced preview update
    useEffect(() => {
        if (svgDebounceTimer.current) clearTimeout(svgDebounceTimer.current);
        svgDebounceTimer.current = setTimeout(() => {
            setSvgPreviewContent(content);
        }, 150);
        return () => { if (svgDebounceTimer.current) clearTimeout(svgDebounceTimer.current); };
    }, [content]);

    if (!activeNoteId || !activeNode) return null;

    const handleSave = async (closeAfterSave = false) => {
        // Block-based nodes autosave through Yjs; summary is derived from the doc
        if (usesBlockEditor) {
            if (closeAfterSave) setActiveNoteId(null);
            return;
        }
        if (activeNode.filePath) {
            try {
                await invoke('save_file', { path: activeNode.filePath, content });
                updateNode(activeNoteId, { summary: content.substring(0, 100) + (content.length > 100 ? '...' : '') });
            } catch (error) {
                console.error('Failed to save file:', error);
            }
        } else {
            updateNode(activeNoteId, { summary: content });
        }

        if (closeAfterSave) {
            setActiveNoteId(null);
        }
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Escape') {
            setActiveNoteId(null);
        }
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            e.stopPropagation();
            handleSave(false);
        }
        if (e.key === 'Enter' && e.ctrlKey) {
            handleSave(false);
        }
    };

    const normalizedType = activeNode.type.toLowerCase().replace(/^\./, '');
    const isCode = /^(ts|js|json|rs|py|c|cpp|cs|go|rb|java|css|html)$/i.test(normalizedType);
    const isSvg = normalizedType === 'svg';
    const isImage = /^(png|jpg|jpeg|gif|webp|ico)$/i.test(normalizedType);
    const isVideo = /^(mp4|webm)$/i.test(normalizedType);
    const isAudio = /^(mp3|wav|flac|ogg|aac|m4a)$/i.test(normalizedType);
    const isPdf = normalizedType === 'pdf';
    const is3D = /^(obj|stl|fbx|glb|gltf)$/i.test(normalizedType);
    const isWeb = normalizedType === 'web';
    const isTerminal = activeNode.type === 'terminal';
    const isSketch = activeNode.type === 'sketch';
    const isMd = normalizedType === 'md';

    // Generic nodes (text/note/default — no linked file) use the collaborative
    // block editor: mixed text/media/code/references, live-synced via Yjs.
    const usesBlockEditor = !activeNode.filePath && !activeNode.isReadonly && !isRemoteFile
        && !isCode && !isSvg && !isImage && !isVideo && !isAudio && !isPdf && !is3D
        && !isWeb && !isTerminal && !isSketch && !isMd;

    const languageMap: Record<string, string> = {
        'ts': 'typescript',
        'js': 'javascript',
        'json': 'json',
        'rs': 'rust',
        'py': 'python',
        'c': 'c',
        'cpp': 'cpp',
        'cs': 'csharp',
        'go': 'go',
        'rb': 'ruby',
        'java': 'java',
        'css': 'css',
        'html': 'html'
    };

    const language = languageMap[normalizedType] || 'markdown';

    // Phase 10: Derived Sidebar Nodes
    const incomingNodes = edges
        .filter(e => e.target === activeNoteId)
        .map(e => nodes.find(n => n.id === e.source))
        .filter((n): n is NonNullable<typeof n> => !!n)
        .sort((a, b) => a.y - b.y);

    const outgoingNodes = edges
        .filter(e => e.source === activeNoteId)
        .map(e => nodes.find(n => n.id === e.target))
        .filter((n): n is NonNullable<typeof n> => !!n)
        .sort((a, b) => a.y - b.y);

    /* 
        Internal Subcomponent for rendering Contextual Sidebar Tabs
        Renders outside the central Modal but inside the backdrop
    */
    const ContextSidebar = ({ direction, relatedNodes }: { direction: 'left' | 'right', relatedNodes: typeof nodes }) => {
        const [scrollY, setScrollY] = useState(0);
        // Móvil: 1er tap despliega la card por encima del modal, 2º tap navega
        const [expandedId, setExpandedId] = useState<string | null>(null);

        // Reset scroll when active note changes
        useEffect(() => {
            setScrollY(0);
            setExpandedId(null);
        }, [activeNoteId]);

        if (relatedNodes.length === 0) return null;

        const isLeft = direction === 'left';
        const positionClass = isLeft ? 'left-0' : 'right-0';
        const itemHoverTranslate = isLeft ? 'hover:translate-x-0' : 'hover:translate-x-0';
        // En móvil no hay hover: las cards asoman más (40px) y el tap navega directamente.
        // Clases literales — Tailwind no compila clases interpoladas en runtime.
        const itemBaseTranslate = isLeft
            ? (isMobile() ? '-translate-x-[calc(100%-40px)]' : '-translate-x-[calc(100%-24px)]')
            : (isMobile() ? 'translate-x-[calc(100%-40px)]' : 'translate-x-[calc(100%-24px)]');
        const roundedClass = isLeft ? 'rounded-r-xl border-l-0' : 'rounded-l-xl border-r-0';

        // Ensure the padding side matches the direction so the invisible expander works
        const paddingClass = isLeft ? 'pr-6' : 'pl-6';

        const handleWheel = (e: React.WheelEvent) => {
            setScrollY(prev => {
                const newScroll = prev + e.deltaY;
                // Clamp scroll: roughly 0 to (list height - screen height), simplistic clamp for now
                // Allows up to 500px scroll for large lists, prevents going negative
                return Math.max(0, Math.min(newScroll, Math.max(0, relatedNodes.length * 80 - window.innerHeight + 100)));
            });
        };

        return (
            <div
                className={`absolute top-0 bottom-0 ${positionClass} w-[240px] pointer-events-none flex flex-col justify-center overflow-hidden ${expandedId ? 'z-[250]' : 'z-[150]'}`}
                onWheel={handleWheel}
            >
                <div
                    className={`flex flex-col gap-2 pointer-events-auto transition-transform duration-100 ease-out ${paddingClass}`}
                    style={{ transform: `translateY(-${scrollY}px)` }}
                >
                    {relatedNodes.map(node => (
                        <div
                            key={node.id}
                            onClick={(e) => {
                                e.stopPropagation();
                                if (isMobile() && expandedId !== node.id) {
                                    setExpandedId(node.id);
                                    return;
                                }
                                setActiveNoteId(node.id);
                            }}
                            className={`
                                group w-full h-[72px] cursor-pointer
                                ${theme === 'dark' ? 'bg-[#1a1a1a] border-neutral-700 hover:bg-[#252525]' : 'bg-white border-neutral-200 hover:bg-neutral-50'}
                                border shadow-lg ${roundedClass}
                                transition-all duration-300 ease-in-out
                                ${expandedId === node.id ? 'translate-x-0' : itemBaseTranslate} ${itemHoverTranslate}
                                flex flex-col justify-center px-4 relative
                            `}
                        >
                            {/* Hitbox extender to prevent hover jitter */}
                            <div className={`absolute top-0 bottom-0 w-[50px] bg-transparent ${isLeft ? '-right-[20px]' : '-left-[20px]'}`} />

                            <div className={`font-mono text-sm font-bold truncate ${theme === 'dark' ? 'text-neutral-200' : 'text-neutral-800'}`}>
                                {node.name || 'Unnamed Node'}
                            </div>
                            <div className={`text-xs truncate mt-1 ${theme === 'dark' ? 'text-neutral-500' : 'text-neutral-400'}`}>
                                {node.summary || 'No content...'}
                            </div>

                            {/* Decorative Edge Indicator */}
                            <div
                                className={`absolute top-1/2 -translate-y-1/2 w-1 h-8 rounded-full ${isLeft ? 'right-1' : 'left-1'} ${theme === 'dark' ? 'bg-neutral-800' : 'bg-neutral-200'} transition-all duration-300`}
                                style={{
                                    backgroundColor: node.color ? ({
                                        'red': '#ef4444', 'orange': '#f97316', 'emerald': '#10b981',
                                        'cyan': '#06b6d4', 'blue': '#3b82f6', 'purple': '#a855f7'
                                    } as Record<string, string>)[node.color] : undefined
                                }}
                            />
                        </div>
                    ))}
                </div>
            </div>
        );
    };

    return (
        <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-label={activeNode.name || 'Note editor'}
            tabIndex={-1}
            className="absolute inset-0 z-[200] flex items-center justify-center bg-black/40 backdrop-blur-md animate-in fade-in duration-300 outline-none"
        >
            <ContextSidebar direction="left" relatedNodes={incomingNodes} />
            <ContextSidebar direction="right" relatedNodes={outgoingNodes} />

            <div className={`${theme === 'dark' ? 'bg-[#1a1a1a] shadow-[0_0_50px_rgba(0,0,0,0.5)] border border-neutral-800' : 'bg-white shadow-2xl'} ${isMobile() ? 'w-[calc(100vw-88px)] min-w-0' : 'w-[calc(100vw-540px)] min-w-[400px]'} h-full max-h-[85vh] rounded-2xl flex flex-col animate-in zoom-in-95 duration-300 overflow-hidden z-[200] mx-auto`}>
                {/* Header — compacto en móvil para que la botonera no se corte */}
                <div className={`h-14 flex items-center justify-between gap-2 select-none ${isMobile() ? 'px-3' : 'px-6'} ${theme === 'dark' ? 'bg-[#1a1a1a] border-b border-neutral-800' : 'bg-white border-b border-neutral-100'}`}>
                    <div className={`font-medium flex items-baseline gap-2 min-w-0 flex-1 ${isMobile() ? 'text-base' : 'text-lg'} ${theme === 'dark' ? 'text-neutral-200' : 'text-neutral-800'}`}>
                        {isRenamingNode ? (
                            <input
                                ref={renameNodeInputRef}
                                type="text"
                                value={renameNodeValue}
                                onChange={e => setRenameNodeValue(e.target.value)}
                                onKeyDown={e => {
                                    e.stopPropagation();
                                    if (e.key === 'Enter') {
                                        const trimmed = renameNodeValue.trim();
                                        if (trimmed) updateNode(activeNoteId, { name: trimmed });
                                        setIsRenamingNode(false);
                                    }
                                    if (e.key === 'Escape') setIsRenamingNode(false);
                                }}
                                onBlur={() => {
                                    const trimmed = renameNodeValue.trim();
                                    if (trimmed) updateNode(activeNoteId, { name: trimmed });
                                    setIsRenamingNode(false);
                                }}
                                onClick={e => e.stopPropagation()}
                                className={`bg-transparent outline-none border-b font-medium text-lg min-w-[60px] ${theme === 'dark' ? 'border-neutral-500 text-neutral-200' : 'border-neutral-400 text-neutral-800'}`}
                                style={{ width: `${Math.max(renameNodeValue.length, 4) * 10 + 16}px` }}
                            />
                        ) : (
                            <span
                                className="cursor-pointer hover:opacity-70 transition-opacity truncate"
                                title="Click to rename"
                                onClick={e => {
                                    e.stopPropagation();
                                    setRenameNodeValue(activeNode.name);
                                    setIsRenamingNode(true);
                                    setTimeout(() => {
                                        renameNodeInputRef.current?.focus();
                                        renameNodeInputRef.current?.select();
                                    }, 0);
                                }}
                            >
                                {activeNode.name}
                            </span>
                        )}
                        {!activeNode.filePath && isEditingType && !activeNode.isReadonly ? (
                            <input
                                ref={typeInputRef}
                                type="text"
                                value={typeValue}
                                onChange={e => setTypeValue(e.target.value.replace(/[^a-zA-Z0-9.]/g, ''))}
                                onKeyDown={e => {
                                    e.stopPropagation();
                                    if (e.key === 'Enter') {
                                        const v = typeValue.trim().replace(/^\./, '') || 'text';
                                        updateNode(activeNoteId, { type: v });
                                        setIsEditingType(false);
                                    }
                                    if (e.key === 'Escape') setIsEditingType(false);
                                }}
                                onBlur={() => {
                                    const v = typeValue.trim().replace(/^\./, '') || 'text';
                                    updateNode(activeNoteId, { type: v });
                                    setIsEditingType(false);
                                }}
                                className={`text-sm font-normal px-2 py-0.5 rounded-md outline-none border ${theme === 'dark' ? 'text-neutral-300 bg-neutral-900 border-blue-500' : 'text-neutral-600 bg-neutral-100 border-blue-500'}`}
                                style={{ width: `${Math.max(typeValue.length, 3) * 8 + 20}px` }}
                            />
                        ) : (
                            <span
                                className={`text-sm font-normal px-2 py-0.5 rounded-md ${!activeNode.filePath && !activeNode.isReadonly ? 'cursor-pointer hover:ring-1 hover:ring-blue-500' : ''} ${theme === 'dark' ? 'text-neutral-400 bg-neutral-900' : 'text-neutral-400 bg-neutral-100'}`}
                                onClick={(e) => {
                                    if (!activeNode.filePath && !activeNode.isReadonly) {
                                        e.stopPropagation();
                                        setTypeValue(activeNode.type);
                                        setIsEditingType(true);
                                        setTimeout(() => {
                                            typeInputRef.current?.focus();
                                            typeInputRef.current?.select();
                                        }, 0);
                                    }
                                }}
                                title={!activeNode.filePath && !activeNode.isReadonly ? 'Click to change type' : ''}
                            >
                                .{activeNode.type || 'txt'}
                            </span>
                        )}
                        {activeNode.filePath && (
                            <Lock className={`w-3.5 h-3.5 ml-1 ${theme === 'dark' ? 'text-neutral-500' : 'text-neutral-400'}`} />
                        )}
                    </div>
                    <div className="flex gap-1 shrink-0">
                        {activeNode.filePath && !isMobile() && (
                            <button
                                onClick={async () => {
                                    try {
                                        await invoke('open_in_vscode', { path: activeNode.filePath! });
                                    } catch (e) {
                                        console.warn("VS Code not found or shell error, falling back to default opener", e);
                                        const { openPath } = await import('@tauri-apps/plugin-opener');
                                        await openPath(activeNode.filePath!);
                                    }
                                }}
                                className={`p-1.5 transition-colors rounded-lg flex items-center ${theme === 'dark' ? 'hover:bg-neutral-800 text-neutral-400 hover:text-white' : 'hover:bg-neutral-100 text-neutral-500 hover:text-black'}`}
                                title="Open in IDE (VS Code)"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="16 18 22 12 16 6" /><polyline points="8 6 2 12 8 18" /></svg>
                            </button>
                        )}
                        {!activeNode.filePath && !activeNode.isReadonly && (
                            <button
                                onClick={async (e) => {
                                    e.stopPropagation();
                                    if (isSketch) {
                                        // Sketch nodes export as SVG with full viewBox wrapper
                                        const svgContent = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" width="800" height="600">\n${activeNode.summary || ''}\n</svg>`;
                                        const filePath = await save({
                                            defaultPath: `${activeNode.name}.svg`,
                                            filters: [{ name: 'SVG File', extensions: ['svg'] }]
                                        });
                                        if (filePath) {
                                            await invoke('save_file', { path: filePath, content: svgContent });
                                        }
                                    } else {
                                        const KNOWN_EXTENSIONS = ['ts', 'js', 'json', 'rs', 'py', 'c', 'cpp', 'cs', 'go', 'rb', 'java', 'css', 'html', 'md', 'txt'];
                                        const normalizedExt = activeNode.type.toLowerCase().replace(/^\./, '');
                                        const ext = KNOWN_EXTENSIONS.includes(normalizedExt) ? normalizedExt : 'txt';
                                        const filePath = await save({
                                            defaultPath: `${activeNode.name}.${ext}`,
                                            filters: [{ name: `${ext.toUpperCase()} File`, extensions: [ext] }]
                                        });
                                        if (filePath) {
                                            await invoke('save_file', { path: filePath, content });
                                            updateNode(activeNoteId, { filePath, type: ext });
                                        }
                                    }
                                }}
                                className={`p-1.5 transition-colors rounded-lg flex items-center ${theme === 'dark' ? 'hover:bg-neutral-800 text-neutral-400 hover:text-white' : 'hover:bg-neutral-100 text-neutral-500 hover:text-black'}`}
                                title="Export & Link to file"
                            >
                                <FileOutput className="w-4 h-4" />
                            </button>
                        )}
                        <button
                            onClick={async (e) => {
                                e.stopPropagation();
                                handleSave(false);
                            }}
                            className={`p-1.5 transition-colors rounded-lg flex items-center ${theme === 'dark' ? 'hover:bg-neutral-800 text-neutral-400 hover:text-white' : 'hover:bg-neutral-100 text-neutral-500 hover:text-black'}`}
                            title="Save (Ctrl+Enter)"
                        >
                            <Save className="w-4 h-4" />
                        </button>

                        {isWeb && activeNode.filePath && (
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    import('@tauri-apps/plugin-opener').then(({ openUrl }) => openUrl(activeNode.filePath!));
                                }}
                                className={`px-2 py-1 ml-1 text-xs font-bold transition-colors rounded-lg flex items-center ${theme === 'dark' ? 'hover:bg-neutral-800 text-neutral-400 hover:text-white' : 'hover:bg-neutral-100 text-neutral-500 hover:text-black'}`}
                                title="Open in external browser"
                            >
                                Open
                            </button>
                        )}


                        {isWeb && activeNode.filePath && (
                            <button
                                onClick={() => {
                                    useStore.getState().minimizeWebview(activeNode.id);
                                    setActiveNoteId(null);
                                }}
                                className={`p-1.5 transition-colors rounded-lg ml-1 flex items-center ${theme === 'dark' ? 'hover:bg-neutral-800 text-emerald-400 hover:text-emerald-300' : 'hover:bg-neutral-100 text-emerald-500 hover:text-emerald-600'}`}
                                title="Minimize (keep webview alive)"
                            >
                                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="5" y1="12" x2="19" y2="12" /></svg>
                            </button>
                        )}
                        <button
                            onClick={() => {
                                useStore.getState().unminimizeWebview(activeNode.id);
                                setActiveNoteId(null);
                            }}
                            className={`p-1.5 transition-colors rounded-lg ml-1 flex items-center ${theme === 'dark' ? 'hover:bg-neutral-800 text-neutral-400 hover:text-white' : 'hover:bg-neutral-100 text-neutral-400 hover:text-black'}`}
                            title="Close (Esc)"
                        >
                            <X className="w-5 h-5" />
                        </button>
                    </div>
                </div>

                {/* Editor Body */}
                <div className={`flex-1 w-full overflow-auto relative ${theme === 'dark' ? 'bg-[#0f0f0f]' : 'bg-white'}`}>
                    {isRemoteFile ? (
                        <div className="w-full h-full flex flex-col">
                            {remoteStatus.state === 'requesting' || remoteStatus.state === 'connecting' ? (
                                <div className={`flex-1 flex flex-col items-center justify-center gap-3 ${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>
                                    <Wifi className="w-8 h-8 animate-pulse" />
                                    <span className="text-sm font-medium">
                                        {remoteStatus.state === 'requesting' ? 'Requesting file from peer...' : 'Establishing P2P connection...'}
                                    </span>
                                </div>
                            ) : remoteStatus.state === 'transferring' ? (
                                <div className={`flex-1 flex flex-col items-center justify-center gap-3 ${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>
                                    <Wifi className="w-8 h-8 animate-pulse" />
                                    <span className="text-sm font-medium">Transferring... {Math.round(remoteStatus.progress * 100)}%</span>
                                    <div className={`w-48 h-1.5 rounded-full overflow-hidden ${theme === 'dark' ? 'bg-neutral-800' : 'bg-neutral-200'}`}>
                                        <div className="h-full bg-blue-500 rounded-full transition-all" style={{ width: `${remoteStatus.progress * 100}%` }} />
                                    </div>
                                </div>
                            ) : remoteStatus.state === 'error' ? (
                                <div className={`flex-1 flex flex-col items-center justify-center gap-3 ${theme === 'dark' ? 'text-neutral-500' : 'text-neutral-400'}`}>
                                    <WifiOff className="w-8 h-8" />
                                    <span className="text-sm font-medium">{remoteStatus.message}</span>
                                    <span className="text-xs opacity-60">Peer may be behind a restrictive NAT</span>
                                </div>
                            ) : (
                                /* Remote file content received — show read-only */
                                (() => {
                                    const remoteResult = remoteStatus.state === 'complete' ? remoteStatus.result : null;
                                    const remoteExt = activeNode.type.toLowerCase().replace(/^\./, '');
                                    const isRemoteImage = /^(png|jpg|jpeg|gif|webp|ico|bmp|tiff)$/i.test(remoteExt);
                                    const isRemoteSvg = remoteExt === 'svg';
                                    const isRemoteVideo = /^(mp4|webm)$/i.test(remoteExt);
                                    const isRemoteAudio = /^(mp3|wav|flac|ogg|aac|m4a)$/i.test(remoteExt);
                                    const isRemotePdf = remoteExt === 'pdf';
                                    const isRemote3D = /^(obj|stl|fbx|glb|gltf)$/i.test(remoteExt);
                                    // For images: use blobUrl; for video/audio/pdf: use convertFileSrc(tempPath)
                                    const mediaSrc = remoteResult?.blobUrl || '';
                                    const tempSrc = remoteTempPath ? convertFileSrc(remoteTempPath) : '';

                                    return (
                                        <div className="flex-1 flex flex-col">
                                            <div className={`flex items-center gap-2 px-4 py-2 text-xs font-medium ${theme === 'dark' ? 'bg-blue-500/10 text-blue-400 border-b border-neutral-800' : 'bg-blue-50 text-blue-600 border-b border-neutral-200'}`}>
                                                <Wifi className="w-3.5 h-3.5" />
                                                <span>Remote file from peer — read-only</span>
                                                <div className="flex-1" />
                                                {!remoteResult?.isBinary && (
                                                    <button
                                                        onClick={() => navigator.clipboard.writeText(content)}
                                                        className={`flex items-center gap-1 px-2 py-1 rounded ${theme === 'dark' ? 'hover:bg-neutral-800' : 'hover:bg-blue-100'} transition-colors`}
                                                        title="Copy to clipboard"
                                                    >
                                                        <Copy className="w-3.5 h-3.5" /> Copy
                                                    </button>
                                                )}
                                                <button
                                                    onClick={async () => {
                                                        const ext = remoteExt || 'txt';
                                                        const filePath = await save({
                                                            defaultPath: `${activeNode.name}.${ext}`,
                                                            filters: [{ name: `${ext.toUpperCase()} File`, extensions: [ext] }]
                                                        });
                                                        if (filePath) {
                                                            if (remoteResult?.isBinary && remoteResult.rawBytes) {
                                                                // Download binary: encode to base64 and save via Rust command
                                                                await invoke('save_file_binary', { path: filePath, contentBase64: uint8ToBase64(remoteResult.rawBytes) });
                                                            } else {
                                                                await invoke('save_file', { path: filePath, content });
                                                            }
                                                        }
                                                    }}
                                                    className={`flex items-center gap-1 px-2 py-1 rounded ${theme === 'dark' ? 'hover:bg-neutral-800' : 'hover:bg-blue-100'} transition-colors`}
                                                    title="Download to disk"
                                                >
                                                    <Download className="w-3.5 h-3.5" /> Download
                                                </button>
                                            </div>
                                            {/* Render based on file type */}
                                            {isRemoteSvg ? (
                                                <div className="flex-1 flex items-center justify-center p-4 overflow-auto">
                                                    <div
                                                        className="max-w-full max-h-full"
                                                        // El SVG viene de un peer remoto — sanitizar siempre
                                                        dangerouslySetInnerHTML={{ __html: sanitizeSvg(content) }}
                                                    />
                                                </div>
                                            ) : isRemoteImage && mediaSrc ? (
                                                <div className="flex-1 flex items-center justify-center p-4">
                                                    <img src={mediaSrc} alt={activeNode.name} className="max-w-full max-h-full object-contain rounded-lg" />
                                                </div>
                                            ) : isRemoteVideo && tempSrc ? (
                                                <div className="flex-1 flex items-center justify-center p-4 bg-black">
                                                    <video src={tempSrc} controls className="max-w-full max-h-full object-contain rounded-lg shadow-xl" />
                                                </div>
                                            ) : isRemoteAudio && tempSrc ? (
                                                <div className={`flex-1 flex items-center justify-center p-8 ${theme === 'dark' ? 'bg-[#0f0f0f]' : 'bg-neutral-50'}`}>
                                                    <audio src={tempSrc} controls className="w-full max-w-lg" />
                                                </div>
                                            ) : isRemotePdf && tempSrc ? (
                                                <div className="flex-1 flex bg-[#525659]">
                                                    <iframe src={tempSrc} title={activeNode.name} className="w-full h-full border-0" />
                                                </div>
                                            ) : isRemote3D && remoteTempPath ? (
                                                <Suspense fallback={<div className={`flex-1 flex items-center justify-center text-sm ${theme === 'dark' ? 'text-neutral-500 bg-[#0f0f0f]' : 'text-neutral-400 bg-neutral-50'}`}>Loading 3D viewer...</div>}>
                                                    <LazyModelViewer filePath={remoteTempPath} fileType={remoteExt} theme={theme} />
                                                </Suspense>
                                            ) : (
                                                <pre className={`flex-1 p-6 font-mono text-sm overflow-auto whitespace-pre-wrap ${theme === 'dark' ? 'text-neutral-300' : 'text-neutral-800'}`}>
                                                    {content}
                                                </pre>
                                            )}
                                        </div>
                                    );
                                })()
                            )}
                        </div>
                    ) : isLoading ? (
                        <div className={`absolute inset-0 flex items-center justify-center ${theme === 'dark' ? 'text-neutral-500' : 'text-neutral-400'}`}>
                            Loading content...
                        </div>
                    ) : fileMissing ? (
                        <div className={`w-full h-full flex flex-col items-center justify-center gap-3 px-8 text-center ${theme === 'dark' ? 'bg-[#0f0f0f]' : 'bg-neutral-50'}`}>
                            <WifiOff className={`w-8 h-8 ${theme === 'dark' ? 'text-neutral-600' : 'text-neutral-400'}`} />
                            <span className={`text-sm font-bold ${theme === 'dark' ? 'text-neutral-300' : 'text-neutral-700'}`}>
                                File not found on this device
                            </span>
                            <code className={`text-xs px-3 py-1.5 rounded border max-w-full break-all ${theme === 'dark' ? 'text-neutral-400 bg-neutral-900 border-neutral-800' : 'text-neutral-600 bg-white border-neutral-200'}`}>
                                {activeNode.filePath}
                            </code>
                            <span className={`text-xs max-w-md ${theme === 'dark' ? 'text-neutral-500' : 'text-neutral-500'}`}>
                                {activeNode.ownerId && activeNode.ownerId !== localPeerId
                                    ? 'This node links to a file from another device. Join its Weld room (/weld join) to request the file, or relink it to a local path.'
                                    : 'The linked path no longer exists. The file may have been moved, renamed or deleted.'}
                            </span>
                        </div>
                    ) : isTerminal && isMobile() ? (
                        <div className={`w-full h-full flex flex-col items-center justify-center gap-2 ${theme === 'dark' ? 'bg-[#0f0f0f] text-neutral-500' : 'bg-neutral-50 text-neutral-400'}`}>
                            <span className="text-xs tracking-widest border border-neutral-700 px-3 py-2">DESKTOP-ONLY NODE</span>
                            <span className="text-xs">Terminals require a native PTY</span>
                        </div>
                    ) : isWeb && isMobile() && activeNode.filePath ? (
                        // Overlay WebView nativa (plugin weboverlay) — inmune a X-Frame-Options,
                        // igual que los child webviews de desktop
                        <div className="w-full h-full flex flex-col">
                            <div className={`flex items-center gap-2 px-3 h-10 shrink-0 border-b ${theme === 'dark' ? 'border-neutral-800 bg-[#0f0f0f]' : 'border-neutral-200 bg-neutral-50'}`}>
                                <span className={`flex-1 min-w-0 truncate text-xs ${theme === 'dark' ? 'text-neutral-500' : 'text-neutral-400'}`}>{activeNode.filePath}</span>
                                <button
                                    onClick={async (e) => {
                                        e.stopPropagation();
                                        const { openUrl } = await import('@tauri-apps/plugin-opener');
                                        await openUrl(activeNode.filePath!);
                                    }}
                                    className={`shrink-0 text-[10px] uppercase tracking-widest border px-2 py-1 transition-colors ${theme === 'dark' ? 'border-neutral-700 text-neutral-400 active:bg-neutral-800' : 'border-neutral-300 text-neutral-500 active:bg-neutral-100'}`}
                                >
                                    Open in browser
                                </button>
                            </div>
                            <div className="flex-1 relative bg-white">
                                <NativeWebview id={activeNode.id} url={activeNode.filePath} />
                            </div>
                        </div>
                    ) : isWeb && activeNode.filePath ? (
                        <div className="w-full h-full bg-white relative">
                            <NativeWebview id={activeNode.id} url={activeNode.filePath} />
                        </div>
                    ) : isSvg ? (
                        <div
                            className="flex w-full h-full"
                            onKeyDown={handleKeyDown}
                            onPointerMove={(e) => {
                                if (!isSplitDragging.current) return;
                                const rect = e.currentTarget.getBoundingClientRect();
                                const ratio = (e.clientX - rect.left) / rect.width;
                                setMdSplitRatio(Math.max(0.15, Math.min(0.85, ratio)));
                            }}
                            onPointerUp={() => { isSplitDragging.current = false; }}
                        >
                            {/* SVG source editor */}
                            <textarea
                                ref={textareaRef}
                                value={content}
                                onChange={(e) => { if (!activeNode.isReadonly) setContent(e.target.value); }}
                                readOnly={activeNode.isReadonly}
                                onKeyDown={handleKeyDown}
                                className={`min-h-full p-6 font-mono text-sm outline-none resize-none leading-relaxed bg-transparent ${theme === 'dark' ? 'text-neutral-300' : 'text-neutral-800'}`}
                                style={{ width: `${mdSplitRatio * 100}%` }}
                                placeholder="<svg>...</svg>"
                                spellCheck="false"
                            />
                            {/* Draggable splitter */}
                            <div
                                className={`w-1.5 cursor-col-resize flex-shrink-0 transition-colors ${theme === 'dark' ? 'bg-neutral-800 hover:bg-blue-500/40 active:bg-blue-500/60' : 'bg-neutral-200 hover:bg-blue-500/30 active:bg-blue-500/50'}`}
                                onPointerDown={(e) => { e.preventDefault(); isSplitDragging.current = true; }}
                            />
                            {/* SVG live preview */}
                            <div
                                className={`min-h-full overflow-auto flex items-center justify-center p-4 ${theme === 'dark' ? 'bg-neutral-900/50' : 'bg-neutral-50'}`}
                                style={{ width: `${(1 - mdSplitRatio) * 100}%` }}
                                dangerouslySetInnerHTML={{ __html: sanitizeSvg(svgPreviewContent) }}
                            />
                        </div>
                    ) : isImage && activeNode.filePath ? (
                        <div className="w-full h-full flex items-center justify-center p-4">
                            <img src={convertFileSrc(activeNode.filePath)} alt={activeNode.name} className="max-w-full max-h-full object-contain rounded-lg" />
                        </div>
                    ) : isVideo && activeNode.filePath ? (
                        <div className="w-full h-full flex items-center justify-center p-4 bg-black">
                            <video src={convertFileSrc(activeNode.filePath)} controls className="max-w-full max-h-full object-contain rounded-lg shadow-xl" />
                        </div>
                    ) : isAudio && activeNode.filePath ? (
                        <div className={`w-full h-full flex items-center justify-center p-8 ${theme === 'dark' ? 'bg-[#0f0f0f]' : 'bg-neutral-50'}`}>
                            <audio src={convertFileSrc(activeNode.filePath)} controls className="w-full max-w-lg" />
                        </div>
                    ) : isPdf && activeNode.filePath ? (
                        <div className="w-full h-full flex bg-[#525659]">
                            <iframe src={convertFileSrc(activeNode.filePath)} title={activeNode.name} className="w-full h-full border-0 select-none" />
                        </div>
                    ) : is3D && activeNode.filePath ? (
                        <Suspense fallback={<div className={`w-full h-full flex items-center justify-center text-sm ${theme === 'dark' ? 'text-neutral-500 bg-[#0f0f0f]' : 'text-neutral-400 bg-neutral-50'}`}>Loading 3D viewer...</div>}>
                            <LazyModelViewer filePath={activeNode.filePath} fileType={normalizedType} theme={theme} />
                        </Suspense>
                    ) : isSketch ? (
                        <SketchEditor nodeId={activeNode.id} />
                    ) : isTerminal ? (
                        <Suspense fallback={<div className="w-full h-full bg-[#0a0a0a] flex items-center justify-center text-neutral-500 text-sm">Loading terminal...</div>}>
                            <div className="w-full h-full bg-[#0a0a0a]">
                                <LazyTerminalNode nodeId={activeNode.id} />
                            </div>
                        </Suspense>
                    ) : isCode ? (
                        <div className="min-h-full w-full p-4" onKeyDown={handleKeyDown}>
                            <Editor
                                value={content}
                                onValueChange={setContent}
                                highlight={code => Prism.highlight(code, Prism.languages[language] || Prism.languages.javascript, language)}
                                padding={16}
                                className={`font-mono text-sm min-h-full ${theme === 'dark' ? 'text-neutral-300' : 'text-neutral-800'}`}
                                style={{
                                    fontFamily: 'inherit',
                                    outline: 'none',
                                    backgroundColor: 'transparent'
                                }}
                            />
                        </div>
                    ) : isMd ? (
                        <div
                            className="flex w-full h-full"
                            onKeyDown={handleKeyDown}
                            onPointerMove={(e) => {
                                if (!isSplitDragging.current) return;
                                const rect = e.currentTarget.getBoundingClientRect();
                                const ratio = (e.clientX - rect.left) / rect.width;
                                setMdSplitRatio(Math.max(0.15, Math.min(0.85, ratio)));
                            }}
                            onPointerUp={() => { isSplitDragging.current = false; }}
                        >
                            {/* Markdown edit pane */}
                            <textarea
                                ref={textareaRef}
                                value={content}
                                onChange={(e) => {
                                    if (!activeNode.isReadonly) setContent(e.target.value);
                                }}
                                readOnly={activeNode.isReadonly}
                                onKeyDown={handleKeyDown}
                                className={`min-h-full p-6 font-mono text-sm outline-none resize-none leading-relaxed bg-transparent ${theme === 'dark' ? 'text-neutral-300' : 'text-neutral-800'}`}
                                style={{ width: `${mdSplitRatio * 100}%` }}
                                placeholder="Write markdown here..."
                                spellCheck="false"
                            />
                            {/* Draggable splitter */}
                            <div
                                className={`w-1.5 cursor-col-resize flex-shrink-0 transition-colors ${theme === 'dark' ? 'bg-neutral-800 hover:bg-blue-500/40 active:bg-blue-500/60' : 'bg-neutral-200 hover:bg-blue-500/30 active:bg-blue-500/50'}`}
                                onPointerDown={(e) => {
                                    e.preventDefault();
                                    isSplitDragging.current = true;
                                }}
                            />
                            {/* Markdown preview pane */}
                            <div
                                className={`min-h-full p-6 overflow-auto md-preview ${theme === 'dark' ? 'text-neutral-300' : 'text-neutral-800'}`}
                                style={{ width: `${(1 - mdSplitRatio) * 100}%` }}
                                // marked no sanitiza HTML embebido en el markdown — DOMPurify sí
                                dangerouslySetInnerHTML={{ __html: sanitizeHtml(marked.parse(content, { async: false }) as string) }}
                            />
                        </div>
                    ) : usesBlockEditor ? (
                        // pl ancho: el side menu de BlockNote (+ y tirador) flota a la izquierda del bloque
                        <div className={`w-full min-h-full py-6 ${isMobile() ? 'pl-10 pr-2' : 'pl-14 pr-8'}`} onKeyDown={(e) => { if (e.key === 'Escape') setActiveNoteId(null); }}>
                            <Suspense fallback={<div className={`w-full h-full flex items-center justify-center text-sm ${theme === 'dark' ? 'text-neutral-500' : 'text-neutral-400'}`}>Loading editor...</div>}>
                                <LazyNotesEditor
                                    key={`${activeNode.id}-${docEpoch}-${swarmKey ?? 'local'}-${weldConnected}`}
                                    nodeId={activeNode.id}
                                />
                            </Suspense>
                        </div>
                    ) : (
                        <textarea
                            ref={textareaRef}
                            value={content}
                            onChange={(e) => {
                                if (!activeNode.isReadonly) setContent(e.target.value);
                            }}
                            readOnly={activeNode.isReadonly}
                            onKeyDown={handleKeyDown}
                            className={`w-full min-h-full p-8 pt-6 font-sans text-base outline-none resize-none leading-relaxed bg-transparent ${theme === 'dark' ? 'text-neutral-300' : 'text-neutral-800'}`}
                            placeholder="Capture your thoughts here..."
                            spellCheck="false"
                        />
                    )}
                </div>
            </div>
        </div>
    );
};
