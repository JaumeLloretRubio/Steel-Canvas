import DOMPurify from 'dompurify';

/**
 * Sanitizers for content that can arrive from remote P2P peers (Yjs-synced
 * summaries, transferred files) before it touches dangerouslySetInnerHTML.
 * Works in WebView2 (desktop) and Android System WebView.
 */

/** Strip scripts, event handlers and foreignObject from SVG markup. */
export const sanitizeSvg = (svgStr: string): string =>
    DOMPurify.sanitize(svgStr, {
        USE_PROFILES: { svg: true, svgFilters: true },
        FORBID_TAGS: ['foreignObject'],
    });

/** Sanitize rendered HTML (e.g. marked output) — strips scripts, iframes, handlers. */
export const sanitizeHtml = (html: string): string =>
    DOMPurify.sanitize(html, {
        FORBID_TAGS: ['iframe', 'object', 'embed', 'form'],
    });

/**
 * Sanitiza un FRAGMENTO de SVG (contenido interno sin raíz <svg>, como los
 * trazos de los sketch). DOMPurify descarta elementos SVG fuera de un <svg>
 * raíz, así que se envuelve antes de sanitizar y se desenvuelve después.
 */
export const sanitizeSvgFragment = (fragment: string): string => {
    if (!fragment) return '';
    const clean = DOMPurify.sanitize(`<svg>${fragment}</svg>`, {
        USE_PROFILES: { svg: true, svgFilters: true },
        FORBID_TAGS: ['foreignObject'],
    });
    const match = clean.match(/^<svg[^>]*>([\s\S]*)<\/svg>\s*$/);
    return match ? match[1] : '';
};
