import { useStore } from '../../../store/useStore';
import { nodeColorHex, nodeTypeIcon } from '../shared';
import { Unlink } from 'lucide-react';

/**
 * Inline mention of another node — the Notes-view counterpart of a canvas
 * arrow. The corresponding edge is kept in sync by reconcileNodeRefEdges.
 */
export const NodeRefChip = ({ targetNodeId }: { targetNodeId: string }) => {
    const node = useStore((s) => s.nodes.find(n => n.id === targetNodeId));
    const theme = useStore((s) => s.theme);

    if (!node) {
        return (
            <span className={`inline-flex items-center gap-1 px-1.5 rounded text-sm align-baseline
                ${theme === 'dark' ? 'bg-neutral-900 text-neutral-500' : 'bg-neutral-100 text-neutral-400'} line-through`}>
                <Unlink className="w-3 h-3" /> deleted node
            </span>
        );
    }

    const Icon = nodeTypeIcon(node.type);
    const accent = nodeColorHex(node);

    return (
        <button
            onClick={() => {
                const state = useStore.getState();
                if (state.canvasViewMode === 'notes') state.setNotesPageId(node.id);
                else state.setActiveNoteId(node.id);
            }}
            title={node.summary || node.name}
            className={`inline-flex items-center gap-1 px-1.5 rounded text-sm align-baseline font-medium cursor-pointer transition-colors
                ${theme === 'dark'
                    ? 'bg-neutral-800/80 text-neutral-200 hover:bg-neutral-700'
                    : 'bg-neutral-100 text-neutral-700 hover:bg-neutral-200'}`}
        >
            <Icon className="w-3 h-3" style={accent ? { color: accent } : undefined} />
            {node.name || 'Unnamed'}
        </button>
    );
};
