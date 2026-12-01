'use client';

import { useEffect, useState } from 'react';
import { Bell, X } from 'lucide-react';

const KEY = 'cadence:notify-banner';

/**
 * Asks once, near the top of the page, to turn on desktop notifications for
 * new chat messages. The browser only allows the request from a click, so
 * this is a banner with an Enable button. It never comes back once the
 * permission is granted or denied, or the banner is dismissed.
 */
export function NotifyBanner() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (typeof Notification === 'undefined' || Notification.permission !== 'default') return;
    try {
      if (localStorage.getItem(KEY)) return;
    } catch {
      // Storage can be blocked; show the banner for this visit.
    }
    setShow(true);
  }, []);

  function done() {
    try {
      localStorage.setItem(KEY, 'done');
    } catch {
      // Remembering is optional.
    }
    setShow(false);
  }

  async function enable() {
    try {
      await Notification.requestPermission();
    } finally {
      done();
    }
  }

  if (!show) return null;
  return (
    <div className="notify-banner" role="region" aria-label="Desktop notifications">
      <Bell size={14} aria-hidden="true" />
      <span>Turn on desktop notifications for new chat messages</span>
      <button type="button" className="btn btn-primary" onClick={() => void enable()}>
        Enable
      </button>
      <button type="button" className="xbtn" aria-label="Dismiss" onClick={done}>
        <X size={14} strokeWidth={2.4} aria-hidden="true" />
      </button>
    </div>
  );
}
