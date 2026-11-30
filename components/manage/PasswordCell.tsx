'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Eye, EyeOff, KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { useToast } from '@/components/ui/Toast';
import { revealPassword, setMemberPassword, suggestPassword } from '@/lib/actions/manage';
import { copyText } from '@/lib/clipboard';

const MASK = '••••••••••';

type Note = { tone: 'ok' | 'error'; text: string } | null;

/**
 * Login password cell (spec 3.9, QA item 34). Admin only: the Manage page
 * itself is Admin only, the server action checks team.managePasswords, and
 * the database function checks is_admin() and logs every reveal and copy.
 * Eye shows or hides, copy copies, key resets (Generate new, Save, Cancel).
 * Every outcome is stated in the cell, so nothing fails silently.
 */
export function PasswordCell({ userId, name }: { userId: string; name: string }) {
  const { toast } = useToast();
  const [shown, setShown] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState<Note>(null);
  const [busy, setBusy] = useState<null | 'show' | 'copy' | 'save' | 'generate'>(null);
  const input = useRef<HTMLInputElement>(null);
  const copyTimer = useRef<number | null>(null);

  useEffect(() => () => void (copyTimer.current && window.clearTimeout(copyTimer.current)), []);
  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  /** The stored password, or null after telling the Admin why not. */
  async function fetchPassword(reason: 'reveal' | 'copy'): Promise<string | null> {
    const res = await revealPassword({ userId, reason });
    if (!res.ok) {
      setNote({ tone: 'error', text: res.error });
      return null;
    }
    if (res.data.password === null) {
      setNote({ tone: 'error', text: `No password saved for ${name} yet. Use Reset to set one.` });
      return null;
    }
    return res.data.password;
  }

  async function toggleShow() {
    if (shown !== null) {
      setShown(null);
      return;
    }
    setNote(null);
    setBusy('show');
    const pw = await fetchPassword('reveal');
    setBusy(null);
    if (pw !== null) setShown(pw);
  }

  async function copy() {
    setNote(null);
    setBusy('copy');
    // Hand the clipboard a pending value inside the click, so Safari keeps the user gesture.
    const pending = shown !== null ? Promise.resolve(shown) : fetchPassword('copy');
    const result = await copyText(pending);
    setBusy(null);
    if (result === 'empty') return;
    if (result === 'blocked') {
      setNote({ tone: 'error', text: 'The browser blocked copying. Use the eye to show it, then copy it by hand.' });
      return;
    }
    setCopied(true);
    toast(`Password for ${name} copied`);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
  }

  async function generate() {
    setBusy('generate');
    const res = await suggestPassword();
    setBusy(null);
    if (res.ok) {
      setDraft(res.data.password);
      setNote(null);
      input.current?.focus();
    } else setNote({ tone: 'error', text: res.error });
  }

  async function save() {
    if (draft.length < 8) {
      setNote({ tone: 'error', text: 'Use at least 8 characters.' });
      return;
    }
    setBusy('save');
    const res = await setMemberPassword({ userId, password: draft });
    setBusy(null);
    if (!res.ok) {
      setNote({ tone: 'error', text: res.fieldErrors?.password ?? res.error });
      return;
    }
    setEditing(false);
    setShown(draft);
    setDraft('');
    setNote({ tone: 'ok', text: 'Saved. Copy it and share it with them directly.' });
    toast(`Password reset for ${name}`);
  }

  const status = note ? (
    <span className={note.tone === 'error' ? 'err pw-note' : 'pw-note pw-ok'} role={note.tone === 'error' ? 'alert' : 'status'}>
      {note.text}
    </span>
  ) : null;

  if (editing) {
    return (
      <div className="pwc">
        <input
          ref={input}
          className="pwin"
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setNote(null);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save();
            if (e.key === 'Escape') setEditing(false);
          }}
          aria-label={`New password for ${name}`}
          aria-invalid={note?.tone === 'error' || undefined}
          autoComplete="new-password"
          spellCheck={false}
          maxLength={72}
          placeholder="At least 8 characters"
          disabled={busy === 'save'}
        />
        <Button size="sm" onClick={() => void generate()} disabled={busy !== null}>
          Generate new
        </Button>
        <Button size="sm" variant="primary" onClick={() => void save()} disabled={busy !== null || !draft}>
          {busy === 'save' ? 'Saving' : 'Save'}
        </Button>
        <Button
          size="sm"
          variant="quiet"
          disabled={busy === 'save'}
          onClick={() => {
            setEditing(false);
            setNote(null);
          }}
        >
          Cancel
        </Button>
        {status}
      </div>
    );
  }

  return (
    <div className="pwc">
      <span className="pwv" data-testid="pw-value" aria-label={shown ? `Password for ${name}` : 'Password hidden'}>
        {busy === 'show' ? 'Loading' : (shown ?? MASK)}
      </span>
      <IconButton
        label={shown ? 'Hide password' : 'Show password'}
        icon={shown ? <EyeOff size={14} /> : <Eye size={14} />}
        onClick={() => void toggleShow()}
        disabled={busy !== null}
        aria-busy={busy === 'show' || undefined}
      />
      <IconButton
        label={copied ? 'Copied' : 'Copy password'}
        icon={copied ? <Check size={14} /> : <Copy size={14} />}
        success={copied}
        tooltipOpen={copied}
        onClick={() => void copy()}
        disabled={busy !== null}
        aria-busy={busy === 'copy' || undefined}
      />
      <IconButton
        label="Reset password"
        icon={<KeyRound size={14} />}
        disabled={busy !== null}
        onClick={() => {
          setDraft('');
          setNote(null);
          setEditing(true);
        }}
      />
      {status}
    </div>
  );
}
