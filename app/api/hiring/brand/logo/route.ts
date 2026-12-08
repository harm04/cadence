import { NextResponse } from 'next/server';
import { hdb } from '@/lib/hiring/db';
import { loadOfferSettings } from '@/lib/hiring/offerSettings';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

/**
 * The company logo for emails. This is a deliberate public read: mail apps load images without a sign-in.
 * It serves only the logo, never the signature or any other file, and 404s when no logo is set.
 */
export async function GET() {
  const adb = hdb(createAdminClient());
  const s = await loadOfferSettings(adb);
  if (!s.logo_path) return new NextResponse(null, { status: 404 });
  const dl = await adb.storage.from('hiring-offers').download(s.logo_path);
  if (!dl.data) return new NextResponse(null, { status: 404 });
  const type = s.logo_path.endsWith('.png') ? 'image/png' : 'image/jpeg';
  return new NextResponse(new Uint8Array(await dl.data.arrayBuffer()), { headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' } });
}
