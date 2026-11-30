'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { channelName, getBrowserClient, getRealtimeClient } from '@/lib/supabase/client';
import { getChatSound, onChatSound, openChannelId, playChime } from '@/lib/chat/chime';

/**
 * Team chat unread count. Starts from the server count, then refreshes
 * whenever a message arrives in one of my channels or I read a channel.
 * A new message in a channel that is not open plays the chime (if sound is
 * on) and shows a browser notification (if allowed) on every page (spec 3.5).
 */
export function UnreadBadge({ userId, initial, sound }: { userId: string; initial: number; sound: boolean }) {
  const [count, setCount] = useState(initial);
  const pathname = usePathname();
  const pathRef = useRef(pathname);
  const soundRef = useRef(getChatSound(sound));

  useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);
  useEffect(() => {
    soundRef.current = getChatSound(sound);
    return onChatSound((on) => {
      soundRef.current = on;
    });
  }, [sound]);

  const refresh = useCallback(async () => {
    const supabase = getBrowserClient();
    if (!supabase) return;
    const { data, error } = await supabase.rpc('my_unread_count');
    if (!error && typeof data === 'number') setCount(data);
  }, []);

  useEffect(() => setCount(initial), [initial]);

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    void getRealtimeClient().then((supabase) => {
      if (!supabase || cancelled) return;
      const channel = supabase
        .channel(channelName(`unread-${userId}`))
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (payload) => {
          void refresh();
          const row = payload.new as { channel_id?: string; sender_id?: string; body?: string | null };
          if (!row.channel_id || row.sender_id === userId) return;
          const open = openChannelId(pathRef.current) === row.channel_id && document.visibilityState === 'visible';
          if (open) return;
          if (soundRef.current) playChime();
          if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && document.visibilityState !== 'visible') {
            try {
              const n = new Notification('New message in Team chat', {
                body: (row.body ?? 'Shared an item or a file').slice(0, 140),
                tag: row.channel_id,
              });
              n.onclick = () => {
                window.focus();
                window.location.href = `/chat/${row.channel_id}`;
              };
            } catch {
              // Notifications are optional.
            }
          }
        })
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'chat_members',
            filter: `user_id=eq.${userId}`,
          },
          () => void refresh(),
        )
        .subscribe();
      cleanup = () => void supabase.removeChannel(channel);
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [userId, refresh]);

  if (count <= 0) return null;
  return (
    <b className="ub" aria-label={`${count} unread`}>
      {count > 99 ? '99+' : count}
    </b>
  );
}
