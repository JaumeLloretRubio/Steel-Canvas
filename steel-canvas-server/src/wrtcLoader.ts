// Carga de la implementación WebRTC para simple-peer (vía y-webrtc).
//
// Fuera de pkg: @roamhq/wrtc (addon nativo probado en interop con desktop).
// Dentro de pkg: @roamhq/wrtc crashea con ACCESS_VIOLATION (0xC0000005) bajo
// el runtime patcheado de pkg (verificado node22 y node24 win-x64), así que
// se usa node-datachannel/polyfill. Ambos addons viven en node_modules JUNTO
// al exe (process.dlopen necesita ficheros reales, no el snapshot pkg).
//
// El polyfill necesita adaptación para simple-peer: sus RTCSessionDescription
// son getter-only y simple-peer hace `offer.sdp = sdpTransform(offer.sdp)` en
// strict mode → TypeError (ERR_CREATE_OFFER). Se devuelven descripciones
// planas mutables desde createOffer/createAnswer y clases planas para
// RTCSessionDescription/RTCIceCandidate (mismo enfoque que el wrapper
// createSimplePeerWrtc de RxDB).
import { createRequire } from 'node:module';
import path from 'node:path';

const wrapPolyfill = (polyfill: any): any => {
    class SimplePeerPC extends polyfill.RTCPeerConnection {
        async createOffer(...args: any[]) {
            const d = await super.createOffer(...args);
            return { type: d.type, sdp: d.sdp };
        }
        async createAnswer(...args: any[]) {
            const d = await super.createAnswer(...args);
            return { type: d.type, sdp: d.sdp };
        }
    }
    return {
        ...polyfill,
        RTCPeerConnection: SimplePeerPC,
        RTCSessionDescription: class {
            type: any; sdp: any;
            constructor(init: any) { this.type = init?.type; this.sdp = init?.sdp; }
        },
        RTCIceCandidate: class {
            constructor(init: any) { Object.assign(this, init); }
        }
    };
};

export const loadWrtc = (): any => {
    if ((process as any).pkg) {
        const req = createRequire(path.join(path.dirname(process.execPath), 'noop.js'));
        return wrapPolyfill(req('node-datachannel/polyfill'));
    }
    const req = createRequire(import.meta.url);
    return req('@roamhq/wrtc');
};
