'use client';

import Link from 'next/link';
import { Hash, Plus } from 'lucide-react';
import type { ChatChannelItem, ChatPerson } from './ChatView';

interface Props {
  me: { id: string };
  channels: ChatChannelItem[];
  people: ChatPerson[];
  dms: Record<string, string>;
  unreads: Record<string, number>;
  /** The open conversation, or null when none is open. */
  currentId: string | null;
  online: Set<string>;
  canCreateGroup: boolean;
  onCreateGroup: () => void;
  onOpenDm: (userId: string) => void;
}

/** The conversation list: channels, Create group and Direct messages. Shared by the chat and its empty state. */
export function ChatSidebar({ me, channels, people, dms, unreads, currentId, online, canCreateGroup, onCreateGroup, onOpenDm }: Props) {
  return (
    <aside className="cside" aria-label="Conversations">
        <div className="csec">
          <span>Channels</span>
        </div>
        {channels.map((c) => {
          const n = unreads[c.id] ?? 0;
          return (
            <Link
              key={c.id}
              href={`/chat/${c.id}`}
              className={`citem ${c.id === currentId ? 'on' : ''} ${n ? 'unr' : ''}`}
              aria-current={c.id === currentId ? 'page' : undefined}
            >
              <Hash aria-hidden="true" />
              <span className="grow">{c.name}</span>
              {n ? (
                <b className="ub" aria-label={`${n} unread`}>
                  {n > 99 ? '99+' : n}
                </b>
              ) : null}
            </Link>
          );
        })}
        {canCreateGroup ? (
          <button type="button" className="citem add" onClick={() => onCreateGroup()}>
            <Plus aria-hidden="true" />
            <span>Create group</span>
          </button>
        ) : null}
        <div className="csec">
          <span>Direct messages</span>
        </div>
        {people
          .filter((p) => p.id !== me.id && p.active)
          .map((p) => {
            const chId = dms[p.id];
            const n = chId ? (unreads[chId] ?? 0) : 0;
            const on = chId === currentId;
            return (
              <button
                key={p.id}
                type="button"
                className={`citem ${on ? 'on' : ''} ${n ? 'unr' : ''}`}
                aria-current={on ? 'page' : undefined}
                onClick={() => onOpenDm(p.id)}
              >
                <span className={`pres ${online.has(p.id) ? 'on' : ''}`} aria-label={online.has(p.id) ? 'Online' : 'Away'} />
                <span className="grow">{p.shortName}</span>
                {n ? (
                  <b className="ub" aria-label={`${n} unread`}>
                    {n}
                  </b>
                ) : null}
              </button>
            );
          })}
    </aside>
  );
}
