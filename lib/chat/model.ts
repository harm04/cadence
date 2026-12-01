import { z } from 'zod';

/**
 * Team chat model (spec 3.5): shared Cadence cards, attachments and text
 * helpers. Pure, so the server and the browser use the same rules.
 */

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS = 8;
export const MAX_BODY = 4000;

const clientCode = z.string().regex(/^PXL-\d{3}$/);
const taskCode = z.string().regex(/^TASK-\d{3,}$/);

/** A Cadence item shared in a message. Stored by stable codes, rendered live. */
export const shareRefSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('task'), clientCode, taskCode }),
  z.object({ type: z.literal('client'), clientCode }),
  z.object({ type: z.literal('report'), reportId: z.string().uuid() }),
]);
export type ShareRef = z.infer<typeof shareRefSchema>;

export function shareKey(r: ShareRef): string {
  if (r.type === 'task') return `task:${r.clientCode}:${r.taskCode}`;
  if (r.type === 'client') return `client:${r.clientCode}`;
  return `report:${r.reportId}`;
}

export const attachmentSchema = z.object({
  path: z.string().min(3).max(400),
  name: z.string().min(1).max(200),
  size: z.number().int().positive().max(MAX_ATTACHMENT_BYTES),
  type: z.string().max(120),
});
export type Attachment = z.infer<typeof attachmentSchema>;

/** A card as the browser shows it, with the current status from the database. */
export interface LiveCard {
  key: string;
  kind: 'task' | 'client' | 'report';
  title: string;
  sub: string;
  status: string | null;
  aside: string | null;
  href: string;
  missing: boolean;
}

/** Object names are {channel_id}/{uuid}-{file name} (storage policy in policies.sql). */
export function attachmentPathOk(path: string, channelId: string): boolean {
  if (!path.startsWith(`${channelId}/`)) return false;
  const rest = path.slice(channelId.length + 1);
  return /^[0-9a-f-]{36}-[A-Za-z0-9._-]{1,120}$/.test(rest);
}

/** File name safe for a storage key: letters, numbers, dot, dash, underscore. */
export function safeFileName(name: string): string {
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name).replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'file';
  const ext =
    dot > 0
      ? name
          .slice(dot + 1)
          .replace(/[^A-Za-z0-9]+/g, '')
          .slice(0, 10)
      : '';
  return `${base.slice(0, 100)}${ext ? `.${ext}` : ''}`;
}

export function isImage(type: string): boolean {
  return /^image\/(png|jpe?g|gif|webp)$/i.test(type);
}

/** "2.4 MB", "18 KB". */
export function formatSize(bytes: number): string {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Group names become channel names: lower case words joined by hyphens. */
export function slugGroupName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * What the Create group dialog says under the name as you type (QA item 18):
 * the channel name it will become, and why it differs from what was typed.
 */
export function groupNameHint(name: string, taken: readonly string[] = []): { slug: string; note: string; error: string | null } {
  const slug = slugGroupName(name);
  if (!name.trim()) return { slug, note: 'Letters, numbers and hyphens. Spaces become hyphens.', error: null };
  const error = groupNameError(name) ?? (taken.includes(slug) ? `There is already a #${slug} channel. Pick another name.` : null);
  const changed = name.trim() !== slug;
  const note = changed ? `Shows as #${slug}. Capitals become lower case, and spaces and symbols become hyphens.` : `Shows as #${slug}`;
  return { slug, note, error };
}

export function groupNameError(name: string): string | null {
  const slug = slugGroupName(name);
  if (!name.trim()) return 'Give the group a name.';
  if (slug.length < 2 || slug.length > 40) return 'Use a group name between 2 and 40 letters or numbers.';
  return null;
}

export type TextPart = { kind: 'text'; text: string } | { kind: 'url'; text: string; href: string };

/** Splits message text into plain parts and links (http, https and www). */
export function linkify(text: string): TextPart[] {
  const parts: TextPart[] = [];
  const re = /\b(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi;
  let last = 0;
  for (const m of text.matchAll(re)) {
    let url = m[0];
    // Leave trailing punctuation outside the link.
    const trail = /[.,;:!?)\]]+$/.exec(url)?.[0] ?? '';
    if (trail) url = url.slice(0, -trail.length);
    const start = m.index ?? 0;
    if (start > last) parts.push({ kind: 'text', text: text.slice(last, start) });
    parts.push({ kind: 'url', text: url, href: url.startsWith('http') ? url : `https://${url}` });
    last = start + url.length;
  }
  if (last < text.length) parts.push({ kind: 'text', text: text.slice(last) });
  return parts;
}

/** Parses the stored jsonb arrays, dropping anything malformed. */
export function parseShared(value: unknown): ShareRef[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => {
    const r = shareRefSchema.safeParse(v);
    return r.success ? [r.data] : [];
  });
}

export function parseAttachments(value: unknown): Attachment[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => {
    const r = attachmentSchema.safeParse(v);
    return r.success ? [r.data] : [];
  });
}

/** The reverse of shareKey, for refreshing live cards. */
export function keyToRef(key: string): ShareRef | null {
  const [type, a, b] = key.split(':');
  const candidate =
    type === 'task' ? { type, clientCode: a, taskCode: b } : type === 'client' ? { type, clientCode: a } : { type, reportId: a };
  const r = shareRefSchema.safeParse(candidate);
  return r.success ? r.data : null;
}

/** "Today, 29 Nov 2026" style day label for a YYYY-MM-DD day. */
export function dayLabel(day: string, today: string, yesterday: string, formatted: string): string {
  if (day === today) return `Today, ${formatted}`;
  if (day === yesterday) return `Yesterday, ${formatted}`;
  return formatted;
}

/**
 * Where /chat opens: #general; else a conversation with unread messages (channels or direct messages);
 * else the first conversation I belong to, channels before direct messages; else null (show the chat shell).
 * `list` is in creation order and holds only what this person can see.
 */
export function chooseChatLanding(
  list: ReadonlyArray<{ id: string; name: string | null; isDm: boolean }>,
  unreads: Readonly<Record<string, number>>,
): string | null {
  const general = list.find((c) => !c.isDm && c.name === 'general');
  if (general) return general.id;
  const unread = list.find((c) => (unreads[c.id] ?? 0) > 0);
  if (unread) return unread.id;
  return (list.find((c) => !c.isDm) ?? list[0])?.id ?? null;
}
