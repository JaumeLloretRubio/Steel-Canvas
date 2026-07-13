import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../store/useStore';
import { ConnectionsPanel } from './ConnectionsPanel';
import { NodeEmbed } from './NodeEmbed';
import { NotesEditor } from './NotesEditor';
import { nodeColorHex, nodeTypeIcon } from './shared';
import { Lock, Tag } from 'lucide-react';

/**
 * Editor keyed by node + doc epoch + weld session: any of those changing means
 * the underlying fragment or awareness is different, so remount cleanly.
 */
const NotesEditorMount = ({ nodeId }: { nodeId: string }) => {
    const docEpoch = useStore((s) => s.docEpoch);
    const swarmKey = useStore((s) => s.swarmKey);
    const weldConnected = useStore((s) => s.weldConnected);
    return <NotesEditor key={`${nodeId}-${docEpoch}-${swarmKey ?? 'local'}-${weldConnected}`} nodeId={nodeId} />;
};

/** Document page for a single node: editable title, metadata, connections, block editor. */
export const NotesPage = ({ nodeId }: { nodeId: string }) => {
    const node = useStore((s) => s.nodes.find(n => n.id === nodeId));
    const updateNode = useStore((s) => s.updateNode);
    const theme = useStore((s) => s.theme);

    const [isRenaming, setIsRenaming] = useState(false);
    const [renameValue, setRenameValue] = useState('');
    const renameInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        setIsRenaming(false);
    }, [nodeId]);

    // The node can disappear under us (remote peer deleted it)
    if (!node) {
        return (
            <div className={`flex-1 flex items-center justify-center text-sm ${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>
                This page no longer exists
            </div>
        );
    }

    const Icon = nodeTypeIcon(node.type);
    const accent = nodeColorHex(node);
    const commitRename = () => {
        const trimmed = renameValue.trim();
        if (trimmed) updateNode(nodeId, { name: trimmed });
        setIsRenaming(false);
    };

    return (
        <div className={`flex-1 h-full overflow-y-auto ${theme === 'light' ? 'light-scrollbar' : ''}`}>
            {/* paddingTop ≥ botones flotantes (terminan en ~46px) para que el título no quede detrás */}
            <div className="max-w-3xl mx-auto px-8 pb-24" style={{ paddingTop: 'calc(max(env(safe-area-inset-top, 0px), 12px) + 48px)' }}>
                {/* Title row */}
                <div className="flex items-center gap-3 mb-1">
                    <Icon className={`w-7 h-7 shrink-0 ${theme === 'dark' ? 'text-neutral-500' : 'text-neutral-400'}`}
                        style={accent ? { color: accent } : undefined} />
                    {isRenaming && !node.isReadonly ? (
                        <input
                            ref={renameInputRef}
                            value={renameValue}
                            onChange={e => setRenameValue(e.target.value)}
                            onKeyDown={e => {
                                e.stopPropagation();
                                if (e.key === 'Enter') commitRename();
                                if (e.key === 'Escape') setIsRenaming(false);
                            }}
                            onBlur={commitRename}
                            aria-label="Rename page"
                            className={`flex-1 bg-transparent outline-none text-3xl font-bold border-b
                                ${theme === 'dark' ? 'text-white border-neutral-600' : 'text-black border-neutral-300'}`}
                        />
                    ) : (
                        <h1
                            className={`text-3xl font-bold truncate ${node.isReadonly ? '' : 'cursor-text'} ${theme === 'dark' ? 'text-white' : 'text-black'}`}
                            title={node.isReadonly ? node.name : 'Click to rename'}
                            onClick={() => {
                                if (node.isReadonly) return;
                                setRenameValue(node.name);
                                setIsRenaming(true);
                                setTimeout(() => {
                                    renameInputRef.current?.focus();
                                    renameInputRef.current?.select();
                                }, 0);
                            }}
                        >
                            {node.name || 'Unnamed'}
                        </h1>
                    )}
                </div>

                {/* Metadata row */}
                <div className="flex items-center gap-2 mb-4 flex-wrap">
                    <span className={`text-xs px-2 py-0.5 rounded-md ${theme === 'dark' ? 'bg-neutral-900 text-neutral-500' : 'bg-neutral-100 text-neutral-400'}`}>
                        .{node.type || 'txt'}
                    </span>
                    {node.filePath && (
                        <span className={`flex items-center gap-1 text-xs truncate max-w-[50%] ${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`} title={node.filePath}>
                            <Lock className="w-3 h-3 shrink-0" /> {node.filePath}
                        </span>
                    )}
                    {node.tags?.map(tag => (
                        <span key={tag} className={`flex items-center gap-1 text-xs px-2 py-0.5 rounded-md ${theme === 'dark' ? 'bg-neutral-900 text-neutral-400' : 'bg-neutral-100 text-neutral-500'}`}>
                            <Tag className="w-2.5 h-2.5" /> {tag}
                        </span>
                    ))}
                </div>

                {/* Graph connections (arrows in the canvas view) */}
                <div className="mb-6">
                    <ConnectionsPanel nodeId={nodeId} />
                </div>

                {/* Classic content for non-text nodes (media, file, web, terminal...) */}
                <NodeEmbed node={node} />

                {/* Collaborative block editor bound to this node's fragment */}
                <NotesEditorMount nodeId={nodeId} />
            </div>
        </div>
    );
};
