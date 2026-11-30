'use client';

import Link from 'next/link';
import { useRef, type KeyboardEvent } from 'react';
import { cx } from './cx';

export interface TabItem<V extends string> {
  value: V;
  label: string;
  count?: number;
  /** When set, the tab is a link (route-based tabs such as /weekly/jiya). */
  href?: string;
}

export interface TabsProps<V extends string> {
  items: ReadonlyArray<TabItem<V>>;
  value: V;
  onChange?: (value: V) => void;
  label: string;
  className?: string;
}

/** Underlined tabs (Weekly tables, Client reports, Manage). Arrow keys move between tabs. */
export function Tabs<V extends string>({ items, value, onChange, label, className }: TabsProps<V>) {
  const listRef = useRef<HTMLDivElement>(null);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const tabs = Array.from(listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []);
    const i = tabs.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
    next?.focus();
  }

  return (
    <div ref={listRef} role="tablist" aria-label={label} className={cx('mtabs', className)} onKeyDown={onKeyDown}>
      {items.map((t) => {
        const selected = t.value === value;
        const content = (
          <>
            {t.label}
            {t.count !== undefined ? <span className="c">{t.count}</span> : null}
          </>
        );
        return t.href ? (
          <Link key={t.value} href={t.href} role="tab" aria-selected={selected} tabIndex={selected ? 0 : -1} className="mtab">
            {content}
          </Link>
        ) : (
          <button
            key={t.value}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className="mtab"
            onClick={() => onChange?.(t.value)}
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}
