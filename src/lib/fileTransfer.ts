/**
 * P2P File Transfer Module
 *
 * Uses a dedicated WebRTC connection (STUN-only, no TURN) for direct peer-to-peer
 * file transfers. Operates independently from y-webrtc to avoid CRDT replication
 * of file content.
 *
 * Signaling reuses the existing pub/sub server protocol (subscribe/publish)
 * via a second WebSocket — no server changes required.
 */

import { invoke } from '@tauri-apps/api/core';

// STUN-only ICE servers — guarantees no TURN relay (zero server cost)
const FILE_TRANSFER_ICE_SERVERS: RTCIceServer[] = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
];

const CHUNK_SIZE = 64 * 1024; // 64KB chunks
const CONNECTION_TIMEOUT = 15000; // 15 seconds for WebRTC signaling + STUN

export type FileTransferResult = {
    content: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
    isBinary: boolean;
    blobUrl?: string;       // Object URL for binary files (images, videos, etc.)
    rawBytes?: Uint8Array;  // Raw binary data for saving to disk (PDFs, etc.)
};

export type FileTransferStatus =
    | { state: 'idle' }
    | { state: 'requesting' }
    | { state: 'connecting' }
    | { state: 'transferring'; progress: number }
    | { state: 'complete'; result: FileTransferResult }
    | { state: 'error'; message: string };

// Inner payload carried inside a pub/sub publish message
type FileSignal = {
    signal: string; // 'file-request' | 'file-offer' | 'file-answer' | 'file-ice' | 'file-error'
    fromPeerId: string;
    targetPeerId: string;
    payload?: any;
};

// ── File type helpers ─────────────────────────────────────────────────

const BINARY_EXTENSIONS = new Set([
    'png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'bmp', 'tiff',
    'mp4', 'webm', 'ogg', 'mp3', 'wav', 'flac', 'aac', 'm4a',
    'pdf', 'zip', 'tar', 'gz', '7z', 'rar',
    'woff', 'woff2', 'ttf', 'eot',
    'obj', 'stl', 'fbx', 'glb', 'gltf',
]);

const MIME_MAP: Record<string, string> = {
    'png': 'image/png', 'jpg': 'image/jpeg', 'jpeg': 'image/jpeg',
    'gif': 'image/gif', 'webp': 'image/webp', 'ico': 'image/x-icon',
    'bmp': 'image/bmp', 'tiff': 'image/tiff', 'svg': 'image/svg+xml',
    'mp4': 'video/mp4', 'webm': 'video/webm', 'ogg': 'audio/ogg',
    'mp3': 'audio/mpeg', 'wav': 'audio/wav', 'flac': 'audio/flac',
    'aac': 'audio/aac', 'm4a': 'audio/mp4',
    'pdf': 'application/pdf',
    'obj': 'model/obj', 'stl': 'model/stl', 'fbx': 'application/octet-stream',
    'glb': 'model/gltf-binary', 'gltf': 'model/gltf+json',
    'json': 'application/json', 'xml': 'application/xml',
    'html': 'text/html', 'css': 'text/css', 'js': 'text/javascript',
    'ts': 'text/typescript', 'md': 'text/markdown', 'txt': 'text/plain',
};

const getExtension = (fileName: string): string =>
    (fileName.split('.').pop() || '').toLowerCase();

const isBinaryExtension = (ext: string): boolean => BINARY_EXTENSIONS.has(ext);

const getMimeType = (ext: string): string => MIME_MAP[ext] || 'application/octet-stream';

/** Decode base64 string to Uint8Array — handles large files safely */
const base64ToUint8Array = (b64: string): Uint8Array => {
    const binaryStr = atob(b64);
    const len = binaryStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = binaryStr.charCodeAt(i);
    return bytes;
};

// Module state
let signalingWs: WebSocket | null = null;
let signalingTopic: string | null = null;

// Track blob URLs for cleanup
const activeBlobUrls = new Set<string>();

/** Revoke a previously created blob URL */
export const revokeBlobUrl = (url: string) => {
    if (activeBlobUrls.has(url)) {
        URL.revokeObjectURL(url);
        activeBlobUrls.delete(url);
    }
};
let localPeerId: string | null = null;
const activeConnections = new Map<string, RTCPeerConnection>();

// Callbacks
let onStatusChange: ((nodeId: string, status: FileTransferStatus) => void) | null = null;

// Pending requests waiting for response
const pendingRequests = new Map<string, {
    resolve: (result: FileTransferResult) => void;
    reject: (reason: string) => void;
    nodeId: string;
}>();

// Timeouts that can be cancelled once transfer starts
const connectionTimeouts = new Map<string, ReturnType<typeof setTimeout>>();

export const setFileTransferStatusCallback = (cb: typeof onStatusChange) => {
    onStatusChange = cb;
};

const updateStatus = (nodeId: string, status: FileTransferStatus) => {
    onStatusChange?.(nodeId, status);
};

// ── Pub/Sub helpers ──────────────────────────────────────────────────────

/** Send a raw message to the signaling WebSocket */
const wsSend = (msg: Record<string, unknown>) => {
    if (signalingWs?.readyState === WebSocket.OPEN) {
        signalingWs.send(JSON.stringify(msg));
    }
};

/** Publish a FileSignal to the file-transfer topic */
const publishSignal = (signal: FileSignal) => {
    wsSend({
        type: 'publish',
        topic: signalingTopic,
        data: signal
    });
};

// ── Connection lifecycle ─────────────────────────────────────────────────

/**
 * Connect the file transfer signaling channel to the same server as Weld.
 * Uses the server's existing pub/sub protocol — no server modifications needed.
 */
export const connectFileTransferSignaling = (serverUrl: string, roomId: string, peerId: string) => {
    disconnectFileTransferSignaling();

    localPeerId = peerId;
    signalingTopic = `file-transfer-${roomId}`;

    try {
        // Reuse the same URL (including any license token already present)
        signalingWs = new WebSocket(serverUrl);

        signalingWs.onopen = () => {
            console.log('[FileTransfer] Signaling connected');
            // Subscribe to the file-transfer topic for this room
            wsSend({ type: 'subscribe', topics: [signalingTopic] });
        };

        signalingWs.onmessage = (event) => {
            try {
                const msg = JSON.parse(event.data);
                // The server wraps published messages; the inner data is our FileSignal
                if (msg.type === 'publish' && msg.topic === signalingTopic && msg.data) {
                    const signal: FileSignal = msg.data;
                    // Ignore messages not addressed to us (or broadcast)
                    if (signal.targetPeerId && signal.targetPeerId !== localPeerId) return;
                    // Ignore our own messages (server broadcasts to all subscribers)
                    if (signal.fromPeerId === localPeerId) return;
                    handleSignalingMessage(signal);
                }
            } catch {
                // Ignore non-JSON or irrelevant messages
            }
        };

        signalingWs.onerror = (err) => {
            console.warn('[FileTransfer] Signaling error:', err);
        };

        signalingWs.onclose = () => {
            console.log('[FileTransfer] Signaling closed');
            signalingWs = null;
        };
    } catch (e) {
        console.error('[FileTransfer] Failed to connect signaling:', e);
    }
};

export const disconnectFileTransferSignaling = () => {
    if (signalingWs) {
        if (signalingTopic) {
            wsSend({ type: 'unsubscribe', topics: [signalingTopic] });
        }
        signalingWs.close();
        signalingWs = null;
    }
    activeConnections.forEach(pc => pc.close());
    activeConnections.clear();
    pendingRequests.clear();
    connectionTimeouts.forEach(t => clearTimeout(t));
    connectionTimeouts.clear();
    // Revoke all tracked blob URLs to free GPU/memory
    activeBlobUrls.forEach(url => URL.revokeObjectURL(url));
    activeBlobUrls.clear();
    signalingTopic = null;
};

// ── Public API ───────────────────────────────────────────────────────────

/**
 * Request a file from a remote peer.
 */
export const requestFile = (targetPeerId: string, nodeId: string): Promise<FileTransferResult> => {
    return new Promise((resolve, reject) => {
        if (!signalingWs || signalingWs.readyState !== WebSocket.OPEN) {
            reject('Signaling not connected');
            return;
        }

        updateStatus(nodeId, { state: 'requesting' });

        pendingRequests.set(nodeId, { resolve, reject, nodeId });

        publishSignal({
            signal: 'file-request',
            fromPeerId: localPeerId!,
            targetPeerId,
            payload: { nodeId }
        });

        // Connection timeout — cancelled once data starts flowing
        const timeout = setTimeout(() => {
            connectionTimeouts.delete(nodeId);
            if (pendingRequests.has(nodeId)) {
                pendingRequests.delete(nodeId);
                const pc = activeConnections.get(nodeId);
                if (pc) { pc.close(); activeConnections.delete(nodeId); }
                updateStatus(nodeId, { state: 'error', message: 'Direct connection unavailable' });
                reject('Direct connection unavailable');
            }
        }, CONNECTION_TIMEOUT);
        connectionTimeouts.set(nodeId, timeout);
    });
};

/**
 * Check if a peer is online by looking at awareness states.
 */
export const isPeerOnline = async (peerId: string): Promise<boolean> => {
    const { getAwareness } = await import('./weldNetwork');
    const awareness = getAwareness();
    if (!awareness) return false;

    const states = awareness.getStates();
    for (const [, state] of states) {
        if ((state as any).peerId === peerId) return true;
    }
    return false;
};

// ── Signaling message handlers ───────────────────────────────────────────

const handleSignalingMessage = async (signal: FileSignal) => {
    switch (signal.signal) {
        case 'file-request':
            await handleIncomingFileRequest(signal);
            break;
        case 'file-offer':
            await handleFileOffer(signal);
            break;
        case 'file-answer':
            await handleFileAnswer(signal);
            break;
        case 'file-ice':
            await handleIceCandidate(signal);
            break;
        case 'file-error': {
            // Sender couldn't fulfil the request (file not available, wrong owner, etc.)
            const { nodeId, message } = signal.payload || {};
            if (nodeId) {
                const t = connectionTimeouts.get(nodeId);
                if (t) { clearTimeout(t); connectionTimeouts.delete(nodeId); }
                const pending = pendingRequests.get(nodeId);
                if (pending) {
                    pendingRequests.delete(nodeId);
                    updateStatus(nodeId, { state: 'error', message: message || 'File not available' });
                    pending.reject(message || 'File not available');
                }
            }
            break;
        }
    }
};

/**
 * We are the file owner — read from disk and set up WebRTC to send.
 */
const handleIncomingFileRequest = async (signal: FileSignal) => {
    const { nodeId } = signal.payload;

    const { useStore } = await import('../store/useStore');
    const state = useStore.getState();
    const node = state.nodes.find(n => n.id === nodeId);

    if (!node || !node.filePath || node.ownerId !== state.localPeerId) {
        publishSignal({
            signal: 'file-error',
            fromPeerId: localPeerId!,
            targetPeerId: signal.fromPeerId,
            payload: { nodeId, message: 'File not available' }
        });
        return;
    }

    // Limit concurrent connections
    if (activeConnections.size >= 3) return;

    const pc = new RTCPeerConnection({ iceServers: FILE_TRANSFER_ICE_SERVERS });
    const connectionKey = `${nodeId}-${signal.fromPeerId}`;
    activeConnections.set(connectionKey, pc);

    const channel = pc.createDataChannel('file-transfer', { ordered: true });

    channel.onopen = async () => {
        try {
            const fileName = node.filePath!.split(/[\\/]/).pop() || node.name;
            const ext = getExtension(fileName);
            const isBinary = isBinaryExtension(ext);
            const mimeType = getMimeType(ext);

            let data: Uint8Array;
            if (isBinary) {
                // Binary files: read as base64 via Rust, then decode to bytes
                const b64: string = await invoke('load_file_binary', { path: node.filePath! });
                data = base64ToUint8Array(b64);
            } else {
                // Text files: read as string, encode to bytes for chunked transfer
                const fileContent: string = await invoke('load_file', { path: node.filePath! });
                data = new TextEncoder().encode(fileContent);
            }

            // Meta — includes mimeType and binary flag so receiver knows how to decode
            channel.send(JSON.stringify({
                type: 'file-meta', fileName,
                fileSize: data.length, mimeType, isBinary
            }));

            // Chunks with backpressure — wait when buffer is full to avoid crashing the DataChannel
            const BUFFER_THRESHOLD = 1024 * 1024; // 1MB buffer limit
            channel.bufferedAmountLowThreshold = CHUNK_SIZE;

            const sendChunks = (): Promise<void> => new Promise((res, rej) => {
                let offset = 0;
                const sendNext = () => {
                    try {
                        while (offset < data.length) {
                            if (channel.bufferedAmount > BUFFER_THRESHOLD) {
                                // Wait for buffer to drain before sending more
                                channel.onbufferedamountlow = () => {
                                    channel.onbufferedamountlow = null;
                                    sendNext();
                                };
                                return;
                            }
                            channel.send(data.slice(offset, offset + CHUNK_SIZE).buffer);
                            offset += CHUNK_SIZE;
                        }
                        res();
                    } catch (e) { rej(e); }
                };
                sendNext();
            });

            await sendChunks();

            // End
            channel.send(JSON.stringify({ type: 'file-end' }));
        } catch (e) {
            channel.send(JSON.stringify({ type: 'file-error', message: `Failed to read file: ${e}` }));
        }

        setTimeout(() => { pc.close(); activeConnections.delete(connectionKey); }, 1000);
    };

    pc.onicecandidate = (e) => {
        if (e.candidate) {
            publishSignal({
                signal: 'file-ice',
                fromPeerId: localPeerId!,
                targetPeerId: signal.fromPeerId,
                payload: { nodeId, candidate: e.candidate.toJSON() }
            });
        }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);

    publishSignal({
        signal: 'file-offer',
        fromPeerId: localPeerId!,
        targetPeerId: signal.fromPeerId,
        payload: { nodeId, sdp: offer }
    });
};

/**
 * We are the requester — set up WebRTC to receive.
 */
const handleFileOffer = async (signal: FileSignal) => {
    const { nodeId, sdp } = signal.payload;
    const pending = pendingRequests.get(nodeId);
    if (!pending) return;

    updateStatus(nodeId, { state: 'connecting' });

    const pc = new RTCPeerConnection({ iceServers: FILE_TRANSFER_ICE_SERVERS });
    activeConnections.set(nodeId, pc);

    let receivedMeta: { fileName: string; fileSize: number; mimeType: string; isBinary: boolean } | null = null;
    const chunks: ArrayBuffer[] = [];

    pc.ondatachannel = (event) => {
        const channel = event.channel;

        channel.onmessage = (e) => {
            if (typeof e.data === 'string') {
                const msg = JSON.parse(e.data);
                if (msg.type === 'file-meta') {
                    receivedMeta = {
                        fileName: msg.fileName, fileSize: msg.fileSize,
                        mimeType: msg.mimeType || 'application/octet-stream',
                        isBinary: !!msg.isBinary
                    };
                    // Cancel connection timeout — transfer has started, no more time limit
                    const t = connectionTimeouts.get(nodeId);
                    if (t) { clearTimeout(t); connectionTimeouts.delete(nodeId); }
                    updateStatus(nodeId, { state: 'transferring', progress: 0 });
                } else if (msg.type === 'file-end') {
                    const totalSize = chunks.reduce((acc, c) => acc + c.byteLength, 0);
                    const combined = new Uint8Array(totalSize);
                    let offset = 0;
                    for (const chunk of chunks) {
                        combined.set(new Uint8Array(chunk), offset);
                        offset += chunk.byteLength;
                    }

                    const isBin = receivedMeta?.isBinary ?? false;
                    const mimeType = receivedMeta?.mimeType || 'application/octet-stream';

                    let blobUrl: string | undefined;
                    let textContent = '';

                    if (isBin) {
                        // Binary file → create a blob URL for rendering (tracked for cleanup)
                        const blob = new Blob([combined], { type: mimeType });
                        blobUrl = URL.createObjectURL(blob);
                        activeBlobUrls.add(blobUrl);
                    } else {
                        textContent = new TextDecoder().decode(combined);
                    }

                    const result: FileTransferResult = {
                        content: textContent,
                        fileName: receivedMeta?.fileName || 'unknown',
                        fileSize: totalSize,
                        mimeType,
                        isBinary: isBin,
                        blobUrl,
                        rawBytes: isBin ? combined : undefined
                    };

                    updateStatus(nodeId, { state: 'complete', result });
                    pending.resolve(result);
                    pendingRequests.delete(nodeId);
                    setTimeout(() => { pc.close(); activeConnections.delete(nodeId); }, 500);
                } else if (msg.type === 'file-error') {
                    updateStatus(nodeId, { state: 'error', message: msg.message });
                    pending.reject(msg.message);
                    pendingRequests.delete(nodeId);
                    pc.close(); activeConnections.delete(nodeId);
                }
            } else {
                chunks.push(e.data as ArrayBuffer);
                if (receivedMeta) {
                    const received = chunks.reduce((acc, c) => acc + c.byteLength, 0);
                    updateStatus(nodeId, { state: 'transferring', progress: Math.min(1, received / receivedMeta.fileSize) });
                }
            }
        };
    };

    pc.onicecandidate = (e) => {
        if (e.candidate) {
            publishSignal({
                signal: 'file-ice',
                fromPeerId: localPeerId!,
                targetPeerId: signal.fromPeerId,
                payload: { nodeId, candidate: e.candidate.toJSON() }
            });
        }
    };

    await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    publishSignal({
        signal: 'file-answer',
        fromPeerId: localPeerId!,
        targetPeerId: signal.fromPeerId,
        payload: { nodeId, sdp: answer }
    });
};

const handleFileAnswer = async (signal: FileSignal) => {
    const { nodeId, sdp } = signal.payload;
    const pc = activeConnections.get(`${nodeId}-${signal.fromPeerId}`);
    if (pc) {
        await pc.setRemoteDescription(new RTCSessionDescription(sdp));
    }
};

const handleIceCandidate = async (signal: FileSignal) => {
    const { nodeId, candidate } = signal.payload;
    const pc = activeConnections.get(nodeId) || activeConnections.get(`${nodeId}-${signal.fromPeerId}`);
    if (pc && candidate) {
        try {
            await pc.addIceCandidate(new RTCIceCandidate(candidate));
        } catch (e) {
            console.warn('[FileTransfer] Failed to add ICE candidate:', e);
        }
    }
};
