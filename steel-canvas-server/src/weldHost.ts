// Reemplazo headless de src/lib/weldNetwork.ts: mismo provider y opciones,
// sin RAF/quickHash/Zustand — el Y.Doc ES el estado.
import './polyfill.ts';
import * as Y from 'yjs';
import { WebrtcProvider } from 'y-webrtc';
import { loadWrtc } from './wrtcLoader.ts';

export interface IceConfig {
    turnUrl?: string;
    turnUsername?: string;
    turnCredential?: string;
}

// Equivalente al RTCIceServer del DOM (no disponible en tipos de Node)
interface RTCIceServer {
    urls: string | string[];
    username?: string;
    credential?: string;
}

export interface WeldHostOptions {
    roomId: string;
    signalingUrl: string;       // wss://... sin token
    license?: string;           // JWT — se añade como ?token= (igual que weldNetwork.ts)
    displayName: string;
    ice: IceConfig;
}

export interface WeldHost {
    provider: WebrtcProvider;
    destroy: () => void;
}

const buildIceServers = (ice: IceConfig): RTCIceServer[] => {
    const servers: RTCIceServer[] = [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' }
    ];
    if (ice.turnUrl && ice.turnUsername && ice.turnCredential) {
        servers.push({ urls: ice.turnUrl, username: ice.turnUsername, credential: ice.turnCredential });
    } else {
        console.warn('[weld] TURN no configurado — modo STUN-only. Conexiones entre redes pueden fallar.');
    }
    return servers;
};

const buildSignalingUrl = (base: string, license?: string): string => {
    const url = new URL(base);
    if (license) url.searchParams.set('token', license);
    return url.toString();
};

export const startWeldHost = (ydoc: Y.Doc, opts: WeldHostOptions): WeldHost => {
    const wrtc = loadWrtc();
    const signaling = buildSignalingUrl(opts.signalingUrl, opts.license);

    const provider = new WebrtcProvider(opts.roomId, ydoc, {
        signaling: [signaling],
        // @ts-ignore — y-webrtc acepta peerOpts (simple-peer) aunque falte en los tipos
        peerOpts: {
            wrtc,
            config: { iceServers: buildIceServers(opts.ice) }
        }
    });

    provider.awareness.setLocalStateField('name', opts.displayName);
    provider.awareness.setLocalStateField('peerId', `server-${Math.random().toString(36).slice(2, 10)}`);

    provider.on('peers', (info: any) => {
        console.log(`[weld] peers — webrtc: ${info.webrtcPeers?.length ?? 0}`);
    });
    provider.on('synced', () => {
        console.log(`[weld] sync inicial — nodos: ${ydoc.getMap('nodes').size}`);
    });

    // Log de joins/leaves por nombre (awareness)
    const knownNames = new Map<number, string>();
    provider.awareness.on('change', ({ added, removed }: { added: number[]; removed: number[] }) => {
        const states = provider.awareness.getStates();
        for (const id of added) {
            if (id === provider.awareness.clientID) continue;
            const name = (states.get(id) as any)?.name ?? `peer-${id}`;
            knownNames.set(id, name);
            console.log(`[weld] ${name} joined`);
        }
        for (const id of removed) {
            if (id === provider.awareness.clientID) continue;
            console.log(`[weld] ${knownNames.get(id) ?? `peer-${id}`} left`);
            knownNames.delete(id);
        }
    });

    // Nota: la reconexión al signaling la gestiona lib0/WebsocketClient con
    // backoff propio — no se porta el poller de desktop.

    return {
        provider,
        destroy: () => {
            provider.awareness.setLocalState(null);
            provider.destroy();
        }
    };
};
