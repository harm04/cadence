/** The services a client can have, in display order. The database check in migration 005 lists the same values. */
export const CLIENT_SERVICES = [
  'Website',
  'Website SEO',
  'Google SEO',
  'Meta Ads',
  'Google Ads',
  'Review Consultation',
  'Walk-in consultation',
  'Influencer guidance consultation',
] as const;
export type ClientService = (typeof CLIENT_SERVICES)[number];

export function isClientService(v: unknown): v is ClientService {
  return typeof v === 'string' && (CLIENT_SERVICES as readonly string[]).includes(v);
}

/** Drops anything not in the list and repeats, and puts the rest in list order. */
export function normalizeServices(list: readonly unknown[] | null | undefined): ClientService[] {
  const want = new Set((list ?? []).filter(isClientService));
  return CLIENT_SERVICES.filter((s) => want.has(s));
}

/** A typed or spoken service ("meta ads", "google-ads") to the listed value, or null. */
export function findService(text: string): ClientService | null {
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const k = key(text);
  if (!k) return null;
  return CLIENT_SERVICES.find((s) => key(s) === k) ?? null;
}
