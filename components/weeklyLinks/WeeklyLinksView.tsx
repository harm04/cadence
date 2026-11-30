'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ViewOnlyBadge } from '@/components/ui/ViewOnlyBadge';
import { useToast } from '@/components/ui/Toast';
import { useShell } from '@/components/shell/ShellContext';
import { can } from '@/lib/auth/permissions';
import type { ActionResult } from '@/lib/actions/result';
import {
  addThisWeek,
  addWeeklyLinkRow,
  deleteWeeklyLinkRow,
  loadWeeklyLinks,
  updateWeeklyLinkRow,
  type WeeklyLinkBlock,
} from '@/lib/actions/weeklyLinks';
import { channelName, getRealtimeClient } from '@/lib/supabase/client';
import { CLIENT_TYPES, WEEKLY_LINK_TASKS } from '@/lib/weekly/model';

type TextField = 'platforms' | 'keywords' | 'topics';

/** Weekly links (spec 3.4): the weekly plan, newest week on top, exactly 5 columns. */
export function WeeklyLinksView({ initial }: { initial: WeeklyLinkBlock[] }) {
  const { actor } = useShell();
  const { toast } = useToast();
  const editable = can(actor, 'weeklyLinks.edit');
  const [blocks, setBlocks] = useState(initial);
  const [focusRow, setFocusRow] = useState<string | null>(null);
  /** What is being added right now: 'week', a week id (a row), or nothing (QA item 17). */
  const [adding, setAdding] = useState<string | null>(null);

  const reload = useCallback(() => {
    void loadWeeklyLinks().then((res) => {
      if (res.ok) setBlocks(res.data);
    });
  }, []);

  const timer = useRef<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    const soon = () => {
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(reload, 600);
    };
    void getRealtimeClient().then((supabase) => {
      if (!supabase || cancelled) return;
      const ch = supabase
        .channel(channelName('weekly-links'))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'weekly_links' }, soon)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'weekly_link_weeks' }, soon)
        .subscribe();
      cleanup = () => void supabase.removeChannel(ch);
    });
    return () => {
      cancelled = true;
      if (timer.current) window.clearTimeout(timer.current);
      cleanup?.();
    };
  }, [reload]);

  useEffect(() => {
    if (!focusRow) return;
    const el = document.querySelector<HTMLInputElement>(`[data-wlrow="${focusRow}"] input`);
    if (el) {
      el.focus();
      setFocusRow(null);
    }
  }, [blocks, focusRow]);

  async function run<T>(fn: () => Promise<ActionResult<T>>, after?: (data: T) => void, success?: string, refresh = true): Promise<void> {
    const res = await fn();
    if (!res.ok) {
      toast(res.fieldErrors ? (Object.values(res.fieldErrors)[0] ?? res.error) : res.error, { tone: 'error' });
      reload();
      return;
    }
    if (success) toast(success);
    after?.(res.data);
    if (refresh) reload();
  }

  async function addWeek() {
    setAdding('week');
    await run(
      () => addThisWeek(),
      (block) => {
        setBlocks((bs) => [block, ...bs.filter((x) => x.id !== block.id)]);
        setFocusRow('first');
        toast(`${block.label} added · fill in the first row`);
      },
      undefined,
      false,
    );
    setAdding(null);
  }

  async function addRow(weekId: string) {
    setAdding(weekId);
    await run(
      () => addWeeklyLinkRow({ weekId }),
      (d) => setFocusRow(d.id),
      'Row added',
    );
    setAdding(null);
  }

  function patchRow(rowId: string, patch: Partial<WeeklyLinkBlock['rows'][number]>) {
    setBlocks((bs) => bs.map((b) => ({ ...b, rows: b.rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)) })));
  }

  function saveText(rowId: string, field: TextField, value: string, old: string) {
    if (value === old) return;
    patchRow(rowId, { [field]: value });
    void run(() => updateWeeklyLinkRow({ id: rowId, field, value }), undefined, 'Saved · the team sees it next to their tasks');
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h2 className="page-title">Weekly links {editable ? null : <ViewOnlyBadge />}</h2>
          <p className="page-sub">
            {editable
              ? 'Click "+ Add this week\'s" every Monday · fill client type, task, platforms, keywords and topics'
              : 'View only · a lead with access and an Admin edit this page'}
          </p>
        </div>
        <div className="flex-1" />
        {editable ? (
          <Button
            variant="primary"
            disabled={adding === 'week'}
            aria-busy={adding === 'week'}
            onClick={() => void addWeek()}
          >
            {adding === 'week' ? 'Adding this week' : <>+ Add this week&apos;s</>}
          </Button>
        ) : null}
      </div>

      {blocks.length === 0 ? <div className="empty">No weekly plan yet.</div> : null}

      {blocks.map((b, bi) => (
        <section key={b.id} className="week">
          <div className="wk-h static">
            <b>{b.label}</b>
            <span className="m">
              {b.rows.length} {b.rows.length === 1 ? 'row' : 'rows'}
            </span>
            <span className="flex-1" />
            {bi === 0 ? <span className="tagx">Latest</span> : null}
          </div>
          <div className="tbl-wrap">
            <table className="tbl wlt">
              <thead>
                <tr>
                  <th scope="col" style={{ width: 150 }}>
                    Client Type
                  </th>
                  <th scope="col" style={{ width: 190 }}>
                    Task
                  </th>
                  <th scope="col">Links / Platforms</th>
                  <th scope="col" style={{ width: 250 }}>
                    Keywords
                  </th>
                  <th scope="col" style={{ width: 230 }}>
                    Topics
                  </th>
                </tr>
              </thead>
              <tbody>
                {b.rows.map((r, ri) => (
                  <tr key={r.id} data-wlrow={bi === 0 && ri === 0 ? 'first' : r.id}>
                    <td>
                      <SelectCell
                        label="Client type"
                        value={r.clientType}
                        options={CLIENT_TYPES}
                        disabled={!editable}
                        onChange={(v) => {
                          patchRow(r.id, { clientType: v });
                          void run(() => updateWeeklyLinkRow({ id: r.id, field: 'clientType', value: v as (typeof CLIENT_TYPES)[number] }), undefined, 'Client type saved');
                        }}
                      />
                    </td>
                    <td>
                      <SelectCell
                        label="Task"
                        value={r.task}
                        options={
                          WEEKLY_LINK_TASKS.includes(r.task as (typeof WEEKLY_LINK_TASKS)[number])
                            ? WEEKLY_LINK_TASKS
                            : [r.task, ...WEEKLY_LINK_TASKS]
                        }
                        disabled={!editable}
                        onChange={(v) => {
                          patchRow(r.id, { task: v });
                          void run(() => updateWeeklyLinkRow({ id: r.id, field: 'task', value: v }), undefined, 'Task saved');
                        }}
                      />
                    </td>
                    {(['platforms', 'keywords', 'topics'] as const).map((f) => (
                      <td key={f}>
                        <div className="flex items-center gap-1">
                          <input
                            className="cellin"
                            defaultValue={r[f]}
                            readOnly={!editable}
                            aria-label={f === 'platforms' ? 'Links / Platforms' : f === 'keywords' ? 'Keywords' : 'Topics'}
                            placeholder={
                              editable
                                ? f === 'platforms'
                                  ? 'Platforms or links for this week'
                                  : f === 'keywords'
                                    ? 'Keywords'
                                    : 'Topics'
                                : ''
                            }
                            onBlur={(e) => editable && saveText(r.id, f, e.target.value, r[f])}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                            }}
                          />
                          {editable && f === 'topics' ? (
                            <button
                              type="button"
                              className="rmrow"
                              aria-label="Delete row"
                              title="Delete row"
                              onClick={() => {
                                setBlocks((bs) => bs.map((x) => ({ ...x, rows: x.rows.filter((y) => y.id !== r.id) })));
                                void run(() => deleteWeeklyLinkRow({ id: r.id }), undefined, 'Row deleted');
                              }}
                            >
                              <Trash2 size={13} aria-hidden="true" />
                            </button>
                          ) : null}
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
                {b.rows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="text-muted">
                      No rows yet
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            {editable ? (
              <div className="addrowbar">
                <button
                  type="button"
                  className="addl"
                  disabled={adding === b.id}
                  aria-busy={adding === b.id}
                  onClick={() => void addRow(b.id)}
                >
                  <Plus size={12} aria-hidden="true" />
                  {adding === b.id ? 'Adding row' : 'Add row'}
                </button>
              </div>
            ) : null}
          </div>
        </section>
      ))}
    </>
  );
}

function SelectCell({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly string[];
  disabled: boolean;
  onChange: (v: string) => void;
}) {
  return (
    <label className="fsel wl">
      <select value={value} aria-label={label} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
      {disabled ? null : <ChevronDown size={11} strokeWidth={2.4} aria-hidden="true" />}
    </label>
  );
}
