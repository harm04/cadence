import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { hdb } from '@/lib/hiring/db';
import { offerFileName } from '@/lib/hiring/offerFormat';
import { hashToken, offerTokenState } from '@/lib/hiring/tokens';

/** The letter PDF for a live offer link. Null unless the token is valid, unanswered, not expired and not withdrawn. */
export async function offerPdfForToken(token: string): Promise<{ bytes: Buffer; fileName: string } | null> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const adb = hdb(createAdminClient());
  const hash = hashToken(token);
  const { data } = await adb
    .from('offer_letters')
    .select('status, token_expires_at, response_token_hash, pdf_path, applications(candidates(full_name))')
    .eq('response_token_hash', hash)
    .maybeSingle();
  const row = data as unknown as { status: string; token_expires_at: string | null; response_token_hash: string | null; pdf_path: string | null; applications: { candidates: { full_name: string } } } | null;
  if (!row || !row.pdf_path || offerTokenState(row, hash) !== 'ok') return null;
  const dl = await adb.storage.from('hiring-offers').download(row.pdf_path);
  if (!dl.data) return null;
  return { bytes: Buffer.from(await dl.data.arrayBuffer()), fileName: offerFileName(row.applications.candidates.full_name) };
}
