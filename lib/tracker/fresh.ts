import type { Grid } from '@/lib/tracker/model';

/** A cheap fingerprint of the statuses, proof and visibility flags in a grid. */
export function gridSignature(g: Pick<Grid, 'clients'>): string {
  return g.clients
    .map((c) => `${c.id}:${c.statuses.map((s) => s ?? '-').join('')}|${c.proof.map((x) => (x ? 1 : 0)).join('')}|${c.visible.map((x) => (x ? 1 : 0)).join('')}`)
    .join(';');
}

/**
 * Apply a freshly fetched grid unless the user changed a cell after the fetch
 * began (epoch moved), a change is still in flight, or nothing differs.
 */
export function shouldApplyFetched(o: { startEpoch: number; epoch: number; inflight: number; currentSig: string; nextSig: string }): boolean {
  if (o.epoch !== o.startEpoch) return false;
  if (o.inflight > 0) return false;
  return o.currentSig !== o.nextSig;
}
