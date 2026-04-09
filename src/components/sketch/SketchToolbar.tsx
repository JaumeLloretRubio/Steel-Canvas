import React from 'react';
import { Pencil, Minus, Square, Circle, Triangle, Eraser, Undo2, Redo2 } from 'lucide-react';
import { useStore } from '../../store/useStore';

export type SketchTool = 'pencil' | 'line' | 'rect' | 'circle' | 'triangle' | 'eraser';

const COLORS = [
    '#000000', '#ef4444', '#f97316', '#eab308',
    '#22c55e', '#3b82f6', '#a855f7', '#ffffff'
];

const STROKE_WIDTHS = [2, 4, 8] as const;

interface SketchToolbarProps {
    activeTool: SketchTool;
    activeColor: string;
    activeStrokeWidth: number;
    onToolChange: (tool: SketchTool) => void;
    onColorChange: (color: string) => void;
    onStrokeWidthChange: (width: number) => void;
    onUndo: () => void;
    onRedo: () => void;
}

export const SketchToolbar: React.FC<SketchToolbarProps> = ({
    activeTool, activeColor, activeStrokeWidth,
    onToolChange, onColorChange, onStrokeWidthChange,
    onUndo, onRedo
}) => {
    const theme = useStore(state => state.theme);
    const isDark = theme === 'dark';

    const tools: { id: SketchTool; icon: React.ReactNode; label: string }[] = [
        { id: 'pencil', icon: <Pencil className="w-4 h-4" />, label: 'Pencil' },
        { id: 'line', icon: <Minus className="w-4 h-4" />, label: 'Line' },
        { id: 'rect', icon: <Square className="w-4 h-4" />, label: 'Rectangle' },
        { id: 'circle', icon: <Circle className="w-4 h-4" />, label: 'Circle' },
        { id: 'triangle', icon: <Triangle className="w-4 h-4" />, label: 'Triangle' },
        { id: 'eraser', icon: <Eraser className="w-4 h-4" />, label: 'Eraser' },
    ];

    return (
        <div className={`flex items-center gap-3 px-4 py-2 select-none ${isDark ? 'bg-[#141414] border-b border-neutral-800' : 'bg-neutral-50 border-b border-neutral-200'}`}>
            {/* Tools */}
            <div className="flex gap-0.5">
                {tools.map(t => (
                    <button
                        key={t.id}
                        onClick={() => onToolChange(t.id)}
                        className={`p-1.5 rounded-lg transition-colors ${
                            activeTool === t.id
                                ? (isDark ? 'bg-blue-500/20 text-blue-400' : 'bg-blue-100 text-blue-600')
                                : (isDark ? 'text-neutral-400 hover:bg-neutral-800' : 'text-neutral-500 hover:bg-neutral-200')
                        }`}
                        title={t.label}
                    >
                        {t.icon}
                    </button>
                ))}
            </div>

            <div className={`w-px h-6 ${isDark ? 'bg-neutral-700' : 'bg-neutral-300'}`} />

            {/* Colors */}
            <div className="flex gap-1">
                {COLORS.map(c => (
                    <button
                        key={c}
                        onClick={() => onColorChange(c)}
                        className={`w-5 h-5 rounded-full border-2 transition-transform ${
                            activeColor === c ? 'scale-125 border-blue-500' : (isDark ? 'border-neutral-600' : 'border-neutral-300')
                        }`}
                        style={{ backgroundColor: c }}
                        title={c}
                    />
                ))}
            </div>

            <div className={`w-px h-6 ${isDark ? 'bg-neutral-700' : 'bg-neutral-300'}`} />

            {/* Stroke Width */}
            <div className="flex gap-1 items-center">
                {STROKE_WIDTHS.map(w => (
                    <button
                        key={w}
                        onClick={() => onStrokeWidthChange(w)}
                        className={`flex items-center justify-center w-7 h-7 rounded-lg transition-colors ${
                            activeStrokeWidth === w
                                ? (isDark ? 'bg-blue-500/20' : 'bg-blue-100')
                                : (isDark ? 'hover:bg-neutral-800' : 'hover:bg-neutral-200')
                        }`}
                        title={`${w}px`}
                    >
                        <div
                            className={`rounded-full ${isDark ? 'bg-neutral-300' : 'bg-neutral-700'}`}
                            style={{ width: `${w + 4}px`, height: `${w + 4}px` }}
                        />
                    </button>
                ))}
            </div>

            <div className="flex-1" />

            {/* Undo / Redo */}
            <div className="flex gap-0.5">
                <button
                    onClick={onUndo}
                    className={`p-1.5 rounded-lg transition-colors ${isDark ? 'text-neutral-400 hover:bg-neutral-800' : 'text-neutral-500 hover:bg-neutral-200'}`}
                    title="Undo (Ctrl+Z)"
                >
                    <Undo2 className="w-4 h-4" />
                </button>
                <button
                    onClick={onRedo}
                    className={`p-1.5 rounded-lg transition-colors ${isDark ? 'text-neutral-400 hover:bg-neutral-800' : 'text-neutral-500 hover:bg-neutral-200'}`}
                    title="Redo (Ctrl+Shift+Z)"
                >
                    <Redo2 className="w-4 h-4" />
                </button>
            </div>
        </div>
    );
};
