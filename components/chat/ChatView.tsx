'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { Bell, BellOff, FileText, Hash, Image as ImageIcon, Link2, Paperclip, Pencil, Plus, Send, Trash2, User, X } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { IconButton } from '@/components/ui/IconButton';
import { StatusChip } from '@/components/ui/StatusChip';
import { useToast } from '@/components/ui/Toast';
import { channelName, getBrowserClient, getRealtimeClient } from '@/lib/supabase/client';
import {
  deleteChatMessage,
  editChatMessage,
  loadChannelMessages,
  loadNewMessages,
  markChannelRead,
  openDirectMessage,
  refreshCards,
  sendChatMessage,
  setChatSound,
  type ChatAttachmentView,
  type ChatMessageView,
  type ChatPage,
} from '@/lib/actions/chat';
import {
  dayLabel,
  formatSize,
  isImage,
  keyToRef,
  linkify,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  safeFileName,
  shareKey,
  type LiveCard,
  type ShareRef,
} from '@/lib/chat/model';
import { plural } from '@/lib/format';
import { getChatSound, playChime, setChatSoundLocal } from '@/lib/chat/chime';
import { addBusinessDays, formatDay, formatTimeIst, todayIst } from '@/lib/domain/dates';
import { ShareModal, type PickedShare } from './ShareModal';
import { GroupModal } from './GroupModal';
import { AttachmentPreview } from './AttachmentPreview';

export interface ChatChannelItem {
  id: string;
  name: string;
  isGroup: boolean;
  memberIds: string[];
}

export interface ChatPerson {
  id: string;
  name: string;
  shortName: string;
  color: string | null;
  active: boolean;
}

interface Props {
  me: { id: string; name: string; shortName: string };
  channels: ChatChannelItem[];
  people: ChatPerson[];
  dms: Record<string, string>;
  current: { id: string; isDm: boolean; title: string; memberCount: number };
  initial: ChatPage;
  initialUnreads: Record<string, number>;
  sound: boolean;
  canCreateGroup: boolean;
}

interface PendingFile {
  id: string;
  file: File;
  preview: string | null;
}

function istDay(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(iso),
  );
}

function merge(list: ChatMessageView[], add: ChatMessageView[]): ChatMessageView[] {
  const seen = new Set(list.map((m) => m.id));
  const next = [...list, ...add.filter((m) => !seen.has(m.id))];
  return next.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function ChatView({ me, channels, people, dms, current, initial, initialUnreads, sound: initialSound, canCreateGroup }: Props) {
  const router = useRouter();
  const { toast } = useToast();
  const [messages, setMessages] = useState(initial.messages);
  const [cards, setCards] = useState<Record<string, LiveCard>>(initial.cards);
  const [hasMore, setHasMore] = useState(initial.hasMore);
  const [unreads, setUnreads] = useState(initialUnreads);
  const [draft, setDraft] = useState('');
  const [shares, setShares] = useState<PickedShare[]>([]);
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [sending, setSending] = useState(false);
  const [sound, setSound] = useState(() => getChatSound(initialSound));
  const [shareOpen, setShareOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [online, setOnline] = useState<Set<string>>(new Set());
  const [notifyState, setNotifyState] = useState<NotificationPermission | 'unsupported'>('unsupported');
  const [dragging, setDragging] = useState(false);
  // QA item 32: preview, edit and delete.
  const [preview, setPreview] = useState<ChatAttachmentView | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [toDelete, setToDelete] = useState<ChatMessageView | null>(null);

  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const imageRef = useRef<HTMLInputElement>(null);
  const lastRef = useRef(initial.messages.at(-1)?.createdAt ?? new Date(0).toISOString());
  const cardsRef = useRef(cards);
  cardsRef.current = cards;

  const person = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);

  const scrollToEnd = useCallback(() => {
    requestAnimationFrame(() => {
      const el = listRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, []);

  useEffect(() => {
    scrollToEnd();
    inputRef.current?.focus();
    setNotifyState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  }, [scrollToEnd]);

  useEffect(() => {
    const last = messages.at(-1);
    if (last && last.createdAt > lastRef.current) lastRef.current = last.createdAt;
  }, [messages]);

  const absorb = useCallback((page: ChatPage) => {
    setCards((c) => ({ ...c, ...page.cards }));
    setMessages((m) => merge(m, page.messages));
  }, []);

  const catchUp = useCallback(async () => {
    const res = await loadNewMessages({ channelId: current.id, after: lastRef.current });
    if (!res.ok || !res.data.messages.length) return;
    const atBottom = (() => {
      const el = listRef.current;
      return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    })();
    absorb(res.data);
    if (atBottom) scrollToEnd();
    if (document.visibilityState === 'visible') void markChannelRead({ channelId: current.id });
  }, [absorb, current.id, scrollToEnd]);

  // Realtime: new messages here, unread counts elsewhere, live cards, presence.
  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | null = null;
    let cardTimer: ReturnType<typeof setTimeout> | null = null;
    const refreshLive = () => {
      if (cardTimer) clearTimeout(cardTimer);
      cardTimer = setTimeout(async () => {
        const refs = Object.keys(cardsRef.current)
          .map(keyToRef)
          .filter((r): r is ShareRef => r !== null);
        if (!refs.length) return;
        const res = await refreshCards({ refs });
        if (res.ok) setCards((c) => ({ ...c, ...res.data }));
      }, 700);
    };
    void getRealtimeClient().then((supabase) => {
      if (!supabase || cancelled) return;
      const ch = supabase
        .channel(channelName(`chat-${current.id}`))
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (payload) => {
          const row = payload.new as { channel_id?: string; sender_id?: string };
          if (row.channel_id === current.id) void catchUp();
          else if (row.channel_id && row.sender_id !== me.id)
            setUnreads((u) => ({ ...u, [row.channel_id as string]: (u[row.channel_id as string] ?? 0) + 1 }));
        })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_messages' }, (payload) => {
          const row = payload.new as { id?: string; channel_id?: string; body?: string | null; edited_at?: string | null };
          if (row.channel_id !== current.id || !row.id) return;
          setMessages((list) => list.map((m) => (m.id === row.id ? { ...m, body: row.body ?? '', editedAt: row.edited_at ?? null } : m)));
        })
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'chat_messages' }, (payload) => {
          const id = (payload.old as { id?: string }).id;
          if (id) setMessages((list) => list.filter((m) => m.id !== id));
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'tracker_entries' }, refreshLive)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'client_reports' }, refreshLive)
        .subscribe();
      // Presence is shared by everyone signed in, so it uses one fixed topic.
      const presence = supabase.channel('cadence-presence', { config: { presence: { key: me.id } } });
      presence
        .on('presence', { event: 'sync' }, () => setOnline(new Set(Object.keys(presence.presenceState()))))
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') void presence.track({ at: new Date().toISOString() });
        });
      cleanup = () => {
        void supabase.removeChannel(ch);
        void supabase.removeChannel(presence);
      };
    });
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void catchUp();
        void markChannelRead({ channelId: current.id });
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      if (cardTimer) clearTimeout(cardTimer);
      document.removeEventListener('visibilitychange', onVisible);
      cleanup?.();
    };
  }, [current.id, me.id, catchUp]);

  async function loadOlder() {
    const first = messages[0];
    if (!first) return;
    const el = listRef.current;
    const before = el?.scrollHeight ?? 0;
    const res = await loadChannelMessages({ channelId: current.id, before: first.createdAt });
    if (!res.ok) {
      toast(res.error, { tone: 'error' });
      return;
    }
    absorb(res.data);
    setHasMore(res.data.hasMore);
    requestAnimationFrame(() => {
      if (el) el.scrollTop = el.scrollHeight - before;
    });
  }

  function addFiles(list: FileList | File[] | null) {
    if (!list) return;
    const incoming = Array.from(list);
    const next: PendingFile[] = [];
    for (const f of incoming) {
      if (f.size > MAX_ATTACHMENT_BYTES) {
        toast(`${f.name} is over 10 MB. Share a Drive link instead.`, { tone: 'error' });
        continue;
      }
      next.push({ id: crypto.randomUUID(), file: f, preview: isImage(f.type) ? URL.createObjectURL(f) : null });
    }
    setFiles((cur) => {
      const all = [...cur, ...next];
      if (all.length > MAX_ATTACHMENTS) toast(`Attach up to ${MAX_ATTACHMENTS} files in one message.`, { tone: 'error' });
      return all.slice(0, MAX_ATTACHMENTS);
    });
  }

  function removeFile(id: string) {
    setFiles((cur) => {
      const f = cur.find((x) => x.id === id);
      if (f?.preview) URL.revokeObjectURL(f.preview);
      return cur.filter((x) => x.id !== id);
    });
  }

  async function send() {
    if (sending) return;
    const body = draft.trim();
    if (!body && !shares.length && !files.length) return;
    setSending(true);
    try {
      const uploaded = [];
      if (files.length) {
        const supabase = getBrowserClient();
        if (!supabase) throw new Error('Supabase is not configured.');
        for (const f of files) {
          const path = `${current.id}/${crypto.randomUUID()}-${safeFileName(f.file.name)}`;
          const { error } = await supabase.storage
            .from('chat-attachments')
            .upload(path, f.file, { contentType: f.file.type || 'application/octet-stream', upsert: false });
          if (error) throw new Error(`${f.file.name} did not upload. ${error.message}`);
          uploaded.push({ path, name: f.file.name.slice(0, 200), size: f.file.size, type: f.file.type || 'application/octet-stream' });
        }
      }
      const res = await sendChatMessage({ channelId: current.id, body, shared: shares.map((s) => s.ref), attachments: uploaded });
      if (!res.ok) {
        toast(res.fieldErrors ? (Object.values(res.fieldErrors)[0] ?? res.error) : res.error, { tone: 'error', duration: 6000 });
        return;
      }
      absorb(res.data);
      setDraft('');
      setShares([]);
      for (const f of files) if (f.preview) URL.revokeObjectURL(f.preview);
      setFiles([]);
      scrollToEnd();
      inputRef.current?.focus();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Message not sent. Try again.', { tone: 'error', duration: 6000 });
    } finally {
      setSending(false);
    }
  }

  async function saveEdit() {
    if (!editing || savingEdit) return;
    const original = messages.find((m) => m.id === editing.id);
    const text = editing.text.trim();
    if (original && text === original.body.trim()) {
      setEditing(null);
      return;
    }
    setSavingEdit(true);
    const res = await editChatMessage({ id: editing.id, body: text });
    setSavingEdit(false);
    if (!res.ok) {
      toast(res.fieldErrors ? (Object.values(res.fieldErrors)[0] ?? res.error) : res.error, { tone: 'error' });
      return;
    }
    const id = editing.id;
    setMessages((list) => list.map((m) => (m.id === id ? { ...m, body: res.data.body, editedAt: res.data.editedAt } : m)));
    setEditing(null);
    toast('Message edited');
    inputRef.current?.focus();
  }

  async function removeMessage(m: ChatMessageView): Promise<boolean> {
    const res = await deleteChatMessage({ id: m.id });
    if (!res.ok) {
      toast(res.error, { tone: 'error' });
      return false;
    }
    setMessages((list) => list.filter((x) => x.id !== m.id));
    if (editing?.id === m.id) setEditing(null);
    toast(res.data.filesRemoved ? 'Message deleted' : 'Message deleted. An attached file could not be removed from storage.', res.data.filesRemoved ? undefined : { tone: 'error' });
    return true;
  }

  async function toggleSound() {
    const next = !sound;
    setSound(next);
    setChatSoundLocal(next);
    const res = await setChatSound({ on: next });
    if (!res.ok) {
      setSound(!next);
      setChatSoundLocal(!next);
      toast(res.error, { tone: 'error' });
      return;
    }
    toast(next ? 'Sound on' : 'Sound off');
  }

  async function askNotifications() {
    if (typeof Notification === 'undefined') return;
    const p = await Notification.requestPermission();
    setNotifyState(p);
    toast(p === 'granted' ? 'Browser notifications on' : 'Notifications stay off. You can allow them in browser settings.');
  }

  async function openDm(userId: string) {
    const existing = dms[userId];
    if (existing) {
      router.push(`/chat/${existing}`);
      return;
    }
    const res = await openDirectMessage({ userId });
    if (!res.ok) {
      toast(res.error, { tone: 'error' });
      return;
    }
    router.push(`/chat/${res.data.id}`);
  }

  function onDrop(e: DragEvent<HTMLElement>) {
    e.preventDefault();
    setDragging(false);
    addFiles(e.dataTransfer.files);
  }

  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const pasted = Array.from(e.clipboardData.files);
    if (pasted.length) {
      e.preventDefault();
      addFiles(pasted);
    }
  }

  const today = todayIst();
  const yesterday = addBusinessDays(today, -1);
  const placeholder = `Message ${current.title}. Type @ to share a client, task or report`;

  let lastDay = '';
  return (
    <div className="chat">
      <aside className="cside" aria-label="Conversations">
        <div className="csec">
          <span>Channels</span>
        </div>
        {channels.map((c) => {
          const n = unreads[c.id] ?? 0;
          return (
            <Link
              key={c.id}
              href={`/chat/${c.id}`}
              className={`citem ${c.id === current.id ? 'on' : ''} ${n ? 'unr' : ''}`}
              aria-current={c.id === current.id ? 'page' : undefined}
            >
              <Hash aria-hidden="true" />
              <span className="grow">{c.name}</span>
              {n ? (
                <b className="ub" aria-label={`${n} unread`}>
                  {n > 99 ? '99+' : n}
                </b>
              ) : null}
            </Link>
          );
        })}
        {canCreateGroup ? (
          <button type="button" className="citem add" onClick={() => setGroupOpen(true)}>
            <Plus aria-hidden="true" />
            <span>Create group</span>
          </button>
        ) : null}
        <div className="csec">
          <span>Direct messages</span>
        </div>
        {people
          .filter((p) => p.id !== me.id && p.active)
          .map((p) => {
            const chId = dms[p.id];
            const n = chId ? (unreads[chId] ?? 0) : 0;
            const on = chId === current.id;
            return (
              <button
                key={p.id}
                type="button"
                className={`citem ${on ? 'on' : ''} ${n ? 'unr' : ''}`}
                aria-current={on ? 'page' : undefined}
                onClick={() => void openDm(p.id)}
              >
                <span className={`pres ${online.has(p.id) ? 'on' : ''}`} aria-label={online.has(p.id) ? 'Online' : 'Away'} />
                <span className="grow">{p.shortName}</span>
                {n ? (
                  <b className="ub" aria-label={`${n} unread`}>
                    {n}
                  </b>
                ) : null}
              </button>
            );
          })}
      </aside>

      <section
        className={`cmain ${dragging ? 'chat-drop' : ''}`}
        aria-label={current.title}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        <div className="chead">
          <div>
            <b id="convTitle">{current.title}</b>
            <span className="small muted">{current.isDm ? 'Direct message' : plural(current.memberCount, 'member')}</span>
          </div>
          <div className="chead-act">
          {notifyState === 'default' ? (
            <Button variant="quiet" size="sm" onClick={() => void askNotifications()}>
              Turn on notifications
            </Button>
          ) : null}
          <Button
            variant="quiet"
            aria-pressed={sound}
            icon={sound ? <Bell size={14} aria-hidden="true" /> : <BellOff size={14} aria-hidden="true" />}
            onClick={() => void toggleSound()}
          >
            Sound {sound ? 'on' : 'off'}
          </Button>
          <Button
            variant="quiet"
            onClick={() => {
              playChime();
              toast('Chime played');
            }}
          >
            Test chime
          </Button>
          </div>
        </div>

        <div className="cmsgs" ref={listRef} aria-live="polite" aria-relevant="additions">
          {hasMore ? (
            <Button variant="quiet" size="sm" className="more" onClick={() => void loadOlder()}>
              Load older messages
            </Button>
          ) : null}
          {messages.length === 0 ? <div className="cmsg sys">No messages yet. Say hello.</div> : null}
          {messages.map((m) => {
            const day = istDay(m.createdAt);
            const sep = day !== lastDay;
            lastDay = day;
            const who = person.get(m.senderId);
            const name = who ? (who.id === me.id ? `${who.shortName} (you)` : who.shortName) : 'Former teammate';
            return (
              <Fragment key={m.id}>
                {sep ? (
                  <div className="cday">
                    <span>{dayLabel(day, today, yesterday, formatDay(day))}</span>
                  </div>
                ) : null}
                <div className={`cmsg ${m.senderId === me.id ? 'mine' : ''}`} data-msg={m.id}>
                  <Avatar name={who?.name ?? 'Former teammate'} color={who?.color ?? null} />
                  <div className="cmb">
                    <div className="cmh">
                      <b>{name}</b>
                      <span>{formatTimeIst(m.createdAt)}</span>
                      {m.editedAt ? (
                        <span className="cedited" title={`Edited ${formatTimeIst(m.editedAt)}`}>
                          (edited)
                        </span>
                      ) : null}
                    </div>
                    {m.senderId === me.id && editing?.id !== m.id ? (
                      <div className="cmact" role="toolbar" aria-label="Message actions">
                        <IconButton
                          label="Edit message"
                          icon={<Pencil aria-hidden="true" />}
                          onClick={() => setEditing({ id: m.id, text: m.body })}
                        />
                        <IconButton label="Delete message" icon={<Trash2 aria-hidden="true" />} onClick={() => setToDelete(m)} />
                      </div>
                    ) : null}
                    {editing?.id === m.id ? (
                      <div className="cedit">
                        <textarea
                          autoFocus
                          aria-label="Edit message"
                          value={editing.text}
                          maxLength={4000}
                          rows={Math.min(6, Math.max(2, editing.text.split('\n').length))}
                          onChange={(e) => setEditing({ id: m.id, text: e.target.value })}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                              e.preventDefault();
                              void saveEdit();
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              setEditing(null);
                            }
                          }}
                        />
                        <div className="cedit-bar">
                          <span className="small muted">Enter to save · Esc to cancel</span>
                          <div className="flex-1" />
                          <Button size="sm" variant="quiet" onClick={() => setEditing(null)}>
                            Cancel
                          </Button>
                          <Button size="sm" variant="primary" disabled={savingEdit} onClick={() => void saveEdit()}>
                            {savingEdit ? 'Saving' : 'Save'}
                          </Button>
                        </div>
                      </div>
                    ) : m.body ? (
                      <div className="cx">
                        {linkify(m.body).map((part, i) =>
                          part.kind === 'url' ? (
                            <a key={i} href={part.href} target="_blank" rel="noopener noreferrer">
                              {part.text}
                            </a>
                          ) : (
                            <Fragment key={i}>{part.text}</Fragment>
                          ),
                        )}
                      </div>
                    ) : null}
                    {m.cards.map((k) => {
                      const c = cards[k];
                      return c ? <CardView key={k} card={c} /> : null;
                    })}
                    {m.attachments.map((a, i) =>
                      a.image && a.url ? (
                        <figure key={i} className="cimg">
                          <button type="button" className="cimg-open" aria-label={`Preview ${a.name}`} onClick={() => setPreview(a)}>
                            {/* Signed URLs from private storage; next/image cannot optimise them. */}
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={a.url} alt={a.name} />
                          </button>
                          <figcaption>
                            {a.name} · {formatSize(a.size)}
                          </figcaption>
                        </figure>
                      ) : (
                        <button
                          key={i}
                          type="button"
                          className="cfile"
                          aria-label={`Preview ${a.name}`}
                          disabled={!a.url}
                          onClick={() => setPreview(a)}
                        >
                          <FileText aria-hidden="true" />
                          {a.name}
                          <em>{formatSize(a.size)}</em>
                        </button>
                      ),
                    )}
                  </div>
                </div>
              </Fragment>
            );
          })}
        </div>

        <div className="ccomp">
          {shares.length || files.length ? (
            <div className="cattach">
              {shares.map((s) => (
                <span key={shareKey(s.ref)} className="achip2">
                  {s.label}
                  <button
                    type="button"
                    aria-label={`Remove ${s.label}`}
                    onClick={() => setShares((cur) => cur.filter((x) => shareKey(x.ref) !== shareKey(s.ref)))}
                  >
                    <X aria-hidden="true" />
                  </button>
                </span>
              ))}
              {files.map((f) => (
                <span key={f.id} className="achip2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {f.preview ? <img src={f.preview} alt="" /> : <FileText aria-hidden="true" />}
                  {f.file.name} · {formatSize(f.file.size)}
                  <button type="button" aria-label={`Remove ${f.file.name}`} onClick={() => removeFile(f.id)}>
                    <X aria-hidden="true" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}
          <div className="crow">
            <textarea
              ref={inputRef}
              id="chatIn"
              rows={1}
              value={draft}
              aria-label={placeholder}
              placeholder={placeholder}
              maxLength={4000}
              onPaste={onPaste}
              onChange={(e) => {
                const v = e.target.value;
                if (/(^|\s)@$/.test(v) && v.length > draft.length) {
                  setDraft(v.slice(0, -1));
                  setShareOpen(true);
                  return;
                }
                setDraft(v);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
          </div>
          <div className="cbar">
            <IconButton label="Share from Cadence" icon={<Link2 aria-hidden="true" />} onClick={() => setShareOpen(true)} />
            <IconButton label="Attach file" icon={<Paperclip aria-hidden="true" />} onClick={() => fileRef.current?.click()} />
            <IconButton label="Attach image" icon={<ImageIcon aria-hidden="true" />} onClick={() => imageRef.current?.click()} />
            <input
              ref={fileRef}
              type="file"
              multiple
              hidden
              data-testid="chat-file"
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={imageRef}
              type="file"
              accept="image/png,image/jpeg,image/gif,image/webp"
              multiple
              hidden
              data-testid="chat-image"
              onChange={(e) => {
                addFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <span className="small muted">Enter to send · Shift + Enter for a new line</span>
            <div className="flex-1" />
            <Button variant="primary" icon={<Send size={13} aria-hidden="true" />} disabled={sending} onClick={() => void send()}>
              {sending ? 'Sending' : 'Send'}
            </Button>
          </div>
        </div>
      </section>

      <ShareModal
        open={shareOpen}
        onClose={() => {
          setShareOpen(false);
          inputRef.current?.focus();
        }}
        onPick={(s) => {
          setShares((cur) => (cur.some((x) => shareKey(x.ref) === shareKey(s.ref)) ? cur : [...cur, s].slice(0, 10)));
          setShareOpen(false);
          inputRef.current?.focus();
        }}
      />
      <AttachmentPreview file={preview} onClose={() => setPreview(null)} />
      <ConfirmDialog
        open={toDelete !== null}
        title="Delete this message?"
        confirmLabel="Delete message"
        busyLabel="Deleting"
        danger
        onConfirm={() => (toDelete ? removeMessage(toDelete) : true)}
        onClose={() => setToDelete(null)}
      >
        <p className="m-0">
          It is removed for everyone in this conversation{toDelete?.attachments.length ? ', along with its attached files' : ''}. This cannot be undone.
        </p>
      </ConfirmDialog>
      <GroupModal
        open={groupOpen}
        onClose={() => setGroupOpen(false)}
        me={me}
        people={people.filter((p) => p.active)}
        taken={channels.map((c) => c.name)}
      />
    </div>
  );
}

function CardView({ card }: { card: LiveCard }) {
  const icon =
    card.kind === 'task' ? (
      <Link2 aria-hidden="true" />
    ) : card.kind === 'client' ? (
      <User aria-hidden="true" />
    ) : (
      <FileText aria-hidden="true" />
    );
  const inner = (
    <>
      <span className="ci">{icon}</span>
      <span className="cb">
        <b>{card.title}</b>
        <span>{card.sub}</span>
      </span>
      {card.status ? <StatusChip value={card.status === '-' ? null : card.status} /> : null}
      {card.aside ? <span className="small muted">{card.aside}</span> : null}
    </>
  );
  if (card.missing || !card.href) {
    return (
      <div className="ccard gone" data-card={card.kind}>
        {inner}
      </div>
    );
  }
  return (
    <Link className="ccard" href={card.href} data-card={card.kind}>
      {inner}
    </Link>
  );
}
