import { StrokeData } from '../../types';

/**
 * Douglas-Peucker path simplification.
 * Reduces point count while preserving shape — keeps CRDT size manageable.
 */
export const simplifyPath = (points: [number, number][], tolerance = 2): [number, number][] => {
    if (points.length <= 2) return points;

    let maxDist = 0;
    let maxIndex = 0;
    const start = points[0];
    const end = points[points.length - 1];

    for (let i = 1; i < points.length - 1; i++) {
        const dist = perpendicularDistance(points[i], start, end);
        if (dist > maxDist) {
            maxDist = dist;
            maxIndex = i;
        }
    }

    if (maxDist > tolerance) {
        const left = simplifyPath(points.slice(0, maxIndex + 1), tolerance);
        const right = simplifyPath(points.slice(maxIndex), tolerance);
        return [...left.slice(0, -1), ...right];
    }

    return [start, end];
};

const perpendicularDistance = (
    point: [number, number],
    lineStart: [number, number],
    lineEnd: [number, number]
): number => {
    const [x, y] = point;
    const [x1, y1] = lineStart;
    const [x2, y2] = lineEnd;

    const dx = x2 - x1;
    const dy = y2 - y1;
    const lenSq = dx * dx + dy * dy;

    if (lenSq === 0) return Math.sqrt((x - x1) ** 2 + (y - y1) ** 2);

    const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / lenSq));
    const projX = x1 + t * dx;
    const projY = y1 + t * dy;

    return Math.sqrt((x - projX) ** 2 + (y - projY) ** 2);
};

/**
 * Render a StrokeData to an SVG element string (for preview caching).
 */
export const renderStrokeToSVGString = (stroke: StrokeData): string => {
    const style = `stroke="${stroke.color}" stroke-width="${stroke.strokeWidth}" fill="none" stroke-linecap="round" stroke-linejoin="round"`;

    switch (stroke.type) {
        case 'path': {
            if (!stroke.points || stroke.points.length < 2) return '';
            const d = stroke.points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p[0]} ${p[1]}`).join(' ');
            return `<path d="${d}" ${style} />`;
        }
        case 'line': {
            if (!stroke.points || stroke.points.length < 2) return '';
            const [p1, p2] = stroke.points;
            return `<line x1="${p1[0]}" y1="${p1[1]}" x2="${p2[0]}" y2="${p2[1]}" ${style} />`;
        }
        case 'rect': {
            const { x = 0, y = 0, width = 0, height = 0 } = stroke;
            return `<rect x="${x}" y="${y}" width="${Math.abs(width)}" height="${Math.abs(height)}" ${style} />`;
        }
        case 'circle': {
            const { x = 0, y = 0, width = 0, height = 0 } = stroke;
            const rx = Math.abs(width) / 2;
            const ry = Math.abs(height) / 2;
            const cx = x + width / 2;
            const cy = y + height / 2;
            return `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" ${style} />`;
        }
        case 'triangle': {
            const { x = 0, y = 0, width = 0, height = 0 } = stroke;
            const topX = x + width / 2;
            const topY = y;
            const blX = x;
            const blY = y + height;
            const brX = x + width;
            const brY = y + height;
            return `<polygon points="${topX},${topY} ${blX},${blY} ${brX},${brY}" ${style} />`;
        }
        default:
            return '';
    }
};

/**
 * Hit-test: check if a cursor position intersects a stroke's bounding box.
 */
export const hitTestStroke = (stroke: StrokeData, cx: number, cy: number, radius = 10): boolean => {
    const bbox = getStrokeBBox(stroke);
    if (!bbox) return false;

    // Expand bbox by stroke width + cursor radius
    const expand = stroke.strokeWidth / 2 + radius;
    return (
        cx >= bbox.minX - expand &&
        cx <= bbox.maxX + expand &&
        cy >= bbox.minY - expand &&
        cy <= bbox.maxY + expand
    );
};

const getStrokeBBox = (stroke: StrokeData): { minX: number; minY: number; maxX: number; maxY: number } | null => {
    switch (stroke.type) {
        case 'path':
        case 'line': {
            if (!stroke.points || stroke.points.length === 0) return null;
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const [x, y] of stroke.points) {
                if (x < minX) minX = x;
                if (y < minY) minY = y;
                if (x > maxX) maxX = x;
                if (y > maxY) maxY = y;
            }
            return { minX, minY, maxX, maxY };
        }
        case 'rect':
        case 'circle':
        case 'triangle': {
            const x = stroke.x ?? 0;
            const y = stroke.y ?? 0;
            const w = stroke.width ?? 0;
            const h = stroke.height ?? 0;
            return {
                minX: Math.min(x, x + w),
                minY: Math.min(y, y + h),
                maxX: Math.max(x, x + w),
                maxY: Math.max(y, y + h)
            };
        }
        default:
            return null;
    }
};
