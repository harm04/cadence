export interface Criterion {
  key: string;
  label: string;
  description?: string;
  weight: number;
}
export const SCALE = [
  { value: 1, label: 'Strong no' },
  { value: 2, label: 'No' },
  { value: 3, label: 'Yes' },
  { value: 4, label: 'Strong yes' },
] as const;

/** Weighted average of 1 to 4 ratings over the criteria that were rated; null when nothing was rated. */
export function weightedScore(ratings: Record<string, number>, criteria: readonly Criterion[]): number | null {
  let sum = 0;
  let w = 0;
  for (const c of criteria) {
    const v = ratings[c.key];
    if (typeof v === 'number' && v >= 1 && v <= 4) {
      sum += v * c.weight;
      w += c.weight;
    }
  }
  return w ? Math.round((sum / w) * 100) / 100 : null;
}

/** Every criterion rated 1 to 4 and a recommendation chosen. */
export function scorecardComplete(ratings: Record<string, number>, criteria: readonly Criterion[], recommendation: string | null): string | null {
  const missing = criteria.filter((c) => { const v = ratings[c.key]; return !(typeof v === 'number' && v >= 1 && v <= 4); });
  if (missing.length) return `Rate ${missing.map((m) => m.label).join(', ')}.`;
  if (!recommendation) return 'Choose an overall recommendation.';
  return null;
}
