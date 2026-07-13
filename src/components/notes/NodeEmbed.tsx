import React, { useState, Suspense } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { useStore } from '../../store/useStore';
import { Node } from '../../types';
import { ChevronDown, ChevronRight, ExternalLink, Wifi, MonitorPlay } from 'lucide-react';

const LazyModelViewer = React.lazy(() => import('../ui/ModelViewer').then(m => ({ default: m.ModelViewer })));

/**
 * Classic content of non-text nodes shown above the block doc in the Notes
 * view. Simple media renders inline; interactive nodes (web/terminal/sketch)
 * and remote/file-linked content open the classic NoteEditor modal, which
 * stays mounted in App.tsx — no duplication of webview/PTY/P2P logic.
 */
export const NodeEmbed = ({ node }: { node: Node }) => {
    const theme = useStore((s) => s.theme);
    const setActiveNoteId = useStore((s) => s.setActiveNoteId);
    const localPeerId = useStore((s) => s.localPeerId);
    const [open, setOpen] = useState(true);

    const t = (node.type || '').toLowerCase().replace(/^\./, '');
    const isRemote = !!(node.filePath && node.ownerId && node.ownerId !== localPeerId && t !== 'web');
    const isImage = /^(png|jpg|jpeg|gif|webp|ico)$/.test(t) && !!node.filePath;
    const isVideo = /^(mp4|webm)$/.test(t) && !!node.filePath;
    const isAudio = /^(mp3|wav|flac|ogg|aac|m4a)$/.test(t) && !!node.filePath;
    const isPdf = t === 'pdf' && !!node.filePath;
    const is3D = /^(obj|stl|fbx|glb|gltf)$/.test(t) && !!node.filePath;
    const isInteractive = t === 'web' || node.type === 'terminal' || node.type === 'sketch';
    const isFileContent = !!node.filePath && !isImage && !isVideo && !isAudio && !isPdf && !is3D && t !== 'web';

    // Generic block-based nodes have nothing classic to embed
    if (!isRemote && !isImage && !isVideo && !isAudio && !isPdf && !is3D && !isInteractive && !isFileContent) {
        return null;
    }

    const openClassic = (
        <button
            onClick={() => setActiveNoteId(node.id)}
            className={`flex items-center gap-2 px-3 py-2 rounded-md border text-sm transition-colors
                ${theme === 'dark'
                    ? 'border-neutral-700 text-neutral-300 hover:border-neutral-500 hover:text-white'
                    : 'border-neutral-300 text-neutral-600 hover:border-neutral-500 hover:text-black'}`}
        >
            {isRemote ? <Wifi className="w-4 h-4" /> : <MonitorPlay className="w-4 h-4" />}
            {isRemote ? 'Request remote file' : 'Open editor'}
            <ExternalLink className="w-3 h-3 opacity-50" />
        </button>
    );

    return (
        <div className={`mb-6 rounded-lg border overflow-hidden ${theme === 'dark' ? 'border-neutral-800 bg-[#131313]' : 'border-neutral-200 bg-neutral-50'}`}>
            <button
                onClick={() => setOpen(!open)}
                className={`flex items-center gap-1.5 w-full px-3 py-2 text-xs font-medium
                    ${theme === 'dark' ? 'text-neutral-400 hover:text-neutral-200' : 'text-neutral-500 hover:text-black'}`}
            >
                {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                Content
                <span className={`${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>.{node.type}</span>
            </button>
            {open && (
                <div className="px-3 pb-3">
                    {isImage ? (
                        <img src={convertFileSrc(node.filePath!)} alt={node.name} className="max-w-full max-h-[420px] object-contain rounded-md" />
                    ) : isVideo ? (
                        <video src={convertFileSrc(node.filePath!)} controls className="max-w-full max-h-[420px] rounded-md" />
                    ) : isAudio ? (
                        <audio src={convertFileSrc(node.filePath!)} controls className="w-full max-w-lg" />
                    ) : isPdf ? (
                        <iframe src={convertFileSrc(node.filePath!)} title={node.name} className="w-full h-[480px] border-0 rounded-md bg-[#525659]" />
                    ) : is3D ? (
                        <div className="w-full h-[380px]">
                            <Suspense fallback={<div className={`w-full h-full flex items-center justify-center text-sm ${theme === 'dark' ? 'text-neutral-500' : 'text-neutral-400'}`}>Loading 3D viewer...</div>}>
                                <LazyModelViewer filePath={node.filePath!} fileType={t} theme={theme} />
                            </Suspense>
                        </div>
                    ) : (
                        <div className="flex flex-col gap-2">
                            {node.summary && (
                                <p className={`text-sm whitespace-pre-wrap line-clamp-4 ${theme === 'dark' ? 'text-neutral-500' : 'text-neutral-400'}`}>
                                    {node.summary}
                                </p>
                            )}
                            <div>{openClassic}</div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};
