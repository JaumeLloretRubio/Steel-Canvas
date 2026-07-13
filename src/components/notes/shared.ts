import {
    FileText, Globe, TerminalSquare, PenTool, Image, Video, Music,
    FileCode, Box, File, StickyNote, LucideIcon
} from 'lucide-react';
import { Node } from '../../types';

/** Node accent colors — same palette used across the canvas UI */
export const NODE_COLOR_HEX: Record<string, string> = {
    red: '#ef4444',
    orange: '#f97316',
    emerald: '#10b981',
    cyan: '#06b6d4',
    blue: '#3b82f6',
    purple: '#a855f7',
};

export const nodeColorHex = (node: Pick<Node, 'color'>): string | undefined =>
    node.color ? NODE_COLOR_HEX[node.color] : undefined;

export const nodeTypeIcon = (type: string): LucideIcon => {
    const t = (type || '').toLowerCase().replace(/^\./, '');
    if (t === 'web') return Globe;
    if (t === 'terminal') return TerminalSquare;
    if (t === 'sketch') return PenTool;
    if (/^(png|jpg|jpeg|gif|webp|ico|svg)$/.test(t)) return Image;
    if (/^(mp4|webm)$/.test(t)) return Video;
    if (/^(mp3|wav|flac|ogg|aac|m4a)$/.test(t)) return Music;
    if (/^(ts|js|json|rs|py|c|cpp|cs|go|rb|java|css|html)$/.test(t)) return FileCode;
    if (/^(obj|stl|fbx|glb|gltf)$/.test(t)) return Box;
    if (t === 'pdf') return File;
    if (t === 'md' || t === 'text' || t === 'note') return FileText;
    return StickyNote;
};
