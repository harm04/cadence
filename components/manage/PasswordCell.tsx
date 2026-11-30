'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { useToast } from '@/components/ui/Toast';
import { revealPassword, setMemberPassword, suggestPassword } from '@/lib/actions/manage';

const MASK = '••••••••••';

/**
 * Login password cell (spec 3.9): masked, then icon buttons only. Eye shows or
 * hides, copy copies ("Copied" with a check for 1.6s), key changes it inline
 * (Generate new, Save, Cancel; at least 8 characters). Every reveal, copy and
 * change is logged on the server.
 */
export function PasswordCell({ userId, name }: { userId: string; name: string }) {
  const { toast } = useToast();
  const [shown, setShown] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => () => void (copyTimer.current && window.clearTimeout(copyTimer.current)), []);
  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  async function toggleShow() {
    if (shown !== null) {
      setShown(null);
      return;
    }
    setBusy(true);
    const res = await revealPassword({ userId, reason: 'reveal' });
    setBusy(false);
    if (!res.ok) return toast(res.error, { tone: 'error' });
    if (res.data.password === null) return toast(`No password saved for ${name} yet. Use the key to set one.`);
    setShown(res.data.password);
  }

  async function copy() {
    setBusy(true);
    const res = await revealPassword({ userId, reason: 'copy' });
    setBusy(false);
    if (!res.ok) return toast(res.error, { tone: 'error' });
    if (res.data.password === null) return toast(`No password saved for ${name} yet. Use the key to set one.`);
    try {
      await navigator.clipboard.writeText(res.data.password);
    } catch {
      return toast('The browser blocked copying. Use the eye to show it instead.', { tone: 'error' });
    }
    setCopied(true);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
  }

  async function generate() {
    const res = await suggestPassword();
    if (res.ok) {
      setDraft(res.data.password);
      setError(null);
      input.current?.focus();
    } else toast(res.error, { tone: 'error' });
  }

  async function save() {
    if (draft.length < 8) {
      setError('Use at least 8 characters.');
      return;
    }
    setBusy(true);
    const res = await setMemberPassword({ userId, password: draft });
    setBusy(false);
    if (!res.ok) {
      setError(res.fieldErrors?.password ?? res.error);
      return;
    }
    setEditing(false);
    setShown(null);
    setDraft('');
    toast(`Password changed for ${name}. Share it with them directly.`);
  }

  if (editing) {
    return (
      <div className="pwc">
        <input
          ref={input}
          className="pwin"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save();
            if (e.key === 'Escape') setEditing(false);
          }}
          aria-label={`New password for ${name}`}
          autoComplete="new-password"
          spellCheck={false}
          placeholder="At least 8 characters"
        />
        <Button size="sm" onClick={() => void generate()} disabled={busy}>
          Generate new
        </Button>
        <Button size="sm" variant="primary" onClick={() => void save()} disabled={busy || !draft}>
          Save
        </Button>
        <Button size="sm" variant="quiet" onClick={() => setEditing(false)}>
          Cancel
        </Button>
        {error ? (
          <span className="err w-full" role="alert">
            {error}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <div className="pwc">
      <span className="pwv" aria-label={shown ? `Password for ${name}` : 'Password hidden'}>
        {shown ?? MASK}
      </span>
      <IconButton
        label={shown ? 'Hide password' : 'Show password'}
        icon={shown ? <EyeOff size={14} /> : <Eye size={14} />}
        onClick={() => void toggleShow()}
        disabled={busy}
      />
      <IconButton
        label={copied ? 'Copied' : 'Copy password'}
        icon={copied ? <Check size={14} /> : <Copy size={14} />}
        success={copied}
        tooltipOpen={copied}
        onClick={() => void copy()}
        disabled={busy}
      />
      <IconButton
        label="Change password"
        icon={<KeyRound size={14} />}
        onClick={() => {
          setDraft('');
          setError(null);
          setEditing(true);
        }}
      />
    </div>
  );
}
