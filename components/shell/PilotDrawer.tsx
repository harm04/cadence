'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { pilotPromptsFor } from '@/lib/nav';
import { Button } from '@/components/ui/Button';
import { Drawer } from '@/components/ui/Drawer';
import { useShell } from './ShellContext';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  links?: { label: string; href: string }[];
  error?: boolean;
}

/**
 * Pilot drawer (spec 7): the one AI surface, opened only from the top bar.
 * Sends to POST /api/pilot, which checks authority on the server.
 */
export function PilotDrawer() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, pilotOpen, setPilotOpen, taskDrawerOpen } = useShell();
  const [text, setText] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [busy, setBusy] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);
  const admin = user.role === 'admin';
  const prompts = pilotPromptsFor(pathname, admin);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, busy]);

  async function send(raw: string) {
    const message = raw.trim();
    if (!message || busy) return;
    const history = turns
      .filter((t) => !t.error)
      .slice(-8)
      .map(({ role, content }) => ({ role, content }));
    setTurns((t) => [...t, { role: 'user', content: message }]);
    setText('');
    setBusy(true);
    try {
      const res = await fetch('/api/pilot', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message, page: pathname, history }),
      });
      const json = (await res.json().catch(() => ({}))) as { reply?: string; error?: string; changed?: boolean; links?: Turn['links'] };
      if (!res.ok || !json.reply) {
        setTurns((t) => [...t, { role: 'assistant', content: json.error ?? 'Pilot could not answer. Try again.', error: true }]);
        return;
      }
      setTurns((t) => [...t, { role: 'assistant', content: json.reply as string, links: json.links }]);
      if (json.changed) router.refresh();
    } catch {
      setTurns((t) => [
        ...t,
        { role: 'assistant', content: 'Pilot could not be reached. Check your connection and try again.', error: true },
      ]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer
      open={pilotOpen}
      onClose={() => setPilotOpen(false)}
      variant="pilot"
      besideTaskDrawer={taskDrawerOpen}
      leading={
        <span className="ai-sk" aria-hidden="true">
          <MessageCircle size={15} strokeWidth={2} />
        </span>
      }
      title="Pilot · Pixelizt AI"
      subtitle={`Signed in as ${user.name} · ${admin ? 'Admin, can change anything' : 'Team Member, own table only'}`}
      bodyClassName="flex flex-col gap-3"
      footerClassName="ai-f"
      footer={
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send(text);
          }}
        >
          <div className="qchips" aria-label="Suggested prompts">
            {prompts.map((p) => (
              <button key={p} type="button" className="qchip" disabled={busy} onClick={() => void send(p)}>
                {p}
              </button>
            ))}
          </div>
          <div className="ai-in">
            <input
              aria-label="Message Pilot"
              placeholder="Ask or tell Pilot what to change…"
              value={text}
              maxLength={1000}
              onChange={(e) => setText(e.target.value)}
              data-autofocus
            />
            <Button type="submit" variant="primary" disabled={busy || !text.trim()}>
              {busy ? 'Working' : 'Send'}
            </Button>
          </div>
        </form>
      }
    >
      <div role="log" aria-live="polite" aria-busy={busy} className="ai-log" ref={logRef}>
        {turns.length === 0 ? (
          <p className="ai-hint">
            Ask about overdue tasks, broken proof links, clients at risk or missing reports, or tell Pilot what to change.
          </p>
        ) : null}
        {turns.map((t, i) => (
          <div key={i} className={`ai-msg ${t.role === 'user' ? 'mine' : 'bot'} ${t.error ? 'err' : ''}`}>
            <div className="ai-who">{t.role === 'user' ? 'You' : 'Pilot'}</div>
            <div className="ai-text">{t.content}</div>
            {t.links?.length ? (
              <div className="ai-links">
                {t.links.map((l) => (
                  <Link key={l.href} href={l.href} className="btn btn-quiet btn-sm">
                    {l.label}
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
        ))}
        {busy ? <div className="ai-msg bot ai-wait">Pilot is checking Cadence</div> : null}
      </div>
    </Drawer>
  );
}
