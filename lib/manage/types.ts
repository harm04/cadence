/** Rows of the Manage tables, as the page loads them and the actions return them. */
export interface ManageClient {
  id: string;
  code: string;
  name: string;
  type: string;
  newOld: 'New' | 'Old';
  onboarding: string;
  portalEmail: string;
  sheetUrl: string;
  driveUrl: string;
}
export interface ManageTask {
  id: string;
  code: string;
  phaseSeq: number;
  title: string;
  owner: string;
  when: string;
  start: number;
  end: number;
  visible: boolean;
}
export interface ManagePhase {
  seq: number;
  code: string;
  name: string;
}
export interface ManageMember {
  id: string;
  name: string;
  short: string;
  function: string;
  email: string;
  isAdmin: boolean;
  isLead: boolean;
  color: string | null;
}

export const CLIENT_COLUMNS = 'id, client_code, name, client_type, status_new_old, onboarding_date, portal_email, sheet_url, drive_url';
export const TASK_COLUMNS = 'id, task_code, phase_seq, title, owner_label, when_rule, offset_days, offset_end_days, client_visible';
export const MEMBER_COLUMNS = 'id, name, short_name, function, work_email, role, is_lead, avatar_color';

export function toManageClient(c: {
  id: string;
  client_code: string;
  name: string;
  client_type: string;
  status_new_old: 'New' | 'Old';
  onboarding_date: string;
  portal_email: string | null;
  sheet_url: string | null;
  drive_url: string | null;
}): ManageClient {
  return {
    id: c.id,
    code: c.client_code,
    name: c.name,
    type: c.client_type,
    newOld: c.status_new_old,
    onboarding: c.onboarding_date,
    portalEmail: c.portal_email ?? '',
    sheetUrl: c.sheet_url ?? '',
    driveUrl: c.drive_url ?? '',
  };
}

export function toManageTask(t: {
  id: string;
  task_code: string;
  phase_seq: number;
  title: string;
  owner_label: string;
  when_rule: string;
  offset_days: number;
  offset_end_days: number;
  client_visible: boolean;
}): ManageTask {
  return {
    id: t.id,
    code: t.task_code,
    phaseSeq: t.phase_seq,
    title: t.title,
    owner: t.owner_label,
    when: t.when_rule,
    start: t.offset_days,
    end: t.offset_end_days,
    visible: t.client_visible,
  };
}

export function toManageMember(m: {
  id: string;
  name: string;
  short_name: string;
  function: string | null;
  work_email: string | null;
  role: string;
  is_lead: boolean;
  avatar_color: string | null;
}): ManageMember {
  return {
    id: m.id,
    name: m.name,
    short: m.short_name,
    function: m.function ?? '',
    email: m.work_email ?? '',
    isAdmin: m.role === 'admin',
    isLead: m.is_lead,
    color: m.avatar_color,
  };
}

/** Same rule as the database index: names compare trimmed and case-insensitive. */
export function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

export const LIMITS = { clientName: 120, taskTitle: 200, memberName: 80, memberFunction: 60, email: 200, phaseName: 80 } as const;

/** Owner labels are short names joined with " / " (the database splits on / , &). */
export function splitOwners(label: string): string[] {
  return label
    .split(/\s*[/,&]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}
