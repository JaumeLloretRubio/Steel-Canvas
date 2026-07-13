import { useMemo, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '../../store/useStore';
import { buildNotesTree, FolderTreeItem } from '../../lib/notesTree';
import { nodeColorHex, nodeTypeIcon } from './shared';
import { Node } from '../../types';
import { isMobile } from '../../lib/platform';
import { ChevronRight, ChevronDown, Folder as FolderIcon, FolderOpen, Search, PanelLeftClose } from 'lucide-react';

interface NotesSidebarProps {
    onHide: () => void;
}

const SIDEBAR_WIDTH_KEY = 'steel-notes-sidebar-width';
const SIDEBAR_DEFAULT_WIDTH = 260;
const clampSidebarWidth = (w: number) => Math.max(180, Math.min(520, w));

const NodeRow = ({ node, depth }: { node: Node; depth: number }) => {
    const notesPageId = useStore((s) => s.notesPageId);
    const setNotesPageId = useStore((s) => s.setNotesPageId);
    const theme = useStore((s) => s.theme);
    const Icon = nodeTypeIcon(node.type);
    const isActive = notesPageId === node.id;
    const accent = nodeColorHex(node);

    return (
        <button
            onClick={() => setNotesPageId(node.id)}
            className={`w-full flex items-center gap-2 px-2 py-1 rounded-md text-left text-sm truncate transition-colors
                ${isActive
                    ? (theme === 'dark' ? 'bg-neutral-800 text-white' : 'bg-neutral-200 text-black')
                    : (theme === 'dark' ? 'text-neutral-400 hover:bg-neutral-800/60 hover:text-neutral-200' : 'text-neutral-600 hover:bg-neutral-100 hover:text-black')}`}
            style={{ paddingLeft: `${depth * 14 + 8}px` }}
            title={node.name}
        >
            <Icon className="w-3.5 h-3.5 shrink-0" style={accent ? { color: accent } : undefined} />
            <span className="truncate">{node.name || 'Unnamed'}</span>
        </button>
    );
};

const FolderSection = ({ item, depth, collapsed, toggle }: {
    item: FolderTreeItem;
    depth: number;
    collapsed: Set<string>;
    toggle: (id: string) => void;
}) => {
    const theme = useStore((s) => s.theme);
    const isCollapsed = collapsed.has(item.folder.id);
    const accent = item.folder.color ? nodeColorHex(item.folder) : undefined;
    const FIcon = isCollapsed ? FolderIcon : FolderOpen;

    return (
        <div>
            <button
                onClick={() => toggle(item.folder.id)}
                className={`w-full flex items-center gap-1.5 px-2 py-1 rounded-md text-left text-sm font-medium transition-colors
                    ${theme === 'dark' ? 'text-neutral-300 hover:bg-neutral-800/60' : 'text-neutral-700 hover:bg-neutral-100'}`}
                style={{ paddingLeft: `${depth * 14 + 4}px` }}
                title={item.folder.name}
            >
                {isCollapsed
                    ? <ChevronRight className="w-3 h-3 shrink-0 opacity-50" />
                    : <ChevronDown className="w-3 h-3 shrink-0 opacity-50" />}
                <FIcon className="w-3.5 h-3.5 shrink-0" style={accent ? { color: accent } : undefined} />
                <span className="truncate">{item.folder.name || 'Unnamed folder'}</span>
                <span className={`ml-auto text-[10px] tabular-nums ${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>
                    {item.nodes.length}
                </span>
            </button>
            {!isCollapsed && (
                <div>
                    {item.children.map(child => (
                        <FolderSection key={child.folder.id} item={child} depth={depth + 1} collapsed={collapsed} toggle={toggle} />
                    ))}
                    {item.nodes.map(node => (
                        <NodeRow key={node.id} node={node} depth={depth + 1} />
                    ))}
                </div>
            )}
        </div>
    );
};

export const NotesSidebar = ({ onHide }: NotesSidebarProps) => {
    const { nodes, edges, folders, theme, activeTagFilter } = useStore(useShallow((s) => ({
        nodes: s.nodes,
        edges: s.edges,
        folders: s.folders,
        theme: s.theme,
        activeTagFilter: s.activeTagFilter,
    })));
    const [query, setQuery] = useState('');
    const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

    // Ancho configurable por el usuario (resize manual), persistido entre sesiones
    const [width, setWidth] = useState(() => {
        const stored = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
        return Number.isFinite(stored) && stored > 0 ? clampSidebarWidth(stored) : SIDEBAR_DEFAULT_WIDTH;
    });
    const widthRef = useRef(width);
    widthRef.current = width;
    const isResizing = useRef(false);

    const toggle = (id: string) => {
        setCollapsed(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const visibleNodes = useMemo(() => {
        let list = nodes;
        if (activeTagFilter) {
            list = list.filter(n => n.tags?.some(t => t.toLowerCase() === activeTagFilter));
        }
        return list;
    }, [nodes, activeTagFilter]);

    const tree = useMemo(() => buildNotesTree(visibleNodes, edges, folders), [visibleNodes, edges, folders]);

    const q = query.trim().toLowerCase();
    const searchResults = q
        ? visibleNodes.filter(n => (n.name || '').toLowerCase().includes(q)).sort((a, b) => (a.name || '').localeCompare(b.name || ''))
        : null;

    return (
        <aside
            className={`h-full shrink-0 flex flex-col border-r select-none relative
            ${theme === 'dark' ? 'bg-[#121212] border-neutral-800' : 'bg-neutral-50 border-neutral-200'}`}
            style={{ width: isMobile() ? SIDEBAR_DEFAULT_WIDTH : width }}
        >
            {/* Header — desplazado bajo los botones flotantes de App (Home/vista, ~46px de alto) */}
            <div
                className="flex items-center gap-2 px-3 pt-3 pb-2"
                style={{
                    paddingTop: isMobile()
                        ? 'calc(max(env(safe-area-inset-top, 0px), 28px) + 44px)'
                        : '56px'
                }}
            >
                <span className={`text-xs font-bold tracking-widest uppercase ${theme === 'dark' ? 'text-neutral-500' : 'text-neutral-400'}`}>
                    Pages
                </span>
                <button
                    onClick={onHide}
                    title="Hide sidebar"
                    aria-label="Hide sidebar"
                    className={`ml-auto p-1 rounded-md transition-colors ${theme === 'dark' ? 'text-neutral-500 hover:text-white hover:bg-neutral-800' : 'text-neutral-400 hover:text-black hover:bg-neutral-200'}`}
                >
                    <PanelLeftClose className="w-4 h-4" />
                </button>
            </div>

            {/* Search */}
            <div className="px-3 pb-2">
                <div className={`flex items-center gap-2 px-2 py-1.5 rounded-md border
                    ${theme === 'dark' ? 'bg-[#0f0f0f] border-neutral-800' : 'bg-white border-neutral-200'}`}>
                    <Search className={`w-3.5 h-3.5 shrink-0 ${theme === 'dark' ? 'text-neutral-500' : 'text-neutral-400'}`} />
                    <input
                        value={query}
                        onChange={e => setQuery(e.target.value)}
                        placeholder="Search pages…"
                        aria-label="Search pages"
                        className={`w-full bg-transparent outline-none text-sm ${theme === 'dark' ? 'text-neutral-200 placeholder-neutral-500' : 'text-neutral-800 placeholder-neutral-500'}`}
                    />
                </div>
            </div>

            {/* Tree / search results */}
            <div className={`flex-1 overflow-y-auto px-2 pb-4 ${theme === 'light' ? 'light-scrollbar' : ''}`}>
                {searchResults ? (
                    searchResults.length > 0 ? (
                        searchResults.map(node => <NodeRow key={node.id} node={node} depth={0} />)
                    ) : (
                        <div className={`px-2 py-4 text-xs ${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>No matches</div>
                    )
                ) : (
                    <>
                        {tree.roots.map(item => (
                            <FolderSection key={item.folder.id} item={item} depth={0} collapsed={collapsed} toggle={toggle} />
                        ))}
                        {tree.looseNodes.length > 0 && (
                            <div className="mt-2">
                                {tree.roots.length > 0 && (
                                    <div className={`px-2 pb-1 text-[10px] font-bold tracking-widest uppercase ${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>
                                        No folder
                                    </div>
                                )}
                                {tree.looseNodes.map(node => <NodeRow key={node.id} node={node} depth={0} />)}
                            </div>
                        )}
                        {tree.roots.length === 0 && tree.looseNodes.length === 0 && (
                            <div className={`px-2 py-4 text-xs ${theme === 'dark' ? 'text-neutral-400' : 'text-neutral-500'}`}>
                                Empty canvas — create nodes in graph view or with /node
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* Resize handle — drag to adjust sidebar width (desktop only) */}
            {!isMobile() && (
                <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label="Resize sidebar"
                    onPointerDown={(e) => {
                        e.preventDefault();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        isResizing.current = true;
                    }}
                    onPointerMove={(e) => {
                        if (!isResizing.current) return;
                        // La barra arranca en x=0, así que clientX es directamente el ancho
                        setWidth(clampSidebarWidth(e.clientX));
                    }}
                    onPointerUp={(e) => {
                        if (!isResizing.current) return;
                        isResizing.current = false;
                        e.currentTarget.releasePointerCapture(e.pointerId);
                        localStorage.setItem(SIDEBAR_WIDTH_KEY, String(widthRef.current));
                    }}
                    className="absolute inset-y-0 -right-[3px] w-1.5 cursor-col-resize z-10 transition-colors hover:bg-blue-500/40 active:bg-blue-500/60"
                />
            )}
        </aside>
    );
};
