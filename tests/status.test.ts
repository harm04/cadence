import { describe, expect, it } from 'vitest';
import { statusClass, statusTone } from '@/lib/status';

describe('status tones (spec 2.3)', () => {
  it('maps every value to the right colour family', () => {
    for (const v of ['Done', 'Approved', 'Ready', 'Sent']) expect(statusTone(v)).toBe('done');
    for (const v of ['Due', 'Pending', 'Preparing', 'Draft ready']) expect(statusTone(v)).toBe('due');
    for (const v of ['NA', 'Not generated']) expect(statusTone(v)).toBe('na');
    for (const v of ['Redo', 'Blocked']) expect(statusTone(v)).toBe('redo');
    expect(statusTone(null)).toBe('empty');
    expect(statusTone('')).toBe('empty');
    expect(statusClass('Done')).toBe('s-done');
  });
});
