import { notFound } from 'next/navigation';
import { requireCan } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { loadChannelMessages, type ChatPage } from '@/lib/actions/chat';
import { PageHeader } from '@/components/shell/ShellContext';
import { ChatView, type ChatChannelItem, type ChatPerson } from '@/components/chat/ChatView';

export const metadata = { title: 'Team chat' };

export default async function ChatChannelPage({ params }: { params: Promise<{ channelId: string }> }) {
  const { channelId } = await params;
  const user = await requireCan('chat.use');
  if (!/^[0-9a-f-]{36}$/i.test(channelId)) notFound();
  const supabase = await createClient();

  // RLS returns only channels this user belongs to.
  const [{ data: channels }, { data: team }, { data: unreads }] = await Promise.all([
    supabase.from('chat_channels').select('id, name, is_dm, is_group, created_at').order('created_at'),
    supabase.from('team_public').select('id, name, short_name, avatar_color, is_active').order('sort_order'),
    supabase.rpc('my_channel_unreads'),
  ]);
  const all = channels ?? [];
  const ids = all.map((c) => c.id);
  const { data: members } = ids.length
    ? await supabase.from('chat_members').select('channel_id, user_id').in('channel_id', ids)
    : { data: [] };

  const membersOf = new Map<string, string[]>();
  for (const m of members ?? []) membersOf.set(m.channel_id, [...(membersOf.get(m.channel_id) ?? []), m.user_id]);

  const list: ChatChannelItem[] = all
    .filter((c) => !c.is_dm && c.name)
    .map((c) => ({ id: c.id, name: c.name ?? '', isGroup: c.is_group, memberIds: membersOf.get(c.id) ?? [] }));
  const dms: Record<string, string> = {};
  for (const c of all.filter((x) => x.is_dm)) {
    const other = (membersOf.get(c.id) ?? []).find((id) => id !== user.id);
    if (other) dms[other] = c.id;
  }
  const people: ChatPerson[] = (team ?? []).map((p) => ({
    id: p.id,
    name: p.name,
    shortName: p.short_name,
    color: p.avatar_color,
    active: p.is_active,
  }));

  const current = all.find((c) => c.id === channelId);
  if (!current) notFound();
  const dmWith = current.is_dm ? people.find((p) => p.id === (membersOf.get(current.id) ?? []).find((id) => id !== user.id)) : undefined;

  const first = await loadChannelMessages({ channelId });
  const initial: ChatPage = first.ok ? first.data : { messages: [], cards: {}, hasMore: false };
  await supabase.rpc('mark_channel_read', { p_channel_id: channelId });
  const unreadMap = { ...((unreads as Record<string, number> | null) ?? {}) };
  delete unreadMap[channelId];

  return (
    <>
      <PageHeader title="Team chat" subtitle="Channels, groups and direct messages for the Pixelizt team" />
      <ChatView
        key={channelId}
        me={{ id: user.id, name: user.name, shortName: user.shortName }}
        channels={list}
        people={people}
        dms={dms}
        current={{
          id: current.id,
          isDm: current.is_dm,
          title: current.is_dm ? (dmWith?.shortName ?? 'Direct message') : `#${current.name}`,
          memberCount: (membersOf.get(current.id) ?? []).length,
        }}
        initial={initial}
        initialUnreads={unreadMap}
        sound={user.chatSound}
        canCreateGroup
      />
    </>
  );
}
