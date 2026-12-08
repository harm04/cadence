import 'server-only';
import type { HDb } from '@/lib/hiring/db';
import type { ComposeTemplate } from '@/lib/hiring/compose';
import { defaultFor, type SystemKey } from '@/lib/hiring/templateDefaults';

export interface TemplateRow extends ComposeTemplate {
  id: string;
  name: string;
  kind: string;
  system_key: string | null;
  description: string | null;
}

const COLS = 'id, kind, name, subject, body, heading, button_label, button_link, system_key, description';

/** A built-in template by its key. A deleted or missing row is recreated from the code defaults. */
export async function loadSystemTemplate(adb: HDb, key: SystemKey): Promise<TemplateRow> {
  const { data } = await adb.from('email_templates').select(COLS).eq('system_key', key).maybeSingle();
  if (data) return data as TemplateRow;
  const d = defaultFor(key);
  if (!d) throw new Error(`Unknown template ${key}`);
  const row = { kind: d.kind, name: d.name, subject: d.subject, heading: d.heading, body: d.body, button_label: d.button_label, button_link: d.button_link, system_key: d.key, description: d.description };
  const ins = await adb.from('email_templates').insert(row).select(COLS).single();
  if (ins.data) return ins.data as TemplateRow;
  // a row of that kind and name exists without a key: adopt it
  const adopt = await adb.from('email_templates').update({ system_key: d.key }).eq('kind', d.kind).eq('name', d.name).select(COLS).single();
  if (adopt.data) return adopt.data as TemplateRow;
  throw new Error('Could not load the email template.');
}
