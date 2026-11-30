'use client';

import { useState, useTransition } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { cx } from '@/components/ui/cx';
import { addWeeklyLink, removeWeeklyLink } from '@/lib/actions/weekly';
import { httpLabel, linkIsOk } from '@/lib/tracker/detail';
import type { WeeklyLink } from '@/lib/weekly/model';

interface EvidenceCellProps {
  target: { kind: 'entry' | 'own'; id: string };
  links: readonly WeeklyLink[];
  canAdd: boolean;
  canRemove: (link: WeeklyLink) => boolean;
  onChanged: () => void;
}

/** Evidence links for one weekly row: one or many, each with its HTTP code, plus "+ Add link". */
export function EvidenceCell({ target, links, canAdd, canRemove, onChanged }: EvidenceCellProps) {
  const { toast } = useToast();
  const [adding, setAdding] = useState(false);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function submit() {
    const url = value.trim();
    if (!url) return;
    setError(null);
    start(async () => {
      const res = await addWeeklyLink({ target, url });
      if (!res.ok) {
        setError(res.fieldErrors?.url ?? res.error);
        return;
      }
      setValue('');
      setAdding(false);
      toast(
        res.data.status >= 200 && res.data.status < 300
          ? 'Proof link added'
          : `Proof link added · check returned ${httpLabel(res.data.status)}`,
      );
      onChanged();
    });
  }

  function remove(link: WeeklyLink) {
    start(async () => {
      const res = await removeWeeklyLink({ linkId: link.id });
      if (!res.ok) {
        toast(res.error, { tone: 'error' });
        return;
      }
      toast('Proof link removed');
      onChanged();
    });
  }

  return (
    <div className="evl">
      {links.map((l) => {
        const ok = linkIsOk(l.http);
        const unknown = l.http === null;
        return (
          <div key={l.id} className="evc">
            <span className={cx('d', !ok && (unknown ? 'unk' : 'bad'))} aria-hidden="true" />
            <a className="u" href={l.url} target="_blank" rel="noopener noreferrer nofollow" title={l.url}>
              {l.url.replace(/^https?:\/\//i, '')}
            </a>
            <span className={cx('code', !ok && (unknown ? 'unk' : 'bad'))}>{httpLabel(l.http)}</span>
            {canRemove(l) ? (
              <button
                type="button"
                className="rm"
                aria-label={`Remove link ${l.url}`}
                title="Remove link"
                disabled={pending}
                onClick={() => remove(l)}
              >
                <X size={13} aria-hidden="true" />
              </button>
            ) : null}
          </div>
        );
      })}
      {links.length === 0 && !canAdd ? <span className="text-[11.5px] text-muted">No proof links yet</span> : null}
      {canAdd ? (
        adding ? (
          <>
            <div className="addrow">
              <input
                autoFocus
                type="url"
                inputMode="url"
                value={value}
                placeholder="Paste a link, press Enter"
                aria-label="New proof link"
                onChange={(e) => setValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    submit();
                  }
                  if (e.key === 'Escape') setAdding(false);
                }}
              />
              <Button size="sm" variant="primary" disabled={pending || !value.trim()} onClick={submit}>
                {pending ? 'Checking' : 'Add'}
              </Button>
              <Button size="sm" variant="quiet" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
            {error ? (
              <span className="err" role="alert">
                {error}
              </span>
            ) : null}
          </>
        ) : (
          <button
            type="button"
            className="addl"
            onClick={() => {
              setError(null);
              setAdding(true);
            }}
          >
            <Plus size={12} aria-hidden="true" />
            Add link
          </button>
        )
      ) : null}
    </div>
  );
}
