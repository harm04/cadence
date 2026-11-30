/**
 * zod schemas for the two Tracker RPCs (tracker_grid and entry_detail).
 * Used on the server only, so zod stays out of the Tracker's browser bundle;
 * client code imports the inferred types.
 */
import { z } from 'zod';

const gridTaskSchema = z.object({
  id: z.string(),
  code: z.string(),
  phaseSeq: z.number().int(),
  phaseCode: z.string(),
  phaseName: z.string(),
  title: z.string(),
  owner: z.string(),
  when: z.string(),
  start: z.number().int(),
  end: z.number().int(),
  owners: z.array(z.string()),
});

const gridClientSchema = z.object({
  id: z.string(),
  code: z.string(),
  name: z.string(),
  onboarding: z.string(),
  s: z.string(),
  p: z.string(),
  v: z.string(),
});

export const trackerGridSchema = z.object({
  tasks: z.array(gridTaskSchema),
  clients: z.array(gridClientSchema),
  today: z.string(),
});

export type GridTask = z.infer<typeof gridTaskSchema>;
export type RawGridClient = z.infer<typeof gridClientSchema>;
export type RawGrid = z.infer<typeof trackerGridSchema>;

const status = z.enum(['Done', 'Due', 'NA']).nullable();
const lead = z.enum(['Pending', 'Approved', 'Redo']).nullable();
const admin = z.enum(['Approved', 'Redo']).nullable();
const json = z.record(z.string(), z.unknown()).nullable();

export const entryDetailSchema = z.object({
  entry: z.object({
    id: z.string(),
    clientId: z.string(),
    taskId: z.string(),
    status,
    leadApproval: lead,
    adminApproval: admin,
    leadApprovedBy: z.string().nullable(),
    adminApprovedBy: z.string().nullable(),
    notes: z.string().nullable(),
    clientVisible: z.boolean(),
    startDate: z.string(),
    dueDate: z.string(),
    updatedAt: z.string(),
  }),
  client: z.object({ id: z.string(), code: z.string(), name: z.string() }),
  task: z.object({
    id: z.string(),
    code: z.string(),
    title: z.string(),
    phaseCode: z.string(),
    phaseName: z.string(),
    owner: z.string(),
    when: z.string(),
    skipsLead: z.boolean(),
    owners: z.array(z.object({ id: z.string(), short: z.string(), color: z.string().nullable() })),
  }),
  links: z.array(
    z.object({
      id: z.string(),
      url: z.string(),
      httpStatus: z.number().int().nullable(),
      lastCheckedAt: z.string().nullable(),
      addedBy: z.string(),
      addedByName: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
  activity: z.array(
    z.object({
      id: z.number(),
      actor: z.string().nullable(),
      actorColor: z.string().nullable(),
      entityType: z.string(),
      action: z.string(),
      before: json,
      after: json,
      message: z.string().nullable(),
      createdAt: z.string(),
    }),
  ),
});

export type EntryDetail = z.infer<typeof entryDetailSchema>;
export type EvidenceLink = EntryDetail['links'][number];
export type ActivityItem = EntryDetail['activity'][number];
