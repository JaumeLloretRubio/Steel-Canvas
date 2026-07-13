import { useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store/useStore';
import { nodeColorHex, nodeTypeIcon } from './shared';
import { Node } from '../../types';
import { ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronRight, Link2 } from 'lucide-react';

const ConnectionChip = ({ node }: { node: Node }) => {
    const setNotesPageId = useStore((s) => s.setNotesPageId);
    const theme = useStore((s) => s.theme);
    const Icon = nodeTypeIcon(node.type);
    const accent = nodeColorHex(node);

    return (
        <button
            onClick={() => setNotesPageId(node.id)}
            title={node.summary || node.name}
            className={`flex items-center gap-1.5 px-2 py-1 rounded-md border text-xs max-w-[200px] transition-colors
                ${theme === 'dark'
                    ? 'bg-[#161616] border-neutral-800 text-neutral-300 hover:border-neutral-600 hover:text-white'
                    : 'bg-white border-neutral-200 text-neutral-700 hover:border-neutral-400 hover:text-black'}`}
        >
            <Icon className="w-3 h-3 shrink-0" style={accent ? { color: accent } : undefined} />
            <span className="truncate">{node.name || 'Unnamed'}</span>
        </button>
    );
};

/**
 * Lists the graph edges of the current page (incoming/outgoing arrows),
 * mirroring what the canvas shows — includes both manual edges and
 * edges created from nodeRef blocks.
 */
export const ConnectionsPanel = ({ nodeId }: { nodeId: string }) => {
    const { nodes, edges, theme } = useStore(useShallow((s) => ({
        nodes: s.nodes,
        edges: s.edges,
        theme: s.theme,
    })));
    const [open, setOpen] = useState(true);

    const incoming = edges
        .filter(e => e.target === nodeId && e.type !== 'folder-link')
        .map(e => nodes.find(n => n.id === e.source))
        .filter((n): n is Node => !!n)
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

    const outgoing = edges
        .filter(e => e.source === nodeId && e.type !== 'folder-link')
        .map(e => nodes.find(n => n.id === e.target))
        .filter((n): n is Node => !!n)
        .sort((a, b) => (a.name || '').localeCompare(b.name || ''));

    if (incoming.length === 0 && outgoing.length === 0) return null;

    return (
        <div className={`rounded-lg border px-3 py-2 ${theme === 'dark' ? 'border-neutral-800 bg-[#131313]' : 'border-neutral-200 bg-neutral-50'}`}>
            <button
                onClick={() => setOpen(!open)}
                className={`flex items-center gap-1.5 text-xs font-medium w-full ${theme === 'dark' ? 'text-neutral-400 hover:text-neutral-200' : 'text-neutral-500 hover:text-black'}`}
            >
                {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                <Link2 className="w-3 h-3" />
                Connections
                <span className={`tabular-nums ${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>
                    {incoming.length + outgoing.length}
                </span>
            </button>
            {open && (
                <div className="mt-2 flex flex-col gap-2">
                    {incoming.length > 0 && (
                        <div className="flex items-start gap-2">
                            <span className={`flex items-center gap-1 text-[10px] uppercase tracking-wider pt-1.5 shrink-0 ${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>
                                <ArrowDownLeft className="w-3 h-3" /> In
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                                {incoming.map(n => <ConnectionChip key={n.id} node={n} />)}
                            </div>
                        </div>
                    )}
                    {outgoing.length > 0 && (
                        <div className="flex items-start gap-2">
                            <span className={`flex items-center gap-1 text-[10px] uppercase tracking-wider pt-1.5 shrink-0 ${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>
                                <ArrowUpRight className="w-3 h-3" /> Out
                            </span>
                            <div className="flex flex-wrap gap-1.5">
                                {outgoing.map(n => <ConnectionChip key={n.id} node={n} />)}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};
