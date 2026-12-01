import { redirect } from 'next/navigation';
import { requireCan } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { chooseChatLanding } from '@/lib/chat/model';
import { PageHeader } from '@/components/shell/ShellContext';
import { ChatEmpty } from '@/components/chat/ChatEmpty';
import type { ChatChannelItem, ChatPerson } from '@/components/chat/ChatView';

export const metadata = { title: 'Team chat' };

/**
 * /chat opens #general, else a conversation with unread messages, else any
 * conversation (channel or direct message). Only a person with none sees the
 * chat shell, with the full channel and direct message lists.
 */
export default async function ChatIndex() {
  const supabase = await createClient();
  const [user, { data: channels }, { data: unreads }] = await Promise.all([
    requireCan('chat.use'),
    supabase.from('chat_channels').select('id, name, is_dm, is_group, created_at').order('created_at'),
    supabase.rpc('my_channel_unreads'),
  ]);
  const all = channels ?? [];
  const unreadMap = (unreads as Record<string, number> | null) ?? {};
  const landing = chooseChatLanding(
    all.map((c) => ({ id: c.id, name: c.name, isDm: c.is_dm })),
    unreadMap,
  );
  if (landing) redirect(`/chat/${landing}`);

  const { data: team } = await supabase.from('team_public').select('id, name, short_name, avatar_color, is_active').order('sort_order');
  const people: ChatPerson[] = (team ?? []).map((p) => ({ id: p.id, name: p.name, shortName: p.short_name, color: p.avatar_color, active: p.is_active }));
  const list: ChatChannelItem[] = all.filter((c) => !c.is_dm && c.name).map((c) => ({ id: c.id, name: c.name ?? '', isGroup: c.is_group, memberIds: [] }));
  return (
    <>
      <PageHeader title="Team chat" subtitle="Channels, groups and direct messages for the Pixelizt team" />
      <ChatEmpty
        me={{ id: user.id, name: user.name, shortName: user.shortName }}
        channels={list}
        people={people}
        dms={{}}
        unreads={unreadMap}
        canCreateGroup
      />
    </>
  );
}
