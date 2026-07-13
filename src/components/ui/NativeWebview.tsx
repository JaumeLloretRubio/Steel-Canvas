import React, { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useStore } from '../../store/useStore';
import { isMobile } from '../../lib/platform';

interface NativeWebviewProps {
    id: string;
    url: string;
}

// Desktop: child webviews de Tauri (comandos en lib.rs). Android: plugin
// weboverlay (WebView nativa superpuesta). Mismos args en CSS px.
const wvCreate = (args: { label: string; url: string; x: number; y: number; width: number; height: number }) =>
    isMobile() ? invoke('plugin:weboverlay|create', args) : invoke('create_webview', args);
const wvResize = (args: { label: string; x: number; y: number; width: number; height: number }) =>
    isMobile() ? invoke('plugin:weboverlay|resize', args) : invoke('resize_webview', args);
const wvDestroy = (args: { label: string }) =>
    isMobile() ? invoke('plugin:weboverlay|destroy', args) : invoke('destroy_webview', args);
const wvNavigate = (args: { label: string; url: string }) =>
    isMobile() ? invoke('plugin:weboverlay|navigate', args) : invoke('navigate_webview', args);

/**
 * Destruye la webview nativa de un nodo (si existe). Usado al cerrar/cambiar
 * de canvas para que las webviews minimizadas no queden vivas fuera de pantalla.
 */
export const destroyNodeWebview = (nodeId: string) =>
    wvDestroy({ label: `web-${nodeId}` }).catch(() => { /* puede no existir */ });

export const NativeWebview: React.FC<NativeWebviewProps> = ({ id, url }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const [label] = useState(`web-${id}`);
    const isCreated = useRef(false);
    const wasMinimized = useRef(false);

    useEffect(() => {
        let pollTimer: ReturnType<typeof setInterval> | null = null;
        let isMounted = true;
        let lastRect = { x: 0, y: 0, w: 0, h: 0 };

        const syncPosition = () => {
            if (!isMounted || !containerRef.current || !isCreated.current) return;
            const rect = containerRef.current.getBoundingClientRect();

            if (Math.abs(rect.x - lastRect.x) > 0.5 ||
                Math.abs(rect.y - lastRect.y) > 0.5 ||
                Math.abs(rect.width - lastRect.w) > 0.5 ||
                Math.abs(rect.height - lastRect.h) > 0.5) {

                lastRect = { x: rect.x, y: rect.y, w: rect.width, h: rect.height };

                if (rect.width <= 10 || rect.height <= 10) {
                    wvResize({ label, x: -10000, y: -10000, width: 0, height: 0 }).catch(console.error);
                } else {
                    wvResize({
                        label,
                        x: rect.x,
                        y: rect.y,
                        width: rect.width,
                        height: rect.height
                    }).catch(console.error);
                }
            }
        };

        const startPolling = () => {
            // Poll position at 5fps (200ms) instead of 60fps RAF — webview position rarely changes
            syncPosition();
            pollTimer = setInterval(syncPosition, 200);
        };

        const init = async () => {
            if (!isMounted || !containerRef.current) return;
            const rect = containerRef.current.getBoundingClientRect();
            lastRect = { x: rect.x, y: rect.y, w: rect.width, h: rect.height };

            const isMinimized = useStore.getState().minimizedWebviews.includes(id);

            if (isMinimized) {
                wasMinimized.current = true;
                isCreated.current = true;
                wvResize({
                    label, x: rect.x, y: rect.y, width: rect.width, height: rect.height
                }).catch(console.error);
                startPolling();
            } else {
                try {
                    await wvCreate({
                        label, url, x: rect.x, y: rect.y, width: rect.width, height: rect.height
                    });
                    if (!isMounted) return;
                    isCreated.current = true;
                    startPolling();
                } catch (err) {
                    console.error("Failed to create webview:", err);
                }
            }
        };

        init();

        return () => {
            isMounted = false;
            if (pollTimer) clearInterval(pollTimer);
            isCreated.current = false;
            const isMinimized = useStore.getState().minimizedWebviews.includes(id);
            if (isMinimized) {
                wvResize({ label, x: -10000, y: -10000, width: 0, height: 0 }).catch(console.error);
            } else {
                wvDestroy({ label }).catch(console.error);
            }
        };
    }, []);

    useEffect(() => {
        if (isCreated.current && !wasMinimized.current) {
            wvNavigate({ label, url }).catch(console.error);
        }
        wasMinimized.current = false;
    }, [url, label]);

    return (
        <div ref={containerRef} className="w-full h-full bg-white relative">
            <div className="absolute inset-0 flex items-center justify-center text-neutral-400 text-sm pointer-events-none">
                Loading native webview...
            </div>
        </div>
    );
};
