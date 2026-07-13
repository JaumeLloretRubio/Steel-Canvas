import { invoke, convertFileSrc } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { writeFile, writeTextFile } from '@tauri-apps/plugin-fs';
import { Node } from '../types';
import { sanitizeHtml, sanitizeSvg } from './sanitize';
import { getNodeBlocks, blocksAreEmpty, blocksToExportHtml, blocksToExportMarkdown } from './notesExport';

// Exportados solo para tests unitarios
export const escapeHtml = (str: string): string =>
    str.replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');

/** Texto plano/markdown ligero → HTML simple para el PDF (escapado primero). */
export const plainTextToHtml = (text: string): string =>
    escapeHtml(text)
        .replace(/^## (.*$)/gim, '<h2>$1</h2>')
        .replace(/^# (.*$)/gim, '<h1>$1</h1>')
        .replace(/\n\n/g, '<br/>')
        .replace(/---/g, '<hr/>');

/** URL del asset protocol de Tauri → ruta de fichero local, o null. */
export const assetUrlToPath = (src: string): string | null => {
    try {
        const u = new URL(src);
        // Windows: http(s)://asset.localhost/<ruta-codificada>
        if (u.hostname === 'asset.localhost') return decodeURIComponent(u.pathname.replace(/^\//, ''));
        // macOS/Linux: asset://localhost/<ruta>
        if (u.protocol === 'asset:') return decodeURIComponent(u.pathname.replace(/^\/\/localhost\//, '').replace(/^\//, ''));
        if (u.protocol === 'file:') return decodeURIComponent(u.pathname.replace(/^\//, ''));
    } catch { /* no es URL */ }
    return null;
};

const MIME_BY_EXT: Record<string, string> = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon', bmp: 'image/bmp',
};

/**
 * html2canvas no puede pintar imágenes cross-origin sin CORS: las imágenes
 * locales (asset protocol) se incrustan como data URLs antes de generar el PDF.
 */
const inlineLocalImages = async (container: HTMLElement) => {
    const imgs = Array.from(container.querySelectorAll('img'));
    for (const img of imgs) {
        const path = assetUrlToPath(img.getAttribute('src') || '');
        if (!path) continue;
        try {
            const base64: string = await invoke('load_file_binary', { path });
            const ext = (path.split('.').pop() || '').toLowerCase();
            img.src = `data:${MIME_BY_EXT[ext] || 'image/png'};base64,${base64}`;
        } catch (e) {
            console.warn('Could not inline image for PDF export:', path, e);
            img.remove();
        }
    }
};

const isMediaType = (type: string) =>
    /^(png|jpg|jpeg|gif|svg|webp|ico|mp4|webm|ogg)$/i.test(type);

const isImageType = (type: string) =>
    /^(png|jpg|jpeg|gif|svg|webp|ico|bmp)$/i.test(type);

export const exportNodes = async (nodesToExport: Node[], format: 'txt' | 'md' | 'pdf') => {
    try {
        let compiledContent = "";          // txt / md
        const htmlParts: string[] = [];    // pdf (HTML directo, ya sanitizado)

        for (const node of nodesToExport) {
            const heading = `<h1>${escapeHtml(node.name)}</h1>`;

            // Sketch nodes: embed as SVG
            if (node.type === 'sketch') {
                const svgStr = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" width="800" height="600">\n${node.summary || ''}\n</svg>`;
                if (format === 'md') {
                    compiledContent += `# ${node.name}\n\n\`\`\`svg\n${svgStr}\n\`\`\`\n\n---\n\n`;
                } else if (format === 'pdf') {
                    // El SVG se incrusta inline (html2canvas lo rasteriza)
                    htmlParts.push(`${heading}<div class="sketch">${sanitizeSvg(svgStr)}</div>`);
                } else {
                    compiledContent += `=== ${node.name} ===\n\n${svgStr}\n\n\n`;
                }
                continue;
            }

            // If it's a file, fetch actual content from Rust
            if (node.filePath) {
                const normalizedType = node.type.toLowerCase().replace(/^\./, '');

                if (isMediaType(normalizedType)) {
                    if (format === 'md') {
                        compiledContent += `# ${node.name}\n\n![${node.name}](file://${node.filePath})\n\n---\n\n`;
                    } else if (format === 'pdf') {
                        if (isImageType(normalizedType)) {
                            // convertFileSrc para que inlineLocalImages la incruste en base64
                            htmlParts.push(`${heading}<img src="${escapeHtml(convertFileSrc(node.filePath))}" alt="${escapeHtml(node.name)}"/>`);
                        } else {
                            htmlParts.push(`${heading}<p><em>[Media file: ${escapeHtml(node.filePath)}]</em></p>`);
                        }
                    } else {
                        compiledContent += `# ${node.name}\n\n[Media File: ${node.filePath}]\n\n---\n\n`;
                    }
                    continue;
                }

                if (normalizedType === 'web') {
                    if (format === 'pdf') {
                        htmlParts.push(`${heading}<p><a href="${escapeHtml(node.filePath)}">${escapeHtml(node.filePath)}</a></p>`);
                    } else {
                        compiledContent += `# ${node.name}\n\n[Web Link: ${node.filePath}]\n\n---\n\n`;
                    }
                    continue;
                }

                let fileContent: string;
                try {
                    fileContent = await invoke('load_file', { path: node.filePath });
                } catch (e) {
                    console.error("Failed to read file during export", e);
                    fileContent = `[Error reading file: ${node.filePath}]`;
                }
                if (format === 'md') {
                    compiledContent += `# ${node.name}\n\n${fileContent}\n\n---\n\n`;
                } else if (format === 'pdf') {
                    htmlParts.push(`${heading}<pre>${escapeHtml(fileContent)}</pre>`);
                } else {
                    compiledContent += `=== ${node.name} ===\n\n${fileContent}\n\n\n`;
                }
                continue;
            }

            // Nodos de texto con editor de bloques: el contenido real (imágenes,
            // tablas, headings, listas...) vive en el Y.XmlFragment, no en summary
            try {
                const blocks = await getNodeBlocks(node.id);
                if (blocks && !blocksAreEmpty(blocks)) {
                    if (format === 'pdf') {
                        const html = await blocksToExportHtml(blocks);
                        htmlParts.push(`${heading}${sanitizeHtml(html)}`);
                    } else {
                        const md = await blocksToExportMarkdown(blocks);
                        if (format === 'md') {
                            compiledContent += `# ${node.name}\n\n${md}\n\n---\n\n`;
                        } else {
                            compiledContent += `=== ${node.name} ===\n\n${md}\n\n\n`;
                        }
                    }
                    continue;
                }
            } catch (e) {
                console.error("Block export failed, falling back to summary", e);
            }

            // Fallback: summary plano
            const nodeContent = node.summary || "";
            if (format === 'md') {
                compiledContent += `# ${node.name}\n\n${nodeContent}\n\n---\n\n`;
            } else if (format === 'pdf') {
                htmlParts.push(`${heading}<p>${plainTextToHtml(nodeContent)}</p>`);
            } else {
                compiledContent += `=== ${node.name} ===\n\n${nodeContent}\n\n\n`;
            }
        }

        const extension = format === 'txt' ? 'txt' : (format === 'md' ? 'md' : 'pdf');

        const filePath = await save({
            filters: [{
                name: 'Export Format',
                extensions: [extension]
            }],
            defaultPath: `Steel_Export.${extension}`
        });

        if (!filePath) return; // User cancelled

        if (format === 'txt' || format === 'md') {
            await writeTextFile(filePath, compiledContent);
            console.log("Successfully exported to", filePath);
        } else if (format === 'pdf') {
            const container = document.createElement('div');
            container.innerHTML = `
                <style>
                    .steel-pdf-root { font-family: sans-serif; padding: 40px; color: #000; background: #fff; font-size: 14px; line-height: 1.5; }
                    .steel-pdf-root h1 { font-size: 22px; margin: 18px 0 8px; }
                    .steel-pdf-root h2 { font-size: 18px; margin: 14px 0 6px; }
                    .steel-pdf-root h3 { font-size: 16px; margin: 12px 0 6px; }
                    .steel-pdf-root p { margin: 6px 0; }
                    .steel-pdf-root img { max-width: 100%; }
                    .steel-pdf-root table { border-collapse: collapse; width: 100%; margin: 8px 0; }
                    .steel-pdf-root th, .steel-pdf-root td { border: 1px solid #999; padding: 4px 8px; text-align: left; vertical-align: top; }
                    .steel-pdf-root pre { background: #f2f2f2; padding: 10px; border-radius: 4px; white-space: pre-wrap; word-break: break-word; font-size: 12px; font-family: ui-monospace, monospace; }
                    .steel-pdf-root code { background: #f2f2f2; padding: 1px 4px; border-radius: 3px; font-size: 12px; font-family: ui-monospace, monospace; }
                    .steel-pdf-root blockquote { border-left: 3px solid #ccc; margin: 8px 0; padding-left: 12px; color: #444; }
                    .steel-pdf-root ul, .steel-pdf-root ol { margin: 6px 0; padding-left: 24px; }
                    .steel-pdf-root hr { border: none; border-top: 1px solid #ccc; margin: 16px 0; }
                    .steel-pdf-root .sketch svg { max-width: 100%; height: auto; }
                </style>
                <div class="steel-pdf-root">
                    ${htmlParts.join('<hr/>')}
                </div>
            `;

            // Imágenes locales → data URLs (html2canvas no carga asset:// sin CORS)
            await inlineLocalImages(container);

            const opt = {
                margin: 0.5,
                filename: 'export.pdf',
                image: { type: 'jpeg' as const, quality: 0.98 },
                html2canvas: { scale: 2, useCORS: true },
                jsPDF: { unit: 'in', format: 'letter', orientation: 'portrait' as const }
            };

            // Generate binary PDF
            // @ts-ignore - dynamic import for code splitting
            const html2pdf = (await import('html2pdf.js')).default;
            const pdfData = await html2pdf().set(opt).from(container).outputPdf('arraybuffer');

            // Save binary silently bypassing system print dialog
            await writeFile(filePath, new Uint8Array(pdfData));
            console.log("Successfully exported PDF to", filePath);
        }
    } catch (err: any) {
        console.error("Export failed:", err);
        alert(`Export failed. Details: ${err?.message || err}`);
    }
};
