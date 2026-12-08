/** Inserts text at the cursor of an input or textarea in a way React's onChange sees. Returns false when there is no field. */
export function insertAtCursor(el: HTMLInputElement | HTMLTextAreaElement | null, text: string): boolean {
  if (!el) return false;
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? start;
  const next = el.value.slice(0, start) + text + el.value.slice(end);
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (!setter) return false;
  setter.call(el, next);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.focus();
  const pos = start + text.length;
  el.setSelectionRange(pos, pos);
  return true;
}
