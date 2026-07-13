import { describe, it, expect } from 'vitest';
import { getCircleIntersection } from './geometry';

describe('getCircleIntersection', () => {
    it('intersects on the horizontal axis', () => {
        const p = getCircleIntersection(0, 0, 100, 0, 20);
        expect(p.x).toBeCloseTo(80);
        expect(p.y).toBeCloseTo(0);
    });

    it('intersects on the vertical axis', () => {
        const p = getCircleIntersection(0, 0, 0, 100, 30);
        expect(p.x).toBeCloseTo(0);
        expect(p.y).toBeCloseTo(70);
    });

    it('intersects on a 3-4-5 diagonal', () => {
        // distancia 50, radio 10 → el punto queda a 40 del origen sobre la misma dirección
        const p = getCircleIntersection(0, 0, 30, 40, 10);
        expect(p.x).toBeCloseTo(24);
        expect(p.y).toBeCloseTo(32);
    });

    it('returns the target center when nodes overlap (distance <= radius)', () => {
        expect(getCircleIntersection(0, 0, 5, 0, 20)).toEqual({ x: 5, y: 0 });
        expect(getCircleIntersection(10, 10, 10, 10, 20)).toEqual({ x: 10, y: 10 });
    });
});
