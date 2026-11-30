'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { deletePlaybookEntry, savePlaybookEntry } from '@/lib/actions/ops';

export interface Entry {
  id: string;
  title: string;
  body: string;
}

type Kind = 'rule' | 'playbook' | 'checklist';

const NOUN: Record<Kind, string> = { rule: 'rule', playbook: 'playbook entry', checklist: 'checklist' };

/** Add, edit or remove a rule, playbook entry or checklist (Admin). */
export function EntryEditor({ kind, entry, open, onClose }: { kind: Kind; entry: Entry | null; open: boolean; onClose: () => void }) {
  const router = useRouter();
  const { toast } = useToast();
  const [title, setTitle] = useState(entry?.title ?? '');
  const [body, setBody] = useState(entry?.body ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const res = await savePlaybookEntry({ id: entry?.id ?? null, kind, title, body });
    setBusy(false);
    if (!res.ok) {
      setError(Object.values(res.fieldErrors ?? {})[0] ?? res.error);
      return;
    }
    toast(entry ? 'Saved' : `New ${NOUN[kind]} added`);
    onClose();
    router.refresh();
  }

  async function remove() {
    if (!entry) return;
    setBusy(true);
    const res = await deletePlaybookEntry({ id: entry.id, kind });
    setBusy(false);
    if (!res.ok) {
      setError(Object.values(res.fieldErrors ?? {})[0] ?? res.error);
      return;
    }
    toast(`Removed ${entry.title}`);
    onClose();
    router.refresh();
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={entry ? `Edit ${NOUN[kind]}` : `Add ${NOUN[kind]}`}
      footer={
        <>
          {entry ? (
            <Button variant="danger" onClick={() => void remove()} disabled={busy}>
              Remove
            </Button>
          ) : null}
          <span className="flex-1" />
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void save()} disabled={busy}>
            {busy ? 'Saving' : 'Save'}
          </Button>
        </>
      }
    >
      <label className="fl" htmlFor="entTitle">
        Title
      </label>
      <input id="entTitle" className="inp" value={title} maxLength={120} onChange={(e) => {
          setTitle(e.target.value);
          setError(null);
        }}
      />
      <label className="fl" htmlFor="entBody" style={{ marginTop: 12 }}>
        {kind === 'checklist' ? 'Items, one per line' : 'Text'}
      </label>
      <textarea
        id="entBody"
        className="inp"
        rows={kind === 'checklist' ? 6 : 4}
        value={body}
        maxLength={2000}
        onChange={(e) => {
          setBody(e.target.value);
          setError(null);
        }}
      />
      {error ? (
        <p className="err" role="alert">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}

/** A card of rules or playbook entries. Admin sees Edit on each row and Add in the header. */
export function EntryCard({
  kind,
  title,
  entries,
  editor,
  numbered,
}: {
  kind: 'rule' | 'playbook';
  title: string;
  entries: Entry[];
  editor: boolean;
  numbered?: boolean;
}) {
  const [editing, setEditing] = useState<Entry | 'new' | null>(null);
  return (
    <section className="card">
      <div className="card-head">
        <span>{title}</span>
        <span className="cnt2">{entries.length}</span>
        <span className="flex-1" />
        {editor ? (
          <Button variant="quiet" size="sm" onClick={() => setEditing('new')}>
            Add
          </Button>
        ) : null}
      </div>
      <div className="card-body">
        {entries.length === 0 ? <p className="small muted">Nothing here yet</p> : null}
        {entries.map((e, i) => (
          <div className="jrow ent" key={e.id}>
            {numbered ? <span className="ent-n">{i + 1}</span> : null}
            <div className="flex-1">
              <div className="jt1">{e.title}</div>
              <p className="jt2">{e.body}</p>
            </div>
            {editor ? (
              <Button variant="quiet" size="sm" aria-label={`Edit ${e.title}`} onClick={() => setEditing(e)}>
                Edit
              </Button>
            ) : null}
          </div>
        ))}
      </div>
      {editing ? (
        <EntryEditor
          key={editing === 'new' ? 'new' : editing.id}
          kind={kind}
          entry={editing === 'new' ? null : editing}
          open
          onClose={() => setEditing(null)}
        />
      ) : null}
    </section>
  );
}
