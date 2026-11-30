/** zod schemas for public.weekly_table() and public.assigned_projects(). Server only. */
import { z } from 'zod';

const link = z.object({ id: z.string(), url: z.string(), http: z.number().int().nullable(), addedBy: z.string() });
const lead = z.enum(['Pending', 'Approved', 'Redo']).nullable();
const admin = z.enum(['Approved', 'Redo']).nullable();

export const weeklyEntryRowSchema = z.object({
  kind: z.literal('entry'),
  id: z.string(),
  clientId: z.string(),
  clientCode: z.string(),
  clientName: z.string(),
  taskId: z.string(),
  taskCode: z.string(),
  title: z.string(),
  owner: z.string(),
  ownerIds: z.array(z.string()),
  due: z.string(),
  originalDue: z.string(),
  carried: z.number().int(),
  status: z.enum(['Done', 'Due', 'NA']).nullable(),
  lead,
  admin,
  skipsLead: z.boolean(),
  links: z.array(link),
});

export const weeklyOwnRowSchema = z.object({
  kind: z.literal('own'),
  id: z.string(),
  ownerId: z.string(),
  ownerShort: z.string(),
  clientId: z.string().nullable(),
  clientCode: z.string().nullable(),
  clientName: z.string().nullable(),
  title: z.string(),
  due: z.string(),
  lead,
  admin,
  ownerIsAdmin: z.boolean(),
  links: z.array(link),
});

export const weeklyTableSchema = z.object({
  entries: z.array(weeklyEntryRowSchema),
  own: z.array(weeklyOwnRowSchema),
  from: z.string(),
  to: z.string(),
  today: z.string(),
});

export const assignedProjectsSchema = z.array(
  z.object({ id: z.string(), code: z.string(), name: z.string(), type: z.string(), assigned: z.boolean(), open: z.number().int() }),
);

export type WeeklyEntryRow = z.infer<typeof weeklyEntryRowSchema>;
export type WeeklyOwnRow = z.infer<typeof weeklyOwnRowSchema>;
export type WeeklyRow = WeeklyEntryRow | WeeklyOwnRow;
export type WeeklyTable = z.infer<typeof weeklyTableSchema>;
export type WeeklyLink = WeeklyEntryRow['links'][number];
export type AssignedProject = z.infer<typeof assignedProjectsSchema>[number];
