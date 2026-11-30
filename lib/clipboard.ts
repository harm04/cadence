/**
 * Copies text that may still be loading. Safari only allows clipboard writes
 * inside the click, so the value goes in as a promise through ClipboardItem
 * when the browser supports it; otherwise it is awaited and written as text.
 * A null value means "nothing to copy" (the caller already said why).
 */
export async function copyText(value: Promise<string | null> | string): Promise<'copied' | 'empty' | 'blocked'> {
  const pending = Promise.resolve(value);
  const nav = typeof navigator === 'undefined' ? undefined : navigator;
  if (!nav?.clipboard) {
    return (await pending) === null ? 'empty' : 'blocked';
  }
  if (typeof ClipboardItem !== 'undefined' && typeof nav.clipboard.write === 'function') {
    let empty = false;
    const blob = pending.then((text) => {
      if (text === null) {
        empty = true;
        throw new Error('empty');
      }
      return new Blob([text], { type: 'text/plain' });
    });
    try {
      await nav.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
      return 'copied';
    } catch {
      if (empty) return 'empty';
      // Fall through: some browsers reject promise values but allow writeText.
    }
  }
  const text = await pending;
  if (text === null) return 'empty';
  try {
    await nav.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'blocked';
  }
}
