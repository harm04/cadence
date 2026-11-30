'use server';

import { z } from 'zod';
import { assertCan, can } from '@/lib/auth/permissions';
import { createClient, type ServerSupabase } from '@/lib/supabase/server';
import {
  attachmentPathOk,
  attachmentSchema,
  isImage,
  MAX_ATTACHMENTS,
  MAX_BODY,
  parseAttachments,
  parseShared,
  shareKey,
  shareRefSchema,
  slugGroupName,
  type LiveCard,
  type ShareRef,
} from '@/lib/chat/model';
import { dbError, requireStaffAction } from './shared';
import { fail, fromUnknownError, fromZodError, ok, type ActionResult } from './result';

/**
 * Team chat (spec 3.5). Every read and write runs with the signed-in user's
 * session, so Postgres RLS limits it to channels the user belongs to.
 */

const uuid = z.string().uuid();
const PAGE = 60;

export interface ChatAttachmentView {
  name: string;
  size: number;
  type: string;
  image: boolean;
  url: string | null;
}

export interface ChatMessageView {
  id: string;
  channelId: string;
  senderId: string;
  body: string;
  createdAt: string;
  /** Set when the sender edited the text (QA item 32). */
  editedAt: string | null;
  cards: string[];
  attachments: ChatAttachmentView[];
}

export interface ChatPage {
  messages: ChatMessageView[];
  cards: Record<string, LiveCard>;
  hasMore: boolean;
}

type MessageRow = {
  id: string;
  channel_id: string;
  sender_id: string;
  body: string | null;
  created_at: string;
  edited_at: string | null;
  shared_entities: unknown;
  attachments: unknown;
};

async function resolve(supabase: ServerSupabase, refs: ShareRef[]): Promise<Record<string, LiveCard>> {
  const out: Record<string, LiveCard> = {};
  if (!refs.length) return out;
  const tasks = refs.filter((r): r is Extract<ShareRef, { type: 'task' }> => r.type === 'task');
  const clientsOnly = refs.filter((r): r is Extract<ShareRef, { type: 'client' }> => r.type === 'client');
  const reports = refs.filter((r): r is Extract<ShareRef, { type: 'report' }> => r.type === 'report');
  const clientCodes = [...new Set([...tasks.map((t) => t.clientCode), ...clientsOnly.map((c) => c.clientCode)])];
  const taskCodes = [...new Set(tasks.map((t) => t.taskCode))];

  const [{ data: clients }, { data: masters }, { data: reps }] = await Promise.all([
    clientCodes.length
      ? supabase.from('clients').select('id, client_code, name, client_type').in('client_code', clientCodes)
      : Promise.resolve({ data: [] as { id: string; client_code: string; name: string; client_type: string }[] }),
    taskCodes.length
      ? supabase.from('tasks_master').select('id, task_code, title, phase_name, owner_label').in('task_code', taskCodes)
      : Promise.resolve({ data: [] as { id: string; task_code: string; title: string; phase_name: string; owner_label: string }[] }),
    reports.length
      ? supabase
          .from('client_reports')
          .select('id, client_id, report_type, month_label, file_name, file_url, status')
          .in(
            'id',
            reports.map((r) => r.reportId),
          )
      : Promise.resolve({
          data: [] as {
            id: string;
            client_id: string;
            report_type: string;
            month_label: string;
            file_name: string | null;
            file_url: string | null;
            status: string;
          }[],
        }),
  ]);
  const byCode = new Map((clients ?? []).map((c) => [c.client_code, c]));
  const byTask = new Map((masters ?? []).map((t) => [t.task_code, t]));

  const countIds = (clients ?? []).filter((c) => clientsOnly.some((r) => r.clientCode === c.client_code)).map((c) => c.id);
  const taskClientIds = (clients ?? []).filter((c) => tasks.some((t) => t.clientCode === c.client_code)).map((c) => c.id);
  const taskIds = (masters ?? []).map((m) => m.id);
  const [{ data: entries }, { data: taskEntries }, { data: reportClients }] = await Promise.all([
    countIds.length
      ? supabase.from('tracker_entries').select('client_id, task_id, status').in('client_id', countIds).in('status', ['Done', 'Due'])
      : Promise.resolve({ data: [] as { client_id: string; task_id: string; status: string | null }[] }),
    taskClientIds.length && taskIds.length
      ? supabase.from('tracker_entries').select('client_id, task_id, status').in('client_id', taskClientIds).in('task_id', taskIds)
      : Promise.resolve({ data: [] as { client_id: string; task_id: string; status: string | null }[] }),
    reps?.length
      ? supabase
          .from('clients')
          .select('id, client_code, name')
          .in('id', [...new Set(reps.map((r) => r.client_id))])
      : Promise.resolve({ data: [] as { id: string; client_code: string; name: string }[] }),
  ]);
  const entryStatus = new Map((taskEntries ?? []).map((e) => [`${e.client_id}:${e.task_id}`, e.status]));

  for (const t of tasks) {
    const c = byCode.get(t.clientCode);
    const m = byTask.get(t.taskCode);
    const key = shareKey(t);
    if (!c || !m) {
      out[key] = {
        key,
        kind: 'task',
        title: `${t.clientCode} · ${t.taskCode}`,
        sub: 'No longer in Cadence',
        status: null,
        aside: null,
        href: '',
        missing: true,
      };
      continue;
    }
    out[key] = {
      key,
      kind: 'task',
      title: `${c.client_code} · ${m.title}`,
      sub: `${c.name} · ${m.phase_name} · ${m.owner_label}`,
      status: entryStatus.get(`${c.id}:${m.id}`) ?? '-',
      aside: null,
      href: `/tracker?client=${c.client_code}&task=${m.task_code}`,
      missing: false,
    };
  }
  for (const r of clientsOnly) {
    const c = byCode.get(r.clientCode);
    const key = shareKey(r);
    if (!c) {
      out[key] = {
        key,
        kind: 'client',
        title: r.clientCode,
        sub: 'No longer in Cadence',
        status: null,
        aside: null,
        href: '',
        missing: true,
      };
      continue;
    }
    let done = 0;
    let due = 0;
    for (const e of entries ?? []) {
      if (e.client_id !== c.id) continue;
      if (e.status === 'Done') done += 1;
      else if (e.status === 'Due') due += 1;
    }
    out[key] = {
      key,
      kind: 'client',
      title: c.name,
      sub: `${c.client_code} · ${c.client_type} · ${done} done · ${due} due`,
      status: null,
      aside: 'Client 360',
      href: `/clients/${c.client_code}`,
      missing: false,
    };
  }
  const repClient = new Map((reportClients ?? []).map((c) => [c.id, c]));
  const repById = new Map((reps ?? []).map((r) => [r.id, r]));
  for (const r of reports) {
    const rep = repById.get(r.reportId);
    const key = shareKey(r);
    const c = rep ? repClient.get(rep.client_id) : undefined;
    if (!rep || !c) {
      out[key] = { key, kind: 'report', title: 'Report', sub: 'No longer in Cadence', status: null, aside: null, href: '', missing: true };
      continue;
    }
    out[key] = {
      key,
      kind: 'report',
      title: `${c.name} · ${rep.report_type}`,
      sub: `${rep.month_label} · ${rep.file_name ?? (rep.file_url ? 'Drive PDF' : 'Not uploaded')}`,
      status: rep.status,
      aside: null,
      href: `/reports?client=${c.client_code}&hl=${rep.id}`,
      missing: false,
    };
  }
  return out;
}

async function hydrate(
  supabase: ServerSupabase,
  rows: MessageRow[],
): Promise<{ messages: ChatMessageView[]; cards: Record<string, LiveCard> }> {
  const refs = rows.flatMap((r) => parseShared(r.shared_entities));
  const atts = rows.flatMap((r) => parseAttachments(r.attachments));
  const [cards, signed] = await Promise.all([
    resolve(supabase, refs),
    atts.length
      ? supabase.storage.from('chat-attachments').createSignedUrls(
          atts.map((a) => a.path),
          3600,
        )
      : Promise.resolve({ data: [] as { path: string | null; signedUrl: string }[] }),
  ]);
  const urls = new Map((signed.data ?? []).map((s) => [s.path ?? '', s.signedUrl]));
  return {
    cards,
    messages: rows.map((r) => ({
      id: r.id,
      channelId: r.channel_id,
      senderId: r.sender_id,
      body: r.body ?? '',
      createdAt: r.created_at,
      editedAt: r.edited_at ?? null,
      cards: parseShared(r.shared_entities).map(shareKey),
      attachments: parseAttachments(r.attachments).map((a) => ({
        name: a.name,
        size: a.size,
        type: a.type,
        image: isImage(a.type),
        url: urls.get(a.path) ?? null,
      })),
    })),
  };
}

const SELECT = 'id, channel_id, sender_id, body, created_at, edited_at, shared_entities, attachments';

/** One page of messages, oldest first. `before` loads older messages. */
export async function loadChannelMessages(input: { channelId: string; before?: string | null }): Promise<ActionResult<ChatPage>> {
  try {
    const parsed = z.object({ channelId: uuid, before: z.string().datetime({ offset: true }).nullish() }).safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'chat.use');
    const supabase = await createClient();
    let q = supabase
      .from('chat_messages')
      .select(SELECT)
      .eq('channel_id', parsed.data.channelId)
      .order('created_at', { ascending: false })
      .limit(PAGE + 1);
    if (parsed.data.before) q = q.lt('created_at', parsed.data.before);
    const { data, error } = await q;
    if (error) return dbError(error);
    const rows = (data ?? []) as MessageRow[];
    const page = rows.slice(0, PAGE).reverse();
    const h = await hydrate(supabase, page);
    return ok({ ...h, hasMore: rows.length > PAGE });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Messages that arrived after `after` (realtime catch-up). */
export async function loadNewMessages(input: { channelId: string; after: string }): Promise<ActionResult<ChatPage>> {
  try {
    const parsed = z.object({ channelId: uuid, after: z.string().datetime({ offset: true }) }).safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'chat.use');
    const supabase = await createClient();
    const { data, error } = await supabase
      .from('chat_messages')
      .select(SELECT)
      .eq('channel_id', parsed.data.channelId)
      .gt('created_at', parsed.data.after)
      .order('created_at')
      .limit(200);
    if (error) return dbError(error);
    const h = await hydrate(supabase, (data ?? []) as MessageRow[]);
    return ok({ ...h, hasMore: false });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Current status for shared cards (they are live: spec 3.5). */
export async function refreshCards(input: { refs: unknown[] }): Promise<ActionResult<Record<string, LiveCard>>> {
  try {
    const refs = z.array(shareRefSchema).max(300).safeParse(input.refs);
    if (!refs.success) return fromZodError(refs.error);
    const user = await requireStaffAction();
    assertCan(user, 'chat.use');
    return ok(await resolve(await createClient(), refs.data));
  } catch (err) {
    return fromUnknownError(err);
  }
}

const sendSchema = z.object({
  channelId: uuid,
  body: z.string().max(MAX_BODY, `Keep messages under ${MAX_BODY} characters.`),
  shared: z.array(shareRefSchema).max(10, 'Share up to 10 items in one message.'),
  attachments: z.array(attachmentSchema).max(MAX_ATTACHMENTS, `Attach up to ${MAX_ATTACHMENTS} files in one message.`),
});

export async function sendChatMessage(input: z.input<typeof sendSchema>): Promise<ActionResult<ChatPage>> {
  try {
    const parsed = sendSchema.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const d = parsed.data;
    const body = d.body.trim();
    if (!body && !d.shared.length && !d.attachments.length) return fail('Write a message, share an item or attach a file.');
    if (d.attachments.some((a) => !attachmentPathOk(a.path, d.channelId)))
      return fail('That file was not uploaded to this conversation. Attach it again.');

    const user = await requireStaffAction();
    const supabase = await createClient();
    const { data: members } = await supabase.from('chat_members').select('user_id').eq('channel_id', d.channelId);
    const memberIds = (members ?? []).map((m) => m.user_id);
    assertCan(user, 'chat.read', { memberIds });

    if (d.attachments.length) {
      const { data: signed } = await supabase.storage.from('chat-attachments').createSignedUrls(
        d.attachments.map((a) => a.path),
        60,
      );
      if (!signed || signed.some((s) => s.error)) return fail('A file did not finish uploading. Attach it again.');
    }

    const { data, error } = await supabase
      .from('chat_messages')
      .insert({
        channel_id: d.channelId,
        sender_id: user.id,
        body: body || null,
        shared_entities: d.shared,
        attachments: d.attachments,
      })
      .select(SELECT)
      .single();
    if (error) return dbError(error);
    await supabase.rpc('mark_channel_read', { p_channel_id: d.channelId });
    const h = await hydrate(supabase, [data as MessageRow]);
    return ok({ ...h, hasMore: false });
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function markChannelRead(input: { channelId: string }): Promise<ActionResult> {
  try {
    const parsed = z.object({ channelId: uuid }).safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'chat.use');
    const supabase = await createClient();
    const { error } = await supabase.rpc('mark_channel_read', { p_channel_id: parsed.data.channelId });
    if (error) return dbError(error);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function createChatGroup(input: { name: string; memberIds: string[] }): Promise<ActionResult<{ id: string }>> {
  try {
    const parsed = z
      .object({ name: z.string().trim().min(1, 'Give the group a name.').max(60), memberIds: z.array(uuid).max(50) })
      .safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'chat.createGroup');
    if (!parsed.data.memberIds.some((id) => id !== user.id)) return fail('Pick at least one teammate.');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('create_chat_group', { p_name: parsed.data.name, p_member_ids: parsed.data.memberIds });
    if (error?.code === '23505') return fail(`There is already a #${slugGroupName(parsed.data.name)} channel. Pick another name.`);
    if (error) return dbError(error);
    return ok({ id: data });
  } catch (err) {
    return fromUnknownError(err);
  }
}

export async function openDirectMessage(input: { userId: string }): Promise<ActionResult<{ id: string }>> {
  try {
    const parsed = z.object({ userId: uuid }).safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'chat.use');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('open_dm', { p_other_id: parsed.data.userId });
    if (error) return dbError(error);
    return ok({ id: data });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/** Sound on or off, stored per user (users_profile.chat_sound). */
export async function setChatSound(input: { on: boolean }): Promise<ActionResult> {
  try {
    const parsed = z.object({ on: z.boolean() }).safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'chat.use');
    const supabase = await createClient();
    const { error } = await supabase.from('users_profile').update({ chat_sound: parsed.data.on }).eq('id', user.id);
    if (error) return dbError(error);
    return ok(undefined);
  } catch (err) {
    return fromUnknownError(err);
  }
}

export interface ShareOptions {
  clients: { code: string; name: string; type: string }[];
  tasks: { taskCode: string; title: string; phase: string; owner: string; status: string }[];
  reports: { id: string; title: string; month: string; status: string }[];
}

/** Items for the Share from Cadence picker. Tasks are for one client at a time. */
export async function loadShareOptions(input: { clientCode?: string | null }): Promise<ActionResult<ShareOptions>> {
  try {
    const parsed = z
      .object({
        clientCode: z
          .string()
          .regex(/^PXL-\d{3}$/)
          .nullish(),
      })
      .safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    if (!can(user, 'chat.use')) return fail('No access.');
    const supabase = await createClient();
    const [{ data: clients, error }, { data: reports }] = await Promise.all([
      supabase.from('clients').select('id, client_code, name, client_type').is('archived_at', null).order('sort_order'),
      supabase
        .from('client_reports')
        .select('id, client_id, report_type, month_label, status')
        .order('uploaded_at', { ascending: false })
        .limit(200),
    ]);
    if (error) return dbError(error);
    const list = clients ?? [];
    const pick = list.find((c) => c.client_code === parsed.data.clientCode) ?? list[0];
    let tasks: ShareOptions['tasks'] = [];
    if (pick) {
      const [{ data: masters }, { data: entries }] = await Promise.all([
        supabase
          .from('tasks_master')
          .select('id, task_code, title, phase_name, owner_label')
          .is('archived_at', null)
          .order('phase_seq')
          .order('sort_order'),
        supabase.from('tracker_entries').select('task_id, status').eq('client_id', pick.id),
      ]);
      const st = new Map((entries ?? []).map((e) => [e.task_id, e.status]));
      tasks = (masters ?? []).map((m) => ({
        taskCode: m.task_code,
        title: m.title,
        phase: m.phase_name,
        owner: m.owner_label,
        status: st.get(m.id) ?? '-',
      }));
    }
    const name = new Map(list.map((c) => [c.id, c.name]));
    return ok({
      clients: list.map((c) => ({ code: c.client_code, name: c.name, type: c.client_type })),
      tasks,
      reports: (reports ?? []).map((r) => ({
        id: r.id,
        title: `${name.get(r.client_id) ?? 'Client'} · ${r.report_type}`,
        month: r.month_label,
        status: r.status,
      })),
    });
  } catch (err) {
    return fromUnknownError(err);
  }
}

const editSchema = z.object({ id: uuid, body: z.string().trim().max(MAX_BODY, `Keep a message under ${MAX_BODY} characters.`) });

/**
 * Edit the text of your own message (QA item 32). RLS allows only the sender,
 * and a trigger keeps everything except the text and stamps edited_at.
 */
export async function editChatMessage(input: z.input<typeof editSchema>): Promise<ActionResult<{ body: string; editedAt: string | null }>> {
  try {
    const parsed = editSchema.safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'chat.use');
    const supabase = await createClient();
    const { data: row } = await supabase.from('chat_messages').select('sender_id, attachments, shared_entities').eq('id', parsed.data.id).maybeSingle();
    if (!row) return fail('That message was deleted.');
    if (row.sender_id !== user.id) return fail('You can only edit your own messages.');
    const hasMore = parseAttachments(row.attachments).length > 0 || parseShared(row.shared_entities).length > 0;
    if (!parsed.data.body && !hasMore) return fail('A message needs some text. Delete it instead.');
    const { data, error } = await supabase
      .from('chat_messages')
      .update({ body: parsed.data.body || null })
      .eq('id', parsed.data.id)
      .eq('sender_id', user.id)
      .select('body, edited_at');
    if (error) return dbError(error);
    const updated = data?.[0];
    if (!updated) return fail('That message was deleted.');
    return ok({ body: updated.body ?? '', editedAt: updated.edited_at });
  } catch (err) {
    return fromUnknownError(err);
  }
}

/**
 * Delete your own message (an Admin may delete any) and its uploaded files
 * (QA item 32). The row goes first so nobody sees it again; then the files.
 */
export async function deleteChatMessage(input: { id: string }): Promise<ActionResult<{ filesRemoved: boolean }>> {
  try {
    const parsed = z.object({ id: uuid }).safeParse(input);
    if (!parsed.success) return fromZodError(parsed.error);
    const user = await requireStaffAction();
    assertCan(user, 'chat.use');
    const supabase = await createClient();
    const { data, error } = await supabase.from('chat_messages').delete().eq('id', parsed.data.id).select('channel_id, attachments');
    if (error) return dbError(error);
    const gone = data?.[0];
    if (!gone) return fail('You can only delete your own messages.');
    const paths = parseAttachments(gone.attachments)
      .map((a) => a.path)
      .filter((p) => attachmentPathOk(p, gone.channel_id));
    if (!paths.length) return ok({ filesRemoved: true });
    const { error: rmError } = await supabase.storage.from('chat-attachments').remove(paths);
    return ok({ filesRemoved: !rmError });
  } catch (err) {
    return fromUnknownError(err);
  }
}
