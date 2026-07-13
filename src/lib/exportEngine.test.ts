import { describe, it, expect, vi } from 'vitest';

// Cortar la cadena notesExport → notesDoc → weldNetwork (runtime P2P)
vi.mock('./notesExport', () => ({
    getNodeBlocks: vi.fn(),
    blocksAreEmpty: vi.fn(),
    blocksToExportHtml: vi.fn(),
    blocksToExportMarkdown: vi.fn(),
}));

import { escapeHtml, plainTextToHtml, assetUrlToPath } from './exportEngine';

describe('escapeHtml', () => {
    it('escapes all HTML-sensitive characters', () => {
        expect(escapeHtml(`<img src="x" onerror='y'> & fin`))
            .toBe('&lt;img src=&quot;x&quot; onerror=&#039;y&#039;&gt; &amp; fin');
    });

    it('leaves plain text untouched', () => {
        expect(escapeHtml('hola mundo 123')).toBe('hola mundo 123');
    });
});

describe('plainTextToHtml', () => {
    it('escapes first, then converts simple markdown', () => {
        const out = plainTextToHtml('# Titulo\n\n<script>x</script>');
        expect(out).toContain('<h1>Titulo</h1>');
        expect(out).toContain('&lt;script&gt;');
        expect(out).not.toContain('<script>');
    });

    it('converts ## headings, paragraph breaks and rules', () => {
        const out = plainTextToHtml('## Sub\n\ntexto\n\n---');
        expect(out).toContain('<h2>Sub</h2>');
        expect(out).toContain('<br/>');
        expect(out).toContain('<hr/>');
    });
});

describe('assetUrlToPath', () => {
    it('decodes Windows asset.localhost URLs', () => {
        expect(assetUrlToPath('http://asset.localhost/J%3A%5Cimgs%5Cfoto.png')).toBe('J:\\imgs\\foto.png');
        expect(assetUrlToPath('https://asset.localhost/C%3A%2Fa%2Fb.jpg')).toBe('C:/a/b.jpg');
    });

    it('decodes asset: protocol URLs (macOS/Linux)', () => {
        expect(assetUrlToPath('asset://localhost/home/u/pic.png')).toBe('home/u/pic.png');
    });

    it('returns null for remote and invalid URLs', () => {
        expect(assetUrlToPath('https://example.com/a.png')).toBeNull();
        expect(assetUrlToPath('not a url')).toBeNull();
        expect(assetUrlToPath('')).toBeNull();
    });
});
