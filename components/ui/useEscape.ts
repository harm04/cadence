'use client';

import { useEffect, useRef } from 'react';

/** Calls onEscape when Esc is pressed while `active` is true. */
export function useEscape(active: boolean, onEscape: () => void): void {
  const handler = useRef(onEscape);
  useEffect(() => {
    handler.current = onEscape;
  }, [onEscape]);
  useEffect(() => {
    if (!active) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        handler.current();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [active]);
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const FIELD = ['input', 'select', 'textarea']
  .map((t) => `.modal-b ${t}:not([disabled]):not([type="hidden"]):not([readonly]), .dr-b ${t}:not([disabled]):not([type="hidden"]):not([readonly])`)
  .join(', ');
const BODY_FOCUSABLE = FOCUSABLE.split(', ')
  .flatMap((sel) => [`.modal-b ${sel}`, `.dr-b ${sel}`])
  .join(', ');

/** Moves focus into a dialog when it opens and back to the trigger when it closes. Traps Tab when `trap` is true. */
export function useDialogFocus(open: boolean, trap: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current;
    // Prefer an explicit [data-autofocus], then the first field in the body, then any control
    // in the body. The header Close button is the last resort, never the first stop.
    const first =
      node?.querySelector<HTMLElement>('[data-autofocus]') ??
      node?.querySelector<HTMLElement>(FIELD) ??
      node?.querySelector<HTMLElement>(BODY_FOCUSABLE) ??
      node?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? node)?.focus();

    function onKey(e: KeyboardEvent) {
      if (!trap || e.key !== 'Tab' || !node) return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (e.shiftKey && document.activeElement === firstItem) {
        e.preventDefault();
        lastItem?.focus();
      } else if (!e.shiftKey && document.activeElement === lastItem) {
        e.preventDefault();
        firstItem?.focus();
      }
    }
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
      // A click outside can blur to <body> after this runs; put focus back once the click settles.
      window.setTimeout(() => {
        const a = document.activeElement;
        if ((!a || a === document.body) && previous?.isConnected) previous.focus?.();
      }, 0);
    };
  }, [open, trap]);
  return ref;
}
