/** zod schemas for client_360(), weekly_message_facts() and weekly_messages_overview(). Server only. */
import { z } from 'zod';

export const client360Schema = z.object({
  client: z.object({
    id: z.string(),
    code: z.string(),
    name: z.string(),
    type: z.string(),
    newOld: z.string(),
    onboarding: z.string(),
    portalEmail: z.string().nullable(),
    sheetUrl: z.string().nullable(),
    driveUrl: z.string().nullable(),
  }),
  today: z.string(),
  weekStart: z.string(),
  done: z.number(),
  due: z.number(),
  links: z.number(),
  badLinks: z.number(),
  phases: z.array(z.object({ seq: z.number(), label: z.string(), done: z.number(), total: z.number() })),
  overdue: z.array(z.object({ taskId: z.string(), taskCode: z.string(), title: z.string(), owner: z.string(), late: z.number() })),
  doneThisWeek: z.array(z.object({ taskId: z.string(), taskCode: z.string(), title: z.string(), owner: z.string(), links: z.number() })),
  team: z.array(z.object({ id: z.string(), short: z.string(), isAdmin: z.boolean() })),
  reports: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      month: z.string(),
      status: z.string(),
      fileName: z.string().nullable(),
      url: z.string().nullable(),
      hidden: z.boolean(),
    }),
  ),
});

export const weeklyFactsSchema = z.object({
  client: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  weekStart: z.string(),
  weekEnd: z.string(),
  done: z.array(
    z.object({
      title: z.string(),
      taskCode: z.string(),
      clientVisible: z.boolean(),
      lead: z.string().nullable(),
      admin: z.string().nullable(),
      skipsLead: z.boolean(),
      links: z.array(z.object({ url: z.string(), http: z.number().nullable() })),
    }),
  ),
  report: z.object({ month: z.string(), type: z.string(), status: z.string() }).nullable(),
  latestReport: z.object({ month: z.string(), status: z.string(), hidden: z.boolean() }).nullable(),
});

export const messagesOverviewSchema = z.array(
  z.object({ id: z.string(), code: z.string(), name: z.string(), doneThisWeek: z.number(), status: z.string() }),
);

export type Client360 = z.infer<typeof client360Schema>;
export type WeeklyFacts = z.infer<typeof weeklyFactsSchema>;
export type MessagesOverview = z.infer<typeof messagesOverviewSchema>;
