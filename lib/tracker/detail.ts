/**
 * Shape of public.entry_detail() (task drawer data) and the text for each
 * activity line. Pure: safe on the server and in the browser.
 */

export type { ActivityItem, EntryDetail, EvidenceLink } from './schema';
import type { ActivityItem } from './schema';

function val(obj: Record<string, unknown> | null, key: string): string | null {
  const v = obj?.[key];
  if (v === null || v === undefined) return null;
  return typeof v === 'string' ? v : String(v);
}

/** One activity line as plain parts, so the drawer can bold the new value. */
export interface ActivityText {
  text: string;
  value?: string;
  tail?: string;
}

export function describeActivity(a: ActivityItem): ActivityText {
  if (a.action === 'comment') return { text: 'commented:', value: a.message ?? '' };
  if (a.entityType === 'evidence_links') {
    if (a.action === 'created') return { text: 'added a proof link', value: val(a.after, 'url') ?? '' };
    if (a.action === 'deleted') return { text: 'removed a proof link', value: val(a.before, 'url') ?? '' };
    const code = val(a.after, 'http_status');
    return code ? { text: 'checked a proof link:', value: `HTTP ${code}` } : { text: 'updated a proof link' };
  }
  switch (a.action) {
    case 'status_changed': {
      const s = val(a.after, 'status');
      return s ? { text: 'set status to', value: s } : { text: 'cleared the status' };
    }
    case 'lead_approval_changed': {
      const s = val(a.after, 'lead_approval');
      return s ? { text: 'set Lead to', value: s } : { text: 'cleared the Lead approval' };
    }
    case 'admin_approval_changed': {
      const s = val(a.after, 'admin_approval');
      if (!s) return { text: 'cleared the Admin approval' };
      const done = val(a.after, 'status') === 'Done' ? ' · Tracker marked Done' : '';
      return { text: 'set Admin to', value: s, tail: done };
    }
    case 'notes_changed':
      return { text: 'updated the notes' };
    case 'client_visible_changed':
      return {
        text: val(a.after, 'client_visible') === 'true' ? 'made this visible on the client portal' : 'hid this from the client portal',
      };
    case 'created':
      return { text: 'created this cell' };
    default:
      return { text: 'updated this cell' };
  }
}

/** Short HTTP label for an evidence link: "200", "404", "Not checked" or "No reply". */
export function httpLabel(code: number | null): string {
  if (code === null) return 'Not checked';
  if (code === 0) return 'No reply';
  return String(code);
}

export function linkIsOk(code: number | null): boolean {
  return code !== null && code >= 200 && code < 300;
}
