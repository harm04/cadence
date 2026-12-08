/** Retention date: created date plus whole months (default 12). */
export function retainUntil(created: Date, months: number): string {
  const d = new Date(Date.UTC(created.getUTCFullYear(), created.getUTCMonth() + months, created.getUTCDate()));
  return d.toISOString().slice(0, 10);
}
export function isDueForAnonymising(c: { retain_until: string | null; anonymised_at: string | null; hired: boolean }, today: string): boolean {
  return !c.anonymised_at && !c.hired && !!c.retain_until && c.retain_until < today;
}
