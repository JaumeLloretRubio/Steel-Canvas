import { describe, it, expect } from 'vitest';
import { sanitizeSvg, sanitizeHtml, sanitizeSvgFragment } from './sanitize';

describe('sanitizeSvg', () => {
    it('keeps legitimate SVG content', () => {
        const out = sanitizeSvg('<svg viewBox="0 0 10 10"><path d="M0 0L10 10" stroke="red"/></svg>');
        expect(out).toContain('<path');
        expect(out).toContain('stroke="red"');
    });

    it('strips script tags and event handlers', () => {
        const out = sanitizeSvg('<svg><script>alert(1)</script><rect onclick="alert(1)" width="5"/></svg>');
        expect(out).not.toContain('script');
        expect(out).not.toContain('onclick');
        expect(out).toContain('<rect');
    });

    it('strips foreignObject (HTML injection vector inside SVG)', () => {
        const out = sanitizeSvg('<svg><foreignObject><iframe src="https://evil"/></foreignObject></svg>');
        expect(out).not.toContain('foreignObject');
        expect(out).not.toContain('iframe');
    });
});

describe('sanitizeHtml', () => {
    it('keeps formatting, images and tables', () => {
        const out = sanitizeHtml('<h1>t</h1><table><tr><td>x</td></tr></table><img src="https://a/b.png"/>');
        expect(out).toContain('<h1>');
        expect(out).toContain('<table>');
        expect(out).toContain('<img');
    });

    it('strips iframe, object, embed, form and inline handlers', () => {
        const out = sanitizeHtml('<iframe src="x"></iframe><object/><embed/><form></form><a href="#" onclick="x()">a</a>');
        for (const tag of ['iframe', 'object', 'embed', 'form', 'onclick']) {
            expect(out).not.toContain(tag);
        }
        expect(out).toContain('<a');
    });

    it('strips javascript: URLs', () => {
        const out = sanitizeHtml('<a href="javascript:alert(1)">x</a>');
        expect(out).not.toContain('javascript:');
    });
});

describe('sanitizeSvgFragment', () => {
    it('returns the inner content without the wrapper svg', () => {
        const out = sanitizeSvgFragment('<path d="M0 0L5 5"/><circle r="3"/>');
        expect(out).toContain('<path');
        expect(out).toContain('<circle');
        expect(out).not.toMatch(/^<svg/);
    });

    it('sanitizes the fragment content', () => {
        const out = sanitizeSvgFragment('<rect onload="alert(1)" width="2"/><script>x</script>');
        expect(out).toContain('<rect');
        expect(out).not.toContain('onload');
        expect(out).not.toContain('script');
    });

    it('returns empty string for empty input', () => {
        expect(sanitizeSvgFragment('')).toBe('');
    });
});
