'use client';

import { useRouter } from 'next/navigation';
import { forwardRef, useEffect, useId, useRef, useState, useTransition } from 'react';
import { Search } from 'lucide-react';
import type { SearchHit } from '@/lib/actions/search';
import { usePresence } from '@/components/ui/usePresence';

/**
 * Global search. "/" or Cmd/Ctrl+K focuses it (handled in AppShell).
 * It never opens Pilot.
 */
export const SearchBox = forwardRef<HTMLInputElement>(function SearchBox(_props, ref) {
  const router = useRouter();
  const listId = useId();
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [pending, startTransition] = useTransition();
  const boxRef = useRef<HTMLDivElement>(null);

  // Debounced, cancellable and cached (QA item 14): only the newest query's answer is shown.
  const cache = useRef(new Map<string, SearchHit[]>());
  useEffect(() => {
    const term = q.trim();
    if (!term) {
      setHits([]);
      setError(null);
      return;
    }
    const cached = cache.current.get(term.toLowerCase());
    if (cached) {
      setHits(cached);
      setError(null);
      setActive(0);
      return;
    }
    const ctrl = new AbortController();
    const t = window.setTimeout(() => {
      startTransition(async () => {
        try {
          const res = await fetch(`/api/search?q=${encodeURIComponent(term)}`, { signal: ctrl.signal, cache: 'no-store' });
          const body = (await res.json()) as SearchHit[] | { error: string };
          if (ctrl.signal.aborted) return;
          if (res.ok && Array.isArray(body)) {
            cache.current.set(term.toLowerCase(), body);
            setHits(body);
            setError(null);
          } else {
            setHits([]);
            setError('error' in body ? body.error : 'Search failed. Try again.');
          }
          setActive(0);
        } catch {
          if (!ctrl.signal.aborted) setError('Search failed. Check your connection.');
        }
      });
    }, 220);
    return () => {
      window.clearTimeout(t);
      ctrl.abort();
    };
  }, [q]);

  useEffect(() => {
    function onDown(e: MouseEvent) {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  function go(hit: SearchHit | undefined) {
    if (!hit) return;
    setOpen(false);
    setQ('');
    router.push(hit.href);
  }

  const showList = open && q.trim().length > 0;
  const list = usePresence(showList, 140);
  const clients = hits.filter((h) => h.kind === 'client');
  const tasks = hits.filter((h) => h.kind === 'task');

  return (
    <div className="hsearch" ref={boxRef}>
      <Search size={13} strokeWidth={2.4} aria-hidden="true" />
      <input
        ref={ref}
        type="search"
        role="combobox"
        aria-label="Search clients and tasks"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder="Search clients, tasks, links…"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            setQ('');
            setOpen(false);
            e.currentTarget.blur();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, Math.max(hits.length - 1, 0)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            go(hits[active]);
          }
        }}
      />
      <kbd aria-hidden="true">⌘K</kbd>
      {list.mounted ? (
        <div id={listId} role="listbox" aria-label="Search results" className="sdrop pop" data-state={list.state}>
          {error ? <div className="sr none">{error}</div> : null}
          {!error && !pending && hits.length === 0 ? <div className="sr none">No clients or tasks match “{q.trim()}”.</div> : null}
          {clients.length ? <div className="sh">Clients</div> : null}
          {clients.map((h) => {
            const i = hits.indexOf(h);
            return (
              <div
                key={h.href}
                role="option"
                aria-selected={i === active}
                className="sr"
                data-active={i === active}
                onMouseDown={() => go(h)}
              >
                <b>{h.title}</b>
                <span>{h.detail}</span>
              </div>
            );
          })}
          {tasks.length ? <div className="sh">Tasks</div> : null}
          {tasks.map((h) => {
            const i = hits.indexOf(h);
            return (
              <div
                key={h.href}
                role="option"
                aria-selected={i === active}
                className="sr"
                data-active={i === active}
                onMouseDown={() => go(h)}
              >
                <b>{h.title}</b>
                <span>{h.detail}</span>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
});
