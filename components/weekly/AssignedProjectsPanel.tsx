'use client';

import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Segmented } from '@/components/ui/Segmented';
import { useToast } from '@/components/ui/Toast';
import { useShell } from '@/components/shell/ShellContext';
import { can } from '@/lib/auth/permissions';
import { getAssignedProjects, setAssignment } from '@/lib/actions/weekly';
import type { AssignedProject } from '@/lib/weekly/model';

type Filter = 'all' | 'on' | 'off';

interface AssignedProjectsPanelProps {
  member: { id: string; short: string } | null;
  onClose: () => void;
  /** Called after an assignment changes, so the page can refresh its counts. */
  onChanged?: (assignedCount: number) => void;
}

/**
 * Assigned projects panel (spec 3.9): every client with a checkbox, search and
 * All / Assigned / Not assigned. Checking assigns, unchecking unassigns (Admin only).
 */
export function AssignedProjectsPanel({ member, onClose, onChanged }: AssignedProjectsPanelProps) {
  const { actor } = useShell();
  const { toast } = useToast();
  const editable = can(actor, 'clients.assign');
  const [rows, setRows] = useState<AssignedProject[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!member) return;
    let live = true;
    setRows(null);
    setError(null);
    setQuery('');
    setFilter('all');
    void getAssignedProjects({ userId: member.id }).then((res) => {
      if (!live) return;
      if (res.ok) setRows(res.data);
      else setError(res.error);
    });
    return () => {
      live = false;
    };
  }, [member]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (rows ?? []).filter(
      (r) => (filter === 'all' || (filter === 'on') === r.assigned) && (!q || `${r.name} ${r.code} ${r.type}`.toLowerCase().includes(q)),
    );
  }, [rows, query, filter]);

  const assignedCount = (rows ?? []).filter((r) => r.assigned).length;

  async function toggle(row: AssignedProject, assigned: boolean) {
    if (!member) return;
    setBusy(row.id);
    setRows((rs) => rs?.map((r) => (r.id === row.id ? { ...r, assigned } : r)) ?? null);
    const res = await setAssignment({ userId: member.id, clientId: row.id, assigned });
    setBusy(null);
    if (!res.ok) {
      setRows((rs) => rs?.map((r) => (r.id === row.id ? { ...r, assigned: !assigned } : r)) ?? null);
      toast(res.error, { tone: 'error' });
      return;
    }
    toast(assigned ? `${row.name} assigned to ${member.short} · added to their weekly table` : `${row.name} removed from ${member.short}`);
    onChanged?.(assignedCount + (assigned ? 1 : -1));
  }

  return (
    <Modal
      open={member !== null}
      onClose={onClose}
      width={620}
      title={`Assigned projects · ${member?.short ?? ''}`}
      titleAside={rows ? `${assignedCount} of ${rows.length} clients` : undefined}
      footer={
        <>
          <span className="mr-auto text-[11.5px] text-muted">
            {editable
              ? `Changes update ${member?.short ?? ''}'s weekly table right away`
              : 'View only. Ask an Admin to change assigned projects.'}
          </span>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="ptools">
        <label className="psearch">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${rows?.length ?? ''} clients`}
            aria-label="Search clients"
            autoComplete="off"
          />
        </label>
        <Segmented<Filter>
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'on', label: 'Assigned' },
            { value: 'off', label: 'Not assigned' },
          ]}
        />
      </div>
      <div className="plist">
        {error ? <p className="err p-3">{error}</p> : null}
        {!rows && !error ? <p className="p-3 text-[12px] text-muted">Loading clients</p> : null}
        {shown.map((r) => (
          <label key={r.id} className={r.assigned ? 'prow on' : 'prow'}>
            <input
              type="checkbox"
              checked={r.assigned}
              disabled={!editable || busy === r.id}
              onChange={(e) => void toggle(r, e.target.checked)}
            />
            <span className="pn">{r.name}</span>
            <span className="text-[11.5px] text-muted">
              {r.code} · {r.type}
            </span>
            <span className="flex-1" />
            <span className="text-[11.5px] text-muted">{r.open} open</span>
          </label>
        ))}
        {rows && shown.length === 0 ? <p className="p-3 text-[12px] text-muted">No clients match.</p> : null}
      </div>
    </Modal>
  );
}
