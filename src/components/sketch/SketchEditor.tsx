import React, { useState, useEffect, useRef, useCallback } from 'react';
import * as Y from 'yjs';
import { weldState } from '../../lib/weldNetwork';
import { useStore } from '../../store/useStore';
import { StrokeData } from '../../types';
import { SketchToolbar, SketchTool } from './SketchToolbar';
import { simplifyPath, hitTestStroke } from './sketchUtils';

const VIEWBOX_W = 800;
const VIEWBOX_H = 600;

interface SketchEditorProps {
    nodeId: string;
}

export const SketchEditor: React.FC<SketchEditorProps> = ({ nodeId }) => {
    const theme = useStore(state => state.theme);
    const isDark = theme === 'dark';

    // Tool state
    const [activeTool, setActiveTool] = useState<SketchTool>('pencil');
    const [activeColor, setActiveColor] = useState('#000000');
    const [activeStrokeWidth, setActiveStrokeWidth] = useState(4);

    // Strokes from Yjs
    const [strokes, setStrokes] = useState<StrokeData[]>([]);

    // Current in-progress stroke (local only, not yet committed)
    const [currentStroke, setCurrentStroke] = useState<StrokeData | null>(null);
    const isDrawing = useRef(false);
    const svgRef = useRef<SVGSVGElement>(null);

    // Yjs array and undo manager for this sketch
    const yStrokesRef = useRef<Y.Array<StrokeData>>(weldState.ydoc.getArray(`sketch-${nodeId}`));
    const undoManagerRef = useRef<Y.UndoManager>(
        new Y.UndoManager(yStrokesRef.current, { captureTimeout: 300 })
    );

    // Sync strokes from Yjs
    useEffect(() => {
        const yStrokes = weldState.ydoc.getArray<StrokeData>(`sketch-${nodeId}`);
        yStrokesRef.current = yStrokes;

        // Recreate undo manager for this sketch's array
        undoManagerRef.current = new Y.UndoManager(yStrokes, { captureTimeout: 300 });

        const syncStrokes = () => {
            setStrokes(yStrokes.toArray());
        };

        syncStrokes();
        yStrokes.observe(syncStrokes);

        return () => {
            yStrokes.unobserve(syncStrokes);
        };
    }, [nodeId]);

    // Convert screen coords to SVG viewBox coords using the SVG's own CTM
    const screenToSVG = useCallback((clientX: number, clientY: number): [number, number] => {
        const svg = svgRef.current;
        if (!svg) return [0, 0];

        const ctm = svg.getScreenCTM();
        if (ctm) {
            const point = svg.createSVGPoint();
            point.x = clientX;
            point.y = clientY;
            const svgPoint = point.matrixTransform(ctm.inverse());
            return [Math.round(svgPoint.x * 10) / 10, Math.round(svgPoint.y * 10) / 10];
        }

        // Fallback
        const rect = svg.getBoundingClientRect();
        const x = ((clientX - rect.left) / rect.width) * VIEWBOX_W;
        const y = ((clientY - rect.top) / rect.height) * VIEWBOX_H;
        return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
    }, []);

    const handlePointerDown = useCallback((e: React.PointerEvent) => {
        e.preventDefault();
        (e.target as Element).setPointerCapture(e.pointerId);
        isDrawing.current = true;

        const [x, y] = screenToSVG(e.clientX, e.clientY);

        if (activeTool === 'eraser') {
            // Immediately check for hit
            const yStrokes = yStrokesRef.current;
            for (let i = yStrokes.length - 1; i >= 0; i--) {
                const s = yStrokes.get(i);
                if (hitTestStroke(s, x, y)) {
                    yStrokes.delete(i, 1);
                    break;
                }
            }
            return;
        }

        const baseStroke: Partial<StrokeData> = {
            id: crypto.randomUUID(),
            color: activeColor,
            strokeWidth: activeStrokeWidth,
            timestamp: Date.now(),
        };

        switch (activeTool) {
            case 'pencil':
                setCurrentStroke({ ...baseStroke, type: 'path', points: [[x, y]] } as StrokeData);
                break;
            case 'line':
                setCurrentStroke({ ...baseStroke, type: 'line', points: [[x, y], [x, y]] } as StrokeData);
                break;
            case 'rect':
                setCurrentStroke({ ...baseStroke, type: 'rect', x, y, width: 0, height: 0 } as StrokeData);
                break;
            case 'circle':
                setCurrentStroke({ ...baseStroke, type: 'circle', x, y, width: 0, height: 0 } as StrokeData);
                break;
            case 'triangle':
                setCurrentStroke({ ...baseStroke, type: 'triangle', x, y, width: 0, height: 0 } as StrokeData);
                break;
        }
    }, [activeTool, activeColor, activeStrokeWidth, screenToSVG]);

    const handlePointerMove = useCallback((e: React.PointerEvent) => {
        if (!isDrawing.current) return;
        const [x, y] = screenToSVG(e.clientX, e.clientY);

        if (activeTool === 'eraser') {
            const yStrokes = yStrokesRef.current;
            for (let i = yStrokes.length - 1; i >= 0; i--) {
                const s = yStrokes.get(i);
                if (hitTestStroke(s, x, y)) {
                    yStrokes.delete(i, 1);
                    break;
                }
            }
            return;
        }

        setCurrentStroke(prev => {
            if (!prev) return prev;

            switch (prev.type) {
                case 'path':
                    return { ...prev, points: [...(prev.points || []), [x, y] as [number, number]] };
                case 'line':
                    return { ...prev, points: [prev.points![0], [x, y] as [number, number]] };
                case 'rect':
                case 'triangle': {
                    const startX = prev.x!;
                    const startY = prev.y!;
                    return {
                        ...prev,
                        x: Math.min(startX, x),
                        y: Math.min(startY, y),
                        width: Math.abs(x - startX),
                        height: Math.abs(y - startY),
                        // Store original start for continuous resize
                        _startX: (prev as any)._startX ?? startX,
                        _startY: (prev as any)._startY ?? startY,
                    } as any;
                }
                case 'circle': {
                    const startX = (prev as any)._startX ?? prev.x!;
                    const startY = (prev as any)._startY ?? prev.y!;
                    const w = x - startX;
                    const h = e.shiftKey ? (Math.sign(y - startY) * Math.abs(w)) : (y - startY);
                    return {
                        ...prev,
                        x: w < 0 ? startX + w : startX,
                        y: h < 0 ? startY + h : startY,
                        width: Math.abs(w),
                        height: Math.abs(h),
                        _startX: startX,
                        _startY: startY,
                    } as any;
                }
                default:
                    return prev;
            }
        });
    }, [activeTool, screenToSVG]);

    const handlePointerUp = useCallback(() => {
        if (!isDrawing.current) return;
        isDrawing.current = false;

        if (!currentStroke || activeTool === 'eraser') {
            setCurrentStroke(null);
            return;
        }

        let finalStroke = { ...currentStroke };

        // Clean internal tracking fields
        delete (finalStroke as any)._startX;
        delete (finalStroke as any)._startY;

        // Simplify pencil paths
        if (finalStroke.type === 'path' && finalStroke.points) {
            finalStroke.points = simplifyPath(finalStroke.points, 2);
            if (finalStroke.points.length < 2) {
                setCurrentStroke(null);
                return;
            }
        }

        // For shapes, ensure minimum size
        if (['rect', 'circle', 'triangle'].includes(finalStroke.type)) {
            if (Math.abs(finalStroke.width || 0) < 3 && Math.abs(finalStroke.height || 0) < 3) {
                setCurrentStroke(null);
                return;
            }
        }

        // Commit to Yjs
        yStrokesRef.current.push([finalStroke]);

        // Update node summary with SVG preview cache
        updateSketchPreview();

        setCurrentStroke(null);
    }, [currentStroke, activeTool]);

    const updateSketchPreview = useCallback(() => {
        // Cache a simplified SVG string in node.summary for preview rendering
        const allStrokes = yStrokesRef.current.toArray();
        const svgParts = allStrokes.slice(-20).map(s => strokeToSVGElement(s)).filter(Boolean);
        const svgStr = svgParts.join('');
        useStore.getState().updateNode(nodeId, { summary: svgStr });
    }, [nodeId]);

    const handleUndo = useCallback(() => {
        undoManagerRef.current.undo();
        updateSketchPreview();
    }, [updateSketchPreview]);

    const handleRedo = useCallback(() => {
        undoManagerRef.current.redo();
        updateSketchPreview();
    }, [updateSketchPreview]);

    // Keyboard shortcuts
    useEffect(() => {
        const handler = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
                e.preventDefault();
                handleUndo();
            }
            if ((e.ctrlKey || e.metaKey) && e.key === 'z' && e.shiftKey) {
                e.preventDefault();
                handleRedo();
            }
        };
        window.addEventListener('keydown', handler);
        return () => window.removeEventListener('keydown', handler);
    }, [handleUndo, handleRedo]);

    return (
        <div className="flex flex-col w-full h-full">
            <SketchToolbar
                activeTool={activeTool}
                activeColor={activeColor}
                activeStrokeWidth={activeStrokeWidth}
                onToolChange={setActiveTool}
                onColorChange={setActiveColor}
                onStrokeWidthChange={setActiveStrokeWidth}
                onUndo={handleUndo}
                onRedo={handleRedo}
            />
            <div className={`flex-1 overflow-hidden ${isDark ? 'bg-[#1e1e1e]' : 'bg-white'}`}>
                <svg
                    ref={svgRef}
                    viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`}
                    preserveAspectRatio="xMidYMid meet"
                    className="w-full h-full touch-none block"
                    style={{ cursor: 'crosshair' }}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                >
                    {/* Grid background */}
                    <defs>
                        <pattern id="sketch-grid" width="20" height="20" patternUnits="userSpaceOnUse">
                            <path d="M 20 0 L 0 0 0 20" fill="none" stroke={isDark ? '#2a2a2a' : '#f0f0f0'} strokeWidth="0.5" />
                        </pattern>
                    </defs>
                    <rect width={VIEWBOX_W} height={VIEWBOX_H} fill="url(#sketch-grid)" />

                    {/* Committed strokes */}
                    {strokes.map(s => (
                        <StrokeSVG key={s.id} stroke={s} />
                    ))}

                    {/* Current in-progress stroke */}
                    {currentStroke && <StrokeSVG stroke={currentStroke} opacity={0.7} />}
                </svg>
            </div>
        </div>
    );
};

// Pure SVG renderer for a single stroke
const StrokeSVG: React.FC<{ stroke: StrokeData; opacity?: number }> = React.memo(({ stroke, opacity = 1 }) => {
    const commonProps = {
        stroke: stroke.color,
        strokeWidth: stroke.strokeWidth,
        fill: 'none',
        strokeLinecap: 'round' as const,
        strokeLinejoin: 'round' as const,
        opacity,
    };

    switch (stroke.type) {
        case 'path': {
            if (!stroke.points || stroke.points.length < 2) return null;
            const d = stroke.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0]} ${p[1]}`).join(' ');
            return <path d={d} {...commonProps} />;
        }
        case 'line': {
            if (!stroke.points || stroke.points.length < 2) return null;
            return <line x1={stroke.points[0][0]} y1={stroke.points[0][1]} x2={stroke.points[1][0]} y2={stroke.points[1][1]} {...commonProps} />;
        }
        case 'rect':
            return <rect x={stroke.x} y={stroke.y} width={Math.abs(stroke.width || 0)} height={Math.abs(stroke.height || 0)} {...commonProps} />;
        case 'circle': {
            const rx = Math.abs(stroke.width || 0) / 2;
            const ry = Math.abs(stroke.height || 0) / 2;
            const cx = (stroke.x || 0) + (stroke.width || 0) / 2;
            const cy = (stroke.y || 0) + (stroke.height || 0) / 2;
            return <ellipse cx={cx} cy={cy} rx={rx} ry={ry} {...commonProps} />;
        }
        case 'triangle': {
            const { x = 0, y = 0, width = 0, height = 0 } = stroke;
            const points = `${x + width / 2},${y} ${x},${y + height} ${x + width},${y + height}`;
            return <polygon points={points} {...commonProps} />;
        }
        default:
            return null;
    }
});

// Helper to convert a stroke to an SVG element string (for node.summary cache)
const strokeToSVGElement = (stroke: StrokeData): string => {
    const style = `stroke="${stroke.color}" stroke-width="${stroke.strokeWidth}" fill="none" stroke-linecap="round" stroke-linejoin="round"`;

    switch (stroke.type) {
        case 'path': {
            if (!stroke.points || stroke.points.length < 2) return '';
            const d = stroke.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0]} ${p[1]}`).join(' ');
            return `<path d="${d}" ${style}/>`;
        }
        case 'line': {
            if (!stroke.points || stroke.points.length < 2) return '';
            return `<line x1="${stroke.points[0][0]}" y1="${stroke.points[0][1]}" x2="${stroke.points[1][0]}" y2="${stroke.points[1][1]}" ${style}/>`;
        }
        case 'rect':
            return `<rect x="${stroke.x}" y="${stroke.y}" width="${Math.abs(stroke.width || 0)}" height="${Math.abs(stroke.height || 0)}" ${style}/>`;
        case 'circle': {
            const rx = Math.abs(stroke.width || 0) / 2;
            const ry = Math.abs(stroke.height || 0) / 2;
            const cx = (stroke.x || 0) + (stroke.width || 0) / 2;
            const cy = (stroke.y || 0) + (stroke.height || 0) / 2;
            return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" ${style}/>`;
        }
        case 'triangle': {
            const { x = 0, y = 0, width = 0, height = 0 } = stroke;
            return `<polygon points="${x + width / 2},${y} ${x},${y + height} ${x + width},${y + height}" ${style}/>`;
        }
        default:
            return '';
    }
};
