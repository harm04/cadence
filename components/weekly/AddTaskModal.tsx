'use client';

import { useEffect, useState, useTransition } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { addMemberTask } from '@/lib/actions/weekly';

export interface ClientOption {
  id: string;
  code: string;
  name: string;
}

interface AddTaskModalProps {
  open: boolean;
  onClose: () => void;
  /** The new task id, so the table can point at it (QA item 17). */
  onAdded: (id: string) => void;
  /** People this user may add a task for (an Admin: every tab member; a member: only themself). */
  owners: ReadonlyArray<{ id: string; short: string }>;
  /** Clients each owner may pick: all for an Admin, assigned ones for a member. */
  clientsFor: (ownerId: string) => ClientOption[];
  defaultDue: string;
  min: string;
  max: string;
}

/** "+ Add task" / "+ Add my task": a task that is not in the Tracker, on a person's own weekly table. */
export function AddTaskModal({ open, onClose, onAdded, owners, clientsFor, defaultDue, min, max }: AddTaskModalProps) {
  const { toast } = useToast();
  const [ownerId, setOwnerId] = useState(owners[0]?.id ?? '');
  const [clientId, setClientId] = useState('');
  const [title, setTitle] = useState('');
  const [due, setDue] = useState(defaultDue);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!open) return;
    setOwnerId(owners[0]?.id ?? '');
    setClientId('');
    setTitle('');
    setDue(defaultDue);
    setErrors({});
  }, [open, owners, defaultDue]);

  const clients = ownerId ? clientsFor(ownerId) : [];

  function save() {
    start(async () => {
      const res = await addMemberTask({ ownerId, clientId: clientId || null, title, due });
      if (!res.ok) {
        setErrors({ form: res.error, ...(res.fieldErrors ?? {}) });
        return;
      }
      const who = owners.find((o) => o.id === ownerId)?.short ?? '';
      toast(`Task added to ${who}'s table`);
      onAdded(res.data.id);
      onClose();
    });
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a task"
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={pending || !title.trim()} onClick={save}>
            {pending ? 'Saving' : 'Add task'}
          </Button>
        </>
      }
    >
      <form
        className="grid gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        {owners.length > 1 ? (
          <label className="fl">
            Whose table
            <select className="inp" value={ownerId} onChange={(e) => setOwnerId(e.target.value)}>
              {owners.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.short}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="fl">
          Task
          <input
            className="inp"
            autoFocus
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="What needs doing"
          />
          {errors.title ? <span className="err">{errors.title}</span> : null}
        </label>
        <label className="fl">
          Client (optional)
          <select className="inp" value={clientId} onChange={(e) => setClientId(e.target.value)}>
            <option value="">No client</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.code}
              </option>
            ))}
          </select>
          {errors.clientId ? <span className="err">{errors.clientId}</span> : null}
        </label>
        <label className="fl">
          Deadline
          <input className="inp" type="date" value={due} min={min} max={max} onChange={(e) => setDue(e.target.value)} />
          {errors.due ? <span className="err">{errors.due}</span> : null}
        </label>
        {errors.form && !errors.title && !errors.due && !errors.clientId ? <span className="err">{errors.form}</span> : null}
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}
