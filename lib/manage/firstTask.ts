import { z } from 'zod';

/** Inputs for the first phase and task when tasks_master has no active rows. */
export const firstPhaseTaskSchema = z.object({
  phaseCode: z
    .string()
    .trim()
    .min(1, 'Enter a phase code.')
    .max(8, 'Use a short phase code, such as P1.')
    .regex(/^[A-Za-z][A-Za-z0-9]*$/, 'Use letters and numbers, such as P1.')
    .transform((value) => value.toUpperCase()),
  phaseName: z.string().trim().min(1, 'Name the phase.').max(80),
  title: z.string().trim().min(1, 'Name the task.').max(200),
  ownerLabel: z.string().trim().min(1, 'Choose an owner.').max(120),
});

/** Next TASK-### code. Unknown strings are ignored so a gap or a bad row cannot collide. */
export function nextTaskCode(codes: readonly string[]): string {
  const n =
    codes.reduce((max, code) => {
      const match = /^TASK-(\d+)$/.exec(code);
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0) + 1;
  return `TASK-${String(n).padStart(3, '0')}`;
}
