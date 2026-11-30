'use client';

import { useEffect, useState } from 'react';
import { channelName, getRealtimeClient } from '@/lib/supabase/client';

type LiveState = 'connecting' | 'live' | 'offline';

/**
 * LIVE indicator (QA item 29). While the Realtime connection starts it shows a
 * neutral "Connecting" state instead of a failure; green "LIVE" once
 * subscribed; "Reconnecting" only after the connection actually dropped.
 */
export function LiveIndicator() {
  const [state, setState] = useState<LiveState>('connecting');

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    void getRealtimeClient().then((supabase) => {
      if (!supabase || cancelled) return;
      const channel = supabase.channel(channelName('cadence-live')).subscribe((status) => {
        if (status === 'SUBSCRIBED') setState('live');
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setState('offline');
      });
      cleanup = () => void supabase.removeChannel(channel);
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);

  const label = state === 'live' ? 'LIVE' : state === 'connecting' ? 'Connecting' : 'Reconnecting';
  return (
    <div
      className="live"
      data-state={state}
      role="status"
      aria-live="polite"
      title={state === 'live' ? 'Live updates are on' : state === 'connecting' ? 'Starting live updates' : 'Live updates paused, reconnecting'}
    >
      <span className="dot" aria-hidden="true" />
      {label}
    </div>
  );
}
