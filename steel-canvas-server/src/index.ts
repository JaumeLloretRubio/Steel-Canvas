// steel-canvas-server — peer Weld headless "siempre encendido".
// Hospeda un canvas .steel en un room y lo persiste a disco.
//
//   steel-server host <file.steel> [--room <id>] [--signaling <url>] [--license <jwt>]
//                                  [--save-interval <s>] [--name <display>]
//                                  [--turn <url> --turn-username <u> --turn-credential <c>]
//   steel-server new --name <X> [--out <dir>] [...mismas flags]
//
// Regla: NO abrir el mismo .steel en desktop mientras el server lo hospeda —
// el room CRDT es el canal de sync, no el fichero.
import { parseArgs } from 'node:util';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { loadSteelFile, saveSteelFile, createSteelFile, type SteelMeta } from './steelFile.ts';
import { startWeldHost } from './weldHost.ts';
import type * as Y from 'yjs';

const DEFAULT_SIGNALING = process.env.STEEL_SIGNALING_URL ?? 'wss://steelserver.onrender.com';

const HELP = `steel-canvas-server — headless Weld peer for Steel

Usage:
  steel-server host <file.steel> [options]   Host an existing canvas
  steel-server new --name <name> [options]   Create a new canvas and host it

Options:
  --room <id>            Room ID (default: swarm_key from the file)
  --signaling <url>      Signaling server (default: ${DEFAULT_SIGNALING})
  --license <jwt>        License JWT for official signaling (?token=)
  --save-interval <s>    Periodic safety save, seconds (default: 60)
  --name <display>       Display name in awareness / new canvas name (default: SteelServer)
  --out <dir>            Output dir for 'new' (default: cwd)
  --turn <url>           TURN server URL (or env TURN_URL)
  --turn-username <u>    TURN username (or env TURN_USERNAME)
  --turn-credential <c>  TURN credential (or env TURN_CREDENTIAL)
  -h, --help             This help
`;

const main = async () => {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            room: { type: 'string' },
            signaling: { type: 'string' },
            license: { type: 'string' },
            'save-interval': { type: 'string' },
            name: { type: 'string' },
            out: { type: 'string' },
            turn: { type: 'string' },
            'turn-username': { type: 'string' },
            'turn-credential': { type: 'string' },
            help: { type: 'boolean', short: 'h' }
        }
    });

    if (values.help || positionals.length === 0) {
        console.log(HELP);
        process.exit(values.help ? 0 : 1);
    }

    const cmd = positionals[0];
    let filePath: string;
    let ydoc: Y.Doc;
    let meta: SteelMeta;

    if (cmd === 'host') {
        if (!positionals[1]) { console.error('Falta <file.steel>.\n' + HELP); process.exit(1); }
        filePath = path.resolve(positionals[1]);
        if (!existsSync(filePath)) { console.error(`No existe: ${filePath}`); process.exit(1); }
        ({ ydoc, meta } = await loadSteelFile(filePath));
    } else if (cmd === 'new') {
        const name = values.name ?? 'untitled';
        filePath = path.resolve(values.out ?? process.cwd(), `${name}.steel`);
        if (existsSync(filePath)) { console.error(`Ya existe: ${filePath}`); process.exit(1); }
        ({ ydoc, meta } = await createSteelFile(filePath, values.room ?? randomUUID()));
        console.log(`[server] creado ${filePath}`);
    } else {
        console.error(`Comando desconocido: ${cmd}\n` + HELP);
        process.exit(1);
    }

    // Precedencia de room: flag > swarm_key del fichero > error
    const roomId = values.room ?? meta.swarm_key;
    if (!roomId) {
        console.error('El fichero no tiene swarm_key. Pasa --room <id> (se escribirá al fichero).');
        process.exit(1);
    }
    if (meta.swarm_key !== roomId) {
        // Persistir el room para que desktop auto-una al abrir el fichero
        meta.swarm_key = roomId;
        await saveSteelFile(filePath, ydoc, meta);
        console.log('[server] swarm_key escrito al fichero');
    }

    const signalingUrl = values.signaling ?? DEFAULT_SIGNALING;
    const saveIntervalS = Math.max(5, parseFloat(values['save-interval'] ?? '60') || 60);

    const host = startWeldHost(ydoc, {
        roomId,
        signalingUrl,
        license: values.license,
        displayName: values.name ?? 'SteelServer',
        ice: {
            turnUrl: values.turn ?? process.env.TURN_URL,
            turnUsername: values['turn-username'] ?? process.env.TURN_USERNAME,
            turnCredential: values['turn-credential'] ?? process.env.TURN_CREDENTIAL
        }
    });

    // ---- Persistencia: debounce trailing 2s + max-wait 30s + safety periódico ----
    let dirty = false;
    let saving = false;
    let debounceTimer: NodeJS.Timeout | null = null;
    let maxWaitTimer: NodeJS.Timeout | null = null;

    const doSave = async (reason: string) => {
        if (debounceTimer) { clearTimeout(debounceTimer); debounceTimer = null; }
        if (maxWaitTimer) { clearTimeout(maxWaitTimer); maxWaitTimer = null; }
        if (!dirty || saving) return;
        saving = true;
        dirty = false;
        try {
            await saveSteelFile(filePath, ydoc, meta);
            console.log(`[save] ${new Date().toISOString()} (${reason}) — nodos: ${ydoc.getMap('nodes').size}`);
        } catch (e) {
            dirty = true; // reintentar en el siguiente disparo
            console.error('[save] FALLO:', e);
        } finally {
            saving = false;
        }
    };

    ydoc.on('update', () => {
        dirty = true;
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => doSave('debounce'), 2000);
        if (!maxWaitTimer) {
            maxWaitTimer = setTimeout(() => doSave('max-wait'), 30000);
        }
    });

    const safetyTimer = setInterval(() => doSave('periodic'), saveIntervalS * 1000);

    // Línea de estado cada 60s
    const statusTimer = setInterval(() => {
        const peers = host.provider.awareness.getStates().size - 1;
        console.log(`[status] peers: ${peers} | nodos: ${ydoc.getMap('nodes').size} | dirty: ${dirty}`);
    }, 60000);

    // ---- Banner ----
    console.log('─'.repeat(64));
    console.log('  steel-canvas-server');
    console.log(`  fichero    : ${filePath}`);
    console.log(`  room       : ${roomId}`);
    console.log(`             (desktop: /weld join ${roomId})`);
    console.log(`  signaling  : ${signalingUrl}${values.license ? ' (con licencia)' : ''}`);
    console.log(`  nodos      : ${ydoc.getMap('nodes').size}`);
    console.log(`  guardado   : debounce 2s / max 30s / safety ${saveIntervalS}s`);
    console.log('  NO abras este fichero en desktop mientras el server corre.');
    console.log('─'.repeat(64));

    // ---- Shutdown limpio ----
    let shuttingDown = false;
    const shutdown = async (signal: string) => {
        if (shuttingDown) return;
        shuttingDown = true;
        console.log(`\n[server] ${signal} — guardando y desconectando...`);
        clearInterval(safetyTimer);
        clearInterval(statusTimer);
        dirty = true; // forzar guardado final
        await doSave('shutdown');
        host.destroy();
        process.exit(0);
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
};

main().catch((e) => {
    console.error('[server] error fatal:', e);
    process.exit(1);
});
