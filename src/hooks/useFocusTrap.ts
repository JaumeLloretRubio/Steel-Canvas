import { useEffect, useRef } from 'react';

const FOCUSABLE =
    'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/**
 * Traps Tab focus inside the referenced container while `active` is true,
 * restores focus to the previously focused element on close, and optionally
 * closes on Escape. Attach the returned ref to the dialog container
 * (give it tabIndex={-1} so it can receive fallback focus).
 */
export function useFocusTrap<T extends HTMLElement>(active: boolean, onEscape?: () => void) {
    const ref = useRef<T>(null);
    const onEscapeRef = useRef(onEscape);
    onEscapeRef.current = onEscape;

    useEffect(() => {
        if (!active) return;
        const container = ref.current;
        if (!container) return;

        const previouslyFocused = document.activeElement as HTMLElement | null;

        // Move focus inside unless something inside already has it (e.g. an autofocused input)
        if (!container.contains(document.activeElement)) {
            const first = container.querySelector<HTMLElement>(FOCUSABLE);
            (first ?? container).focus();
        }

        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && onEscapeRef.current) {
                e.stopPropagation();
                onEscapeRef.current();
                return;
            }
            if (e.key !== 'Tab') return;
            // getClientRects filters hidden elements (display:none has no boxes)
            const items = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE))
                .filter(el => el.getClientRects().length > 0);
            if (items.length === 0) {
                e.preventDefault();
                return;
            }
            const first = items[0];
            const last = items[items.length - 1];
            const current = document.activeElement;
            if (e.shiftKey && (current === first || current === container)) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && current === last) {
                e.preventDefault();
                first.focus();
            }
        };

        container.addEventListener('keydown', handleKeyDown);
        return () => {
            container.removeEventListener('keydown', handleKeyDown);
            previouslyFocused?.focus?.();
        };
    }, [active]);

    return ref;
}
