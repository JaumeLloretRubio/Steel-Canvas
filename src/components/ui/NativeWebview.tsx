import React, { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useStore } from '../../store/useStore';

interface NativeWebviewProps {
    id: string;
    url: string;
}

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
                    invoke('resize_webview', { label, x: -10000, y: -10000, width: 0, height: 0 }).catch(console.error);
                } else {
                    invoke('resize_webview', {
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
                invoke('resize_webview', {
                    label, x: rect.x, y: rect.y, width: rect.width, height: rect.height
                }).catch(console.error);
                startPolling();
            } else {
                try {
                    await invoke('create_webview', {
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
                invoke('resize_webview', { label, x: -10000, y: -10000, width: 0, height: 0 }).catch(console.error);
            } else {
                invoke('destroy_webview', { label }).catch(console.error);
            }
        };
    }, []);

    useEffect(() => {
        if (isCreated.current && !wasMinimized.current) {
            invoke('navigate_webview', { label, url }).catch(console.error);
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
