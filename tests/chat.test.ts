import { describe, expect, it } from 'vitest';
import {
  attachmentPathOk,
  formatSize,
  groupNameError,
  keyToRef,
  linkify,
  parseShared,
  safeFileName,
  shareKey,
  slugGroupName,
} from '@/lib/chat/model';
import { openChannelId } from '@/lib/chat/chime';
import { chooseChatLanding } from '@/lib/chat/model';

const ch = '11111111-1111-4111-8111-111111111111';

describe('team chat model', () => {
  it('links URLs and leaves trailing punctuation out', () => {
    const parts = linkify('See www.example.com. and https://a.b/c?d=1)');
    expect(parts.filter((p) => p.kind === 'url').map((p) => (p.kind === 'url' ? p.href : ''))).toEqual([
      'https://www.example.com',
      'https://a.b/c?d=1',
    ]);
    expect(linkify('plain')).toEqual([{ kind: 'text', text: 'plain' }]);
  });

  it('round-trips shared card keys and drops malformed refs', () => {
    const refs = parseShared([{ type: 'task', clientCode: 'PXL-024', taskCode: 'TASK-068' }, { type: 'client', clientCode: 'bad' }, 'x']);
    expect(refs).toHaveLength(1);
    const key = shareKey(refs[0]!);
    expect(key).toBe('task:PXL-024:TASK-068');
    expect(keyToRef(key)).toEqual(refs[0]);
    expect(keyToRef('report:not-a-uuid')).toBeNull();
  });

  it('keeps attachments inside the channel folder', () => {
    expect(attachmentPathOk(`${ch}/22222222-2222-4222-8222-222222222222-report.pdf`, ch)).toBe(true);
    expect(attachmentPathOk(`${ch}/../other/x.pdf`, ch)).toBe(false);
    expect(attachmentPathOk(`33333333-3333-4333-8333-333333333333/22222222-2222-4222-8222-222222222222-a.pdf`, ch)).toBe(false);
    expect(safeFileName('My Report (final).PDF')).toBe('My-Report-final.PDF');
    expect(safeFileName('???')).toBe('file');
  });

  it('formats sizes and group names', () => {
    expect(formatSize(1500)).toBe('1 KB');
    expect(formatSize(2.4 * 1048576)).toBe('2.4 MB');
    expect(slugGroupName('  GBP Sprint #2 ')).toBe('gbp-sprint-2');
    expect(groupNameError('')).toBe('Give the group a name.');
    expect(groupNameError('a')).toBe('Use a group name between 2 and 40 letters or numbers.');
    expect(groupNameError('Ops')).toBeNull();
  });

  it('knows which channel is open for the chime rule', () => {
    expect(openChannelId(`/chat/${ch}`)).toBe(ch);
    expect(openChannelId('/tracker')).toBeNull();
  });
});

describe('chat landing choice', () => {
  const a = { id: 'a', name: 'ops', isDm: false };
  const gen = { id: 'g', name: 'general', isDm: false };
  const dm = { id: 'd', name: null, isDm: true };
  const dm2 = { id: 'd2', name: null, isDm: true };

  it('opens #general first', () => {
    expect(chooseChatLanding([a, gen, dm], { d: 3 })).toBe('g');
  });
  it('without #general, opens the conversation with unread messages, direct messages included', () => {
    expect(chooseChatLanding([a, dm, dm2], { d2: 1 })).toBe('d2');
    expect(chooseChatLanding([dm], { d: 2 })).toBe('d');
  });
  it('with nothing unread, opens a channel before a direct message, else the direct message', () => {
    expect(chooseChatLanding([dm, a], {})).toBe('a');
    expect(chooseChatLanding([dm, dm2], {})).toBe('d');
  });
  it('returns null only when there is no channel and no direct message', () => {
    expect(chooseChatLanding([], {})).toBeNull();
  });
});
