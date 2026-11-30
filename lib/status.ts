/**
 * Status chip tones (spec 2.3). One mapping used by every chip and select.
 */
export type StatusTone = 'done' | 'due' | 'na' | 'redo' | 'empty';

const TONES: Readonly<Record<string, StatusTone>> = {
  Done: 'done',
  Approved: 'done',
  Ready: 'done',
  Sent: 'done',
  Due: 'due',
  Pending: 'due',
  Preparing: 'due',
  'Draft ready': 'due',
  NA: 'na',
  'Not generated': 'na',
  Draft: 'na',
  Redo: 'redo',
  Blocked: 'redo',
  OK: 'done',
  Running: 'due',
  Failed: 'redo',
  'Not run yet': 'na',
};

export function statusTone(value: string | null | undefined): StatusTone {
  if (value === null || value === undefined || value === '' || value === '-') return 'empty';
  return TONES[value] ?? 'na';
}

export function statusClass(value: string | null | undefined): string {
  return `s-${statusTone(value)}`;
}

/** Option lists for each kind of status control. null means "not marked" and shows as "-". */
export const STATUS_OPTIONS = {
  tracker: [null, 'Due', 'Done', 'NA'],
  lead: [null, 'Pending', 'Approved', 'Redo'],
  admin: [null, 'Approved', 'Redo'],
  report: ['Preparing', 'Ready', 'Sent'],
  message: ['Not generated', 'Draft ready', 'Sent'],
} as const satisfies Record<string, ReadonlyArray<string | null>>;

export type StatusOption = string | null;
