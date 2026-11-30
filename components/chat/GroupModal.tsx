'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { createChatGroup } from '@/lib/actions/chat';
import { groupNameError, slugGroupName } from '@/lib/chat/model';

interface Person {
  id: string;
  name: string;
  shortName: string;
}

/** Create group (spec 3.5): name (slugified), members; I am always included. */
export function GroupModal({ open, onClose, me, people }: { open: boolean; onClose: () => void; me: { id: string }; people: Person[] }) {
  const router = useRouter();
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setName('');
      setPicked(new Set());
      setError(null);
    }
  }, [open]);

  async function create() {
    const nameErr = groupNameError(name);
    if (nameErr) return setError(nameErr);
    if (picked.size === 0) return setError('Pick at least one teammate.');
    setBusy(true);
    const res = await createChatGroup({ name, memberIds: [...picked] });
    setBusy(false);
    if (!res.ok) return setError(res.fieldErrors ? (Object.values(res.fieldErrors)[0] ?? res.error) : res.error);
    toast(`Group #${slugGroupName(name)} created`);
    onClose();
    router.push(`/chat/${res.data.id}`);
    router.refresh();
  }

  const slug = slugGroupName(name);
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create group"
      footer={
        <>
          <Button variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" disabled={busy} onClick={() => void create()}>
            {busy ? 'Creating' : 'Create group'}
          </Button>
        </>
      }
    >
      <label className="fl">
        Group name
        <input
          className="inp"
          id="gName"
          autoFocus
          value={name}
          maxLength={60}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => e.key === 'Enter' && void create()}
          placeholder="For example GBP sprint"
        />
      </label>
      <p className="small muted" style={{ margin: '4px 0 12px' }}>
        {slug ? `Shows as #${slug}` : 'Letters, numbers and hyphens'}
      </p>
      <div className="small muted" style={{ marginBottom: 6 }}>
        Members
      </div>
      <div className="gmembers">
        {people.map((p) => {
          const mine = p.id === me.id;
          return (
            <label key={p.id}>
              <input
                type="checkbox"
                checked={mine || picked.has(p.id)}
                disabled={mine}
                onChange={(e) => {
                  setError(null);
                  setPicked((cur) => {
                    const next = new Set(cur);
                    if (e.target.checked) next.add(p.id);
                    else next.delete(p.id);
                    return next;
                  });
                }}
              />
              {p.name}
              {mine ? ' (you)' : ''}
            </label>
          );
        })}
      </div>
      {error ? (
        <p className="err" role="alert" style={{ marginTop: 10 }}>
          {error}
        </p>
      ) : null}
    </Modal>
  );
}
