'use client';

import { useEffect, useState } from 'react';
import { channelName, getRealtimeClient } from '@/lib/supabase/client';

/**
 * LIVE indicator: the dot is green only while the Supabase Realtime
 * connection is actually subscribed, grey otherwise.
 */
export function LiveIndicator() {
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    void getRealtimeClient().then((supabase) => {
      if (!supabase || cancelled) return;
      const channel = supabase.channel(channelName('cadence-live')).subscribe((status) => {
        setConnected(status === 'SUBSCRIBED');
      });
      cleanup = () => void supabase.removeChannel(channel);
    });
    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, []);

  return (
    <div
      className="live"
      data-state={connected ? 'live' : 'offline'}
      title={connected ? 'Live updates are on' : 'Connecting to live updates'}
    >
      <span className="dot" aria-hidden="true" />
      LIVE
      <span className="sr-only">{connected ? 'connected' : 'not connected yet'}</span>
    </div>
  );
}
