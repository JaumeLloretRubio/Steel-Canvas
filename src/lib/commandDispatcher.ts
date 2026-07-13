import { invoke } from '@tauri-apps/api/core';
import { useStore } from '../store/useStore';
import { saveStateToFile, loadStateFromFile, newCanvas } from './persistence';
import { startWeld, stopWeld, testWeldConnectivity } from './weldNetwork';
import { exportNodes } from './exportEngine';
import { isMobile } from './platform';

const HELP_COMMANDS: { name: string; description: string; args: string; desktopOnly?: boolean }[] = [
    { name: '/node', description: 'Create a new node', args: '[name] [x] [y]' },
    { name: '/link', description: 'Link two nodes', args: '[source_id] [target_id]' },
    { name: '/delete', description: 'Delete a node or edge', args: '[id]' },
    { name: '/clear', description: 'Clear the entire graph', args: '' },
    { name: '/edit', description: 'Edit node name', args: '[id] [new_name...]' },
    { name: '/folder', description: 'Create a folder', args: '[name] [x] [y] [w] [h]' },
    { name: '/save', description: 'Save the workspace to disk', args: '' },
    { name: '/load', description: 'Load a workspace from disk', args: '' },
    { name: '/new', description: 'Reset to a blank unsaved canvas', args: '' },
    { name: '/menu', description: 'Save and return to the canvas library', args: '' },
    { name: '/term', description: 'Create a fully native terminal node', args: '[name] [x] [y]', desktopOnly: true },
    { name: '/sketch', description: 'Create a sketch (drawing) node', args: '[name] [x] [y]' },
    { name: '/weld', description: 'Connect directly to a P2P Multiplayer Swarm', args: '[start|cut|join|test] [id?]' },
    { name: '/mcp', description: 'Expose this canvas as an MCP server for an AI agent', args: '[start|stop|status|auto on|off]', desktopOnly: true },
    { name: '/anim', description: 'Toggle edge animations globally', args: '[on|off]' },
    { name: '/autosave', description: 'Set autosave interval (0 = off)', args: '[seconds]' },
    { name: '/config', description: 'Configure system settings (eg: weld url)', args: '[module] [value]' },
    { name: '/register', description: 'Save your Official License Key', args: '[jwt_token]' },
    { name: '/update', description: 'Check for Official OTA Updates', args: '', desktopOnly: true },
    { name: '/autoupdate', description: 'Toggle automatic update checks on startup', args: '[on|off]' },
    { name: '/tag', description: 'Filter canvas by tag (reset to clear)', args: '[tagname|reset]' },
    { name: '/grid', description: 'Toggle grid snapping for node movement', args: '[on|off]' },
    { name: '/view', description: 'Switch between graph canvas and note-style pages', args: '[note|graph|toggle]' },
    { name: '/help', description: 'Show all available commands', args: '[pdf|md|txt]' },
    { name: '/changelog', description: 'Show what changed since the last release', args: '[pdf|md|txt]' },
];

const CHANGELOG_TEXT = `# What's New

Everything added since the last public release.

## Notes View

A second, document-style way to browse the same graph — toggle with \`/view [note|graph|toggle]\`.

- Sidebar with a page tree: folders (by spatial membership and folder-to-folder links), search, per-folder collapse, resizable width (persisted between sessions), drawer mode on mobile.
- Per-node page: inline-editable title, type/tag/file-path badges, a connections panel (the graph's edges), and a full block editor.
- Collaborative block editor (BlockNote over Yjs): rich text, headings, lists, tables, images, video, audio. Content lives in the shared Yjs document, so it syncs over Weld and autosaves into the \`.steel\` file. Remote cursors match canvas colors.
- Two-way \`@node\` mentions: mentioning a node creates the graph edge; deleting the mention removes it.
- Steel-specific blocks: code snippet (from a local file, with line range + syntax highlight), file reference, and 3D model viewer (obj/stl/fbx/glb/gltf).
- OS drag & drop straight into a note: each dropped file becomes its matching block type.

## MCP Server (canvas as an agent tool)

Steel can expose the open canvas as a local MCP server so an external agent (Claude Code, Claude Desktop) can drive it. Controlled with \`/mcp [start|stop|status|auto on|off]\`.

- Local JSON-RPC server (axum) on \`127.0.0.1:4123\`, guarded by a random token in the URL.
- 17 tools: list/create/update/delete nodes, folders and edges; link and create files; read files (text and binary); create SVG nodes.
- Notes tools: \`get_note_content\` returns the full block document as markdown (not just the summary preview); \`set_note_content\` / \`append_to_note\` write markdown that becomes real blocks, live-synced to any open editor and to peers.
- Every agent mutation goes through the same store as the UI, so ownership, undo, autosave and P2P sync stay intact.
- The token persists in the \`.steel\` file so the connection URL is stable across restarts; \`auto on\` starts the server on file open.

## Android / Mobile Support

- Bottom mobile toolbar (create, sketch, search, link, zoom, menu) with safe-area insets.
- Native \`tauri-plugin-weboverlay\` for overlaid webviews on Android — web nodes work like on desktop, immune to X-Frame-Options.
- Pinch-to-zoom with smooth handoff to pan; touch-friendly drag for folders/nodes; long-press context menu.
- IME-aware \`/\` and \`@\` detection so Android's composition-based keyboards still open the block menus.

## Export Overhaul (PDF / Markdown / TXT)

- Nodes with block content now export the real document — images, tables, headings, lists, code and text styles — instead of just the plain-text preview.
- PDF: local images inlined as base64, bordered tables, code with background, sketches embedded as real SVG.
- Steel-specific blocks translate on export: code snippet → code block with file contents, mentions → \`@name\`, file/3D references → descriptive text.

## Headless Canvas Server

\`steel-canvas-server\`: an always-on Weld peer that hosts a \`.steel\` canvas in a P2P room from the command line and keeps it saved to disk — the canvas stays live and up to date even with no desktop client open. Packageable as a standalone \`.exe\` (no Node install required on the host machine). Join it from desktop with \`/weld join <id>\`.

## Testing & CI

- Vitest suite: 48 → 80 tests covering Notes' folder tree, XSS sanitization, geometry, subgraphs, the notes document (against a real in-memory Y.Doc), export helpers, full \`.steel\` save/load round-trips (current + legacy formats), \`.steel\` compaction, CLI command parsing, and the markdown↔blocks round trip behind the MCP notes tools.
- GitHub Actions CI runs type-check + tests + build on every push and PR.

## Smaller Changes

- \`.steel\` saves now serialize a compacted copy of the Yjs document (CRDT history stripped, content unchanged) for a smaller file — skipped while a Weld session is attached to avoid duplicating content on peer re-sync.
- DOMPurify sanitization for remote SVG/HTML; \`.steel\` load validation for corrupt transforms/tags; \`crypto.randomUUID()\` for all generated ids.
- WCAG AA accessibility pass: keyboard canvas navigation, focus traps, ARIA labels, \`prefers-reduced-motion\` support.
- Perf: Yjs map observers replace full-document hashing, so editing a note no longer touches the graph render pipeline.
`;

const buildHelpText = (): string => {
    const visible = isMobile() ? HELP_COMMANDS.filter(c => !c.desktopOnly) : HELP_COMMANDS;
    const cmdSection = visible.map(c => `**${c.name}** ${c.args}\n${c.description}`).join('\n\n---\n\n');
    return `# Steel Command Reference

${cmdSection}

---

# Keyboard & Mouse Controls

**Double-click** on empty canvas — Create a new empty note

**A** on empty canvas — Open the Tag Wheel to create a tagged node

**G** on empty canvas — Toggle grid snap on/off

**Right-click** — Open context menu (actions vary by target)

**Shift + Drag** on canvas — Draw a selection box for multi-select

**Delete / Backspace** — Delete all selected nodes, edges, and folders

**F2** — Rename selected node or folder

**Ctrl+S** — Save workspace

**Ctrl+Z** — Undo

**Ctrl+Shift+Z** — Redo

**/** — Focus the command bar

**Esc** — Close current modal/editor

**Drag from node ring** — Create edge to another node, or spawn new node

**Drag from folder border** — Create edge to another folder, or spawn new folder

**Shift/Ctrl + Click** node/folder — Toggle multi-selection
`;
};

/**
 * Strips path traversal sequences and dangerous characters from user input names.
 * Prevents CWE-22 (Path Traversal) when names are used in file operations.
 */
const sanitizeName = (name: string): string => {
    return name
        .replace(/\.\.[/\\]/g, '')    // Remove ../ and ..\
        .replace(/[/\\]/g, '-')       // Replace path separators with dashes
        .replace(/[\x00-\x1f]/g, '')  // Strip control characters
        .replace(/[<>:"|]/g, '')      // Strip truly dangerous chars (keep ? and *)
        .trim();
};

export const dispatchCommand = async (input: string) => {
    const store = useStore.getState();
    const trimmed = input.trim();
    if (!trimmed.startsWith('/')) return;

    // Simple tokenization separating by spaces
    const parts = trimmed.split(' ').filter(Boolean);
    const command = parts[0].toLowerCase();

    try {
        switch (command) {
            case '/node': {
                // /node [name] [x] [y]
                if (parts.length < 2) throw new Error('Usage: /node [name] [x] [y]');
                const name = sanitizeName(parts[1]);
                const x = parseFloat(parts[2] || '0');
                const y = parseFloat(parts[3] || '0');

                store.addNode({
                    id: crypto.randomUUID(),
                    name,
                    x,
                    y,
                    summary: '',
                    type: 'default'
                });
                store.showSuccess(`Node '${name}' created`);
                break;
            }
            case '/link': {
                // /link [source_id] [target_id]
                if (parts.length < 3) throw new Error('Usage: /link [source] [target]');
                store.addEdge({
                    id: crypto.randomUUID(),
                    source: parts[1],
                    target: parts[2]
                });
                store.showSuccess('Edge created');
                break;
            }
            case '/delete': {
                // /delete [id]
                if (parts.length < 2) throw new Error('Usage: /delete [id]');
                store.deleteNode(parts[1]);
                store.showSuccess('Element deleted');
                break;
            }
            case '/clear': {
                // /clear
                store.clearGraph();
                store.showSuccess('Canvas cleared');
                break;
            }
            case '/edit': {
                // /edit [id] [new_name]
                if (parts.length < 3) throw new Error('Usage: /edit [id] [new_name_with_spaces...]');
                const id = parts[1];
                const newName = sanitizeName(parts.slice(2).join(' '));

                const nodeExists = store.nodes.some(n => n.id === id);
                if (!nodeExists) throw new Error(`Node not found: ${id}`);

                store.updateNode(id, { name: newName });
                store.showSuccess(`Node renamed to '${newName}'`);
                break;
            }
            case '/folder': {
                // /folder [name] [x] [y] [w] [h]
                if (parts.length < 6) throw new Error('Usage: /folder [name] [x] [y] [w] [h]');
                const folderName = sanitizeName(parts[1]);
                store.addFolder({
                    id: crypto.randomUUID(),
                    name: folderName,
                    x: parseFloat(parts[2]),
                    y: parseFloat(parts[3]),
                    w: parseFloat(parts[4]),
                    h: parseFloat(parts[5]),
                });
                store.showSuccess(`Folder '${folderName}' created`);
                break;
            }
            case '/term': {
                if (isMobile()) throw new Error('Desktop-only command');
                // /term [name] [x] [y]
                const name = sanitizeName(parts[1] || 'Console');
                const x = parseFloat(parts[2] || '0');
                const y = parseFloat(parts[3] || '0');

                store.addNode({
                    id: crypto.randomUUID(),
                    name,
                    x,
                    y,
                    summary: 'Terminal Session',
                    type: 'terminal'
                });
                store.showSuccess(`Terminal '${name}' created`);
                break;
            }
            case '/sketch': {
                // /sketch [name] [x] [y]
                const sketchName = sanitizeName(parts[1] || 'Sketch');
                const sketchX = parseFloat(parts[2] || '0');
                const sketchY = parseFloat(parts[3] || '0');

                store.addNode({
                    id: crypto.randomUUID(),
                    name: sketchName,
                    x: sketchX,
                    y: sketchY,
                    summary: '',
                    type: 'sketch'
                });
                store.showSuccess(`Sketch '${sketchName}' created`);
                break;
            }
            case '/save': {
                await saveStateToFile();
                store.showSuccess('Workspace saved');
                break;
            }
            case '/anim': {
                // /anim [on|off]
                const val = parts[1]?.toLowerCase();
                if (val !== 'on' && val !== 'off') throw new Error('Usage: /anim [on|off]');
                store.setAnimationsDisabled(val === 'off');
                store.showSuccess(`Animations ${val}`);
                break;
            }
            case '/load': {
                await loadStateFromFile();
                store.showSuccess('Workspace loaded');
                break;
            }
            case '/new': {
                newCanvas();
                store.showSuccess('New canvas created');
                break;
            }
            case '/menu': {
                const { closeCanvasToMenu } = await import('./canvasLibrary');
                await closeCanvasToMenu();
                break;
            }
            case '/autosave': {
                // /autosave [seconds] — 0 to disable
                if (parts.length < 2) throw new Error('Usage: /autosave [seconds] (0 = off)');
                const seconds = parseFloat(parts[1]);
                if (isNaN(seconds) || seconds < 0) throw new Error('Interval must be a non-negative number.');
                const ms = Math.round(seconds * 1000);
                store.setAutosaveInterval(ms);
                store.showSuccess(ms === 0 ? 'Autosave disabled' : `Autosave set to ${seconds}s`);
                break;
            }
            case '/weld': {
                if (parts.length < 2) throw new Error('Usage: /weld [start|cut|join] [id?]');
                const subCommand = parts[1].toLowerCase();

                if (subCommand === 'start') {
                    const newRoomId = crypto.randomUUID();
                    store.setSwarmKey(newRoomId);
                    await startWeld(newRoomId);
                    await saveStateToFile();
                    store.showSuccess(`Weld started. Room: ${newRoomId.substring(0, 8)}...`);
                } else if (subCommand === 'join') {
                    if (parts.length < 3) throw new Error('Usage: /weld join [id]');
                    const joinId = parts[2];
                    store.setSwarmKey(joinId);
                    await startWeld(joinId);
                    store.showSuccess(`Joined weld room: ${joinId.substring(0, 8)}...`);
                } else if (subCommand === 'cut' || subCommand === 'break') {
                    store.setSwarmKey(null);
                    stopWeld();
                    await saveStateToFile();
                    store.showSuccess('Weld disconnected');
                } else if (subCommand === 'test') {
                    const report = await testWeldConnectivity();
                    // Un toast de 3s no da tiempo a leer un informe multilínea — nodo readonly
                    const t = store.transform;
                    const cx = (window.innerWidth / 2 - t.x) / t.scale;
                    const cy = (window.innerHeight / 2 - t.y) / t.scale;
                    store.addNode({
                        id: crypto.randomUUID(),
                        name: 'Weld Diagnostics',
                        type: 'md',
                        x: cx, y: cy,
                        isReadonly: true,
                        color: 'cyan',
                        summary: `# Weld Connectivity Test\n\n\`\`\`\n${report}\n\`\`\`\n\n*${new Date().toLocaleString()}*`
                    });
                    store.showSuccess('Diagnostics report created on canvas');
                } else {
                    throw new Error(`Unknown weld subcommand: ${subCommand}`);
                }
                break;
            }
            case '/mcp': {
                if (isMobile()) throw new Error('Desktop-only command');
                // /mcp [start|stop|status|auto on|off]
                const sub = (parts[1] || 'start').toLowerCase();
                if (sub === 'start') {
                    // Reuse the persisted token (if any) so the URL stays stable.
                    const info = await invoke<{ url: string; port: number; token: string; running: boolean }>('start_mcp_server', { token: store.mcpToken });
                    store.setMcpToken(info.token);
                    // Drop the connection details onto the canvas so the URL+token can be copied.
                    const t = store.transform;
                    const cx = (window.innerWidth / 2 - t.x) / t.scale;
                    const cy = (window.innerHeight / 2 - t.y) / t.scale;
                    store.addNode({
                        id: crypto.randomUUID(),
                        name: 'MCP Server',
                        type: 'md',
                        x: cx, y: cy,
                        isReadonly: true,
                        color: 'green',
                        summary: `# Steel MCP Server\n\nThis canvas is now exposed as an MCP server (localhost only).\n\n**Endpoint URL**\n\n\`${info.url}\`\n\n## Connect from Claude Code\n\n\`\`\`\nclaude mcp add --transport http steel ${info.url}\n\`\`\`\n\nThe agent can list/create/update nodes, create folders, link & create files, read files, and create SVG nodes.\n\nUse \`/mcp auto on\` to auto-start on file open. Stop with \`/mcp stop\`.`,
                    });
                    store.showSuccess(`MCP server running on port ${info.port}`);
                } else if (sub === 'stop') {
                    await invoke('stop_mcp_server');
                    store.showSuccess('MCP server stopped');
                } else if (sub === 'status') {
                    const info = await invoke<{ url: string; port: number; running: boolean }>('mcp_status');
                    const auto = store.mcpAutoStart ? 'ON' : 'OFF';
                    if (info.running) store.showSuccess(`MCP running: ${info.url} (auto-start ${auto})`);
                    else store.showSuccess(`MCP stopped (auto-start ${auto})`);
                } else if (sub === 'auto') {
                    const val = parts[2]?.toLowerCase();
                    if (val !== 'on' && val !== 'off') throw new Error('Usage: /mcp auto [on|off]');
                    store.setMcpAutoStart(val === 'on');
                    if (val === 'on') {
                        // Ensure the server is running and a stable token exists, then persist.
                        const info = await invoke<{ url: string; port: number; token: string }>('start_mcp_server', { token: store.mcpToken });
                        store.setMcpToken(info.token);
                        await saveStateToFile();
                        store.showSuccess(`MCP auto-start ON (persisted). URL: ${info.url}`);
                    } else {
                        await saveStateToFile();
                        store.showSuccess('MCP auto-start OFF (persisted)');
                    }
                } else {
                    throw new Error('Usage: /mcp [start|stop|status|auto on|off]');
                }
                break;
            }
            case '/register': {
                // /register [jwt_key]
                if (parts.length < 2) throw new Error('Usage: /register [key]');
                store.setLicenseKey(parts[1]);
                store.showSuccess('License key registered successfully. You can now connect to official servers.');
                break;
            }
            case '/config': {
                // /config weld [url]
                if (parts.length < 3 || parts[1] !== 'weld') throw new Error('Usage: /config weld [url]');
                store.setWeldServerUrl(parts[2]);
                store.showSuccess(`Weld server URL updated to: ${parts[2]}`);
                break;
            }
            case '/autoupdate': {
                // /autoupdate [on|off]
                const val = parts[1]?.toLowerCase();
                if (val !== 'on' && val !== 'off') throw new Error('Usage: /autoupdate [on|off]');
                store.setAutoUpdate(val === 'on');
                store.showSuccess(`Auto-updating is now ${val.toUpperCase()}`);
                break;
            }
            case '/update': {
                if (isMobile()) throw new Error('Desktop-only command');
                if (!store.licenseKey) {
                    throw new Error('You must register a valid license key (/register <key>) to use the official updater.');
                }
                store.showSuccess('Verifying license locally...');
                try {
                    const parts = store.licenseKey.split('.');
                    if (parts.length !== 3) {
                        throw new Error('Invalid format.');
                    }
                    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
                    if (!payload.user) {
                        throw new Error('Invalid payload state.');
                    }
                } catch (err: any) {
                    throw new Error(`License validation failed locally: The key is not a valid recognized format.`);
                }
                store.showSuccess('Checking for updates...');
                try {
                    // Import dinámico: plugin-updater no existe en móvil
                    const { check } = await import('@tauri-apps/plugin-updater');
                    const update = await check();
                    if (update) {
                        store.showSuccess(`Found update ${update.version}. Downloading...`);

                        await update.downloadAndInstall();
                        store.showSuccess('Update installed successfully. App will restart shortly.');

                        // Save changelog info so a "What's New" node can be shown after relaunch
                        localStorage.setItem('steel_pending_changelog', JSON.stringify({
                            version: update.version,
                            notes: update.body || '',
                            date: update.date || new Date().toISOString()
                        }));

                        setTimeout(async () => {
                            const { relaunch } = await import('@tauri-apps/plugin-process');
                            await relaunch();
                        }, 3000);
                    } else {
                        store.showSuccess('You are already on the latest version.');
                    }
                } catch (e: any) {
                    const msg = e?.message || (typeof e === 'string' ? e : JSON.stringify(e));
                    throw new Error(`Updater failed. Ensure you are a licensed user or using a valid server. ${msg}`);
                }
                break;
            }
            case '/help': {
                const helpText = buildHelpText();
                const { transform, addNode } = store;
                const px = transform ? (transform.x * -1 + window.innerWidth / 2) / transform.scale : 0;
                const py = transform ? (transform.y * -1 + window.innerHeight / 2) / transform.scale : 0;

                const format = parts[1]?.toLowerCase();
                if (format === 'pdf' || format === 'md' || format === 'txt') {
                    // Export help as file
                    const helpNode = {
                        id: crypto.randomUUID(),
                        name: 'Steel Help',
                        type: 'md',
                        summary: helpText,
                        x: px, y: py
                    };
                    await exportNodes([helpNode], format as 'pdf' | 'md' | 'txt');
                    store.showSuccess(`Help exported as .${format}`);
                } else {
                    // Create readonly help node on canvas
                    addNode({
                        id: crypto.randomUUID(),
                        name: 'Commands Guide',
                        type: 'md',
                        summary: helpText,
                        x: px, y: py,
                        isReadonly: true,
                        color: 'blue'
                    });
                    store.showSuccess('Help guide created on canvas');
                }
                break;
            }
            case '/changelog': {
                const { transform, addNode } = store;
                const px = transform ? (transform.x * -1 + window.innerWidth / 2) / transform.scale : 0;
                const py = transform ? (transform.y * -1 + window.innerHeight / 2) / transform.scale : 0;

                const format = parts[1]?.toLowerCase();
                if (format === 'pdf' || format === 'md' || format === 'txt') {
                    const changelogNode = {
                        id: crypto.randomUUID(),
                        name: "What's New",
                        type: 'md',
                        summary: CHANGELOG_TEXT,
                        x: px, y: py
                    };
                    await exportNodes([changelogNode], format as 'pdf' | 'md' | 'txt');
                    store.showSuccess(`Changelog exported as .${format}`);
                } else {
                    addNode({
                        id: crypto.randomUUID(),
                        name: "What's New",
                        type: 'md',
                        summary: CHANGELOG_TEXT,
                        x: px, y: py,
                        isReadonly: true,
                        color: 'emerald'
                    });
                    store.showSuccess("What's New guide created on canvas");
                }
                break;
            }
            case '/tag': {
                // /tag [tagname|reset]
                if (parts.length < 2) throw new Error('Usage: /tag [tagname] or /tag reset');
                const tagArg = parts[1].toLowerCase();
                if (tagArg === 'reset') {
                    store.setActiveTagFilter(null);
                    store.showSuccess('Tag filter cleared');
                } else {
                    store.setActiveTagFilter(tagArg);
                    store.showSuccess(`Filtering by tag: ${tagArg}`);
                }
                break;
            }
            case '/grid': {
                // /grid [on|off]
                const val = parts[1]?.toLowerCase();
                if (val !== 'on' && val !== 'off') throw new Error('Usage: /grid [on|off]');
                store.setGridSnap(val === 'on');
                store.showSuccess(`Grid snap ${val}`);
                break;
            }
            case '/view': {
                // /view [note|graph|toggle] — 'notes' and 'canvas' accepted as aliases
                const val = parts[1]?.toLowerCase() || 'toggle';
                let mode: 'graph' | 'notes';
                if (val === 'note' || val === 'notes' || val === 'notion') mode = 'notes';
                else if (val === 'graph' || val === 'canvas') mode = 'graph';
                else if (val === 'toggle') mode = store.canvasViewMode === 'notes' ? 'graph' : 'notes';
                else throw new Error('Usage: /view [note|graph|toggle]');
                store.setCanvasViewMode(mode);
                store.showSuccess(`View: ${mode === 'notes' ? 'note pages' : 'graph canvas'}`);
                break;
            }
            case '/!hope': {
                const t = store.transform;
                const cx = (window.innerWidth / 2 - t.x) / t.scale;
                const cy = (window.innerHeight / 2 - t.y) / t.scale;
                store.addNode({
                    id: crypto.randomUUID(),
                    name: '!hope',
                    type: 'web',
                    x: cx,
                    y: cy,
                    filePath: 'https://js-dos.com/DOOM/',
                    summary: 'https://js-dos.com/DOOM/',
                });
                store.showSuccess('Rip and tear, until it is done.');
                break;
            }
            default:
                throw new Error(`Unknown command: ${command}`);
        }

        // On success, save to history and clear input
        store.addToHistory(trimmed);
        store.setCurrentInput('');
    } catch (err: any) {
        store.showError(err.message);
    }
};
