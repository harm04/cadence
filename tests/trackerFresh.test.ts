import { describe, expect, it } from 'vitest';
import { gridSignature, shouldApplyFetched } from '@/lib/tracker/fresh';

const g = (s: string) => ({ clients: [{ id: 'c1', statuses: [s], proof: [false], visible: [true] }] }) as never;

describe('round 9: tracker fresh on return', () => {
  const base = { startEpoch: 3, epoch: 3, inflight: 0, currentSig: 'a', nextSig: 'b' };
  it('applies a different grid', () => expect(shouldApplyFetched(base)).toBe(true));
  it('skips when nothing differs (no flicker)', () => expect(shouldApplyFetched({ ...base, nextSig: 'a' })).toBe(false));
  it('skips when the user changed a cell after the fetch began', () => expect(shouldApplyFetched({ ...base, epoch: 4 })).toBe(false));
  it('skips while a change is in flight', () => expect(shouldApplyFetched({ ...base, inflight: 1 })).toBe(false));
  it('signature changes with a status', () => expect(gridSignature(g('Done'))).not.toBe(gridSignature(g('Due'))));
});
