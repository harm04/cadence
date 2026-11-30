'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { EntryEditor, type Entry } from './EntryList';

/**
 * Checklists (spec 3.8). The lists come from the database and the Admin edits
 * them. Ticks are a personal aid for the week, kept in this browser only.
 */
export function Checklists({ lists, editor, weekStart }: { lists: Entry[]; editor: boolean; weekStart: string }) {
  const storeKey = `cadence.checklists.${weekStart}`;
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<Entry | 'new' | null>(null);

  useEffect(() => {
    try {
      setTicks(JSON.parse(window.localStorage.getItem(storeKey) ?? '{}') as Record<string, boolean>);
    } catch {
      setTicks({});
    }
  }, [storeKey]);

  function toggle(key: string, on: boolean) {
    setTicks((cur) => {
      const next = { ...cur, [key]: on };
      try {
        window.localStorage.setItem(storeKey, JSON.stringify(next));
      } catch {
        // Storage can be blocked; the tick still shows for this visit.
      }
      return next;
    });
  }

  return (
    <div className="cl-col">
      {lists.map((l) => {
        const items = l.body
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
        return (
          <section className="card" key={l.id}>
            <div className="card-head">
              <span>{l.title}</span>
              <span className="flex-1" />
              {editor ? (
                <Button variant="quiet" size="sm" aria-label={`Edit ${l.title}`} onClick={() => setEditing(l)}>
                  Edit
                </Button>
              ) : null}
            </div>
            <div className="card-body">
              {items.map((it, i) => {
                const k = `${l.id}:${i}`;
                return (
                  <label className="jrow cl-item" key={k}>
                    <input type="checkbox" checked={!!ticks[k]} onChange={(e) => toggle(k, e.target.checked)} />
                    <span className="small">{it}</span>
                  </label>
                );
              })}
            </div>
          </section>
        );
      })}
      {lists.length === 0 ? (
        // QA item 25: the empty state sits in a card like the lists it stands in for.
        <section className="card" aria-labelledby="cl-empty">
          <div className="card-head">
            <span id="cl-empty">Checklists</span>
            <span className="flex-1" />
            {editor ? (
              <Button variant="quiet" size="sm" onClick={() => setEditing('new')}>
                Add checklist
              </Button>
            ) : null}
          </div>
          <div className="card-body">
            <p className="small muted m-0">
              {editor ? 'No checklists yet. Add one for the steps the team repeats each week.' : 'No checklists yet. An Admin adds them.'}
            </p>
          </div>
        </section>
      ) : editor ? (
        <div>
          <Button variant="quiet" size="sm" onClick={() => setEditing('new')}>
            Add checklist
          </Button>
        </div>
      ) : null}
      {editing ? (
        <EntryEditor
          key={editing === 'new' ? 'new' : editing.id}
          kind="checklist"
          entry={editing === 'new' ? null : editing}
          open
          onClose={() => setEditing(null)}
        />
      ) : null}
    </div>
  );
}
