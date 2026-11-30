'use client';

import { useLayoutEffect, useState, type RefObject } from 'react';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ActiveMarkProps {
  rootRef: RefObject<HTMLElement | null>;
  /** Element that is the current item, for example `[aria-current="page"]`. */
  selector: string;
  /** Changes when the current item or its label width may have changed. */
  watch: string;
  className: string;
  axis: 'x' | 'y';
  /** Inset from the measured box, in px, so a tab underline is shorter than the label. */
  inset?: number;
}

/**
 * A single bar that slides between the active item. The first paint is already
 * in place; later measurements transition. prefers-reduced-motion is handled
 * globally by shortening transitions.
 */
export function ActiveMark({ rootRef, selector, watch, className, axis, inset = 0 }: ActiveMarkProps) {
  const [box, setBox] = useState<Box | null>(null);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    function measure() {
      const node = rootRef.current;
      if (!node) return;
      const el = node.querySelector<HTMLElement>(selector);
      if (!el) {
        setBox(null);
        return;
      }
      const host = node.getBoundingClientRect();
      const item = el.getBoundingClientRect();
      const next = {
        x: item.left - host.left + node.scrollLeft,
        y: item.top - host.top + node.scrollTop,
        w: item.width,
        h: item.height,
      };
      setBox((prev) => (prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h ? prev : next));
    }

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    root.querySelectorAll<HTMLElement>('button, a').forEach((el) => observer.observe(el));
    root.addEventListener('scroll', measure, { passive: true });
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      root.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [rootRef, selector, watch]);

  if (!box) return null;
  const style =
    axis === 'x'
      ? { transform: `translateX(${box.x + inset}px)`, width: Math.max(box.w - inset * 2, 8) }
      : { transform: `translateY(${box.y + inset}px)`, height: Math.max(box.h - inset * 2, 8) };

  return <span className={className} style={style} aria-hidden="true" />;
}
