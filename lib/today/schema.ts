import { z } from 'zod';

/** today_overview() (spec 3.1) as the server parses it. */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const todaySchema = z.object({
  today: day,
  weekStart: day,
  weekEnd: day,
  approvals: z.array(
    z.object({
      kind: z.enum(['entry', 'own']),
      id: z.string().uuid(),
      clientCode: z.string().nullable(),
      clientName: z.string(),
      taskCode: z.string().nullable(),
      title: z.string(),
      owner: z.string(),
      due: day,
      status: z.string().nullable(),
      lead: z.string().nullable(),
      skipsLead: z.boolean(),
      links: z.number().int(),
    }),
  ),
  overdueCount: z.number().int(),
  overdue: z.array(
    z.object({
      id: z.string().uuid(),
      clientCode: z.string(),
      clientName: z.string(),
      taskCode: z.string(),
      title: z.string(),
      owner: z.string(),
      due: day,
      days: z.number().int(),
    }),
  ),
  workload: z.array(z.object({ id: z.string().uuid(), name: z.string(), color: z.string().nullable(), open: z.number().int() })),
  broken: z.array(
    z.object({
      id: z.string().uuid(),
      url: z.string(),
      code: z.number().int(),
      checked: z.string().nullable(),
      clientCode: z.string().nullable(),
      clientName: z.string().nullable(),
      taskCode: z.string().nullable(),
      title: z.string().nullable(),
    }),
  ),
  blockers: z.array(
    z.object({
      id: z.string().uuid(),
      clientName: z.string().nullable(),
      clientCode: z.string().nullable(),
      blockedBy: z.string(),
      owner: z.string().nullable(),
      ownerId: z.string().uuid().nullable(),
      status: z.string(),
      days: z.number().int(),
    }),
  ),
});
export type TodayData = z.infer<typeof todaySchema>;
