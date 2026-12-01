'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { openDirectMessage } from '@/lib/actions/chat';
import { ChatSidebar } from './ChatSidebar';
import { GroupModal } from './GroupModal';
import type { ChatChannelItem, ChatPerson } from './ChatView';

interface Props {
  me: { id: string; name: string; shortName: string };
  channels: ChatChannelItem[];
  people: ChatPerson[];
  dms: Record<string, string>;
  unreads: Record<string, number>;
  canCreateGroup: boolean;
}

/** /chat when the person has no channel and no direct message yet: the full list, and a plain message pane. */
export function ChatEmpty({ me, channels, people, dms, unreads, canCreateGroup }: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const [groupOpen, setGroupOpen] = useState(false);

  async function openDm(userId: string) {
    const existing = dms[userId];
    if (existing) return router.push(`/chat/${existing}`);
    const res = await openDirectMessage({ userId });
    if (!res.ok) return toast(res.error, { tone: 'error' });
    router.push(`/chat/${res.data.id}`);
  }

  return (
    <div className="chat">
      <ChatSidebar
        me={me}
        channels={channels}
        people={people}
        dms={dms}
        unreads={unreads}
        currentId={null}
        online={new Set()}
        canCreateGroup={canCreateGroup}
        onCreateGroup={() => setGroupOpen(true)}
        onOpenDm={(id) => void openDm(id)}
      />
      <section className="cmain" aria-label="Team chat">
        <div className="empty">Pick a channel or a teammate to start.</div>
      </section>
      <GroupModal open={groupOpen} onClose={() => setGroupOpen(false)} me={me} people={people.filter((p) => p.active)} taken={channels.map((c) => c.name)} />
    </div>
  );
}
