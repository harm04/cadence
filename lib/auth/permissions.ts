/**
 * Single source of truth for "who may do what" (spec section 4).
 * Used by the UI (to disable controls), every Server Action (to refuse
 * requests) and Pilot (before any tool call). Postgres RLS in
 * supabase/policies.sql enforces the same rules a second time.
 *
 * Pure TypeScript: no server or browser APIs, safe to import anywhere.
 */

export type Role = 'admin' | 'member';

export interface Actor {
  id: string;
  role: Role;
  isLead: boolean;
  canEditWeeklyLinks: boolean;
  isActive: boolean;
  /** Client ids assigned to this person in client_assignments. */
  assignedClientIds: ReadonlySet<string>;
}

/** A Tracker cell: one client x one task. */
export interface TrackerEntryResource {
  clientId: string;
  /** users_profile ids from task_owners for the task. */
  taskOwnerIds: readonly string[];
}

/** A weekly table tab, which may belong to more than one person (for example "Member 2 / Member 3"). */
export interface WeeklyTabResource {
  memberIds: readonly string[];
}

/** A task a member added to their own weekly table. */
export interface MemberTaskResource {
  ownerId: string;
  clientId: string | null;
}

export type EvidenceTarget = ({ kind: 'trackerEntry' } & TrackerEntryResource) | ({ kind: 'memberTask' } & MemberTaskResource);

export interface EvidenceLinkResource {
  addedBy: string;
  target: EvidenceTarget;
}

export interface ChatChannelResource {
  memberIds: readonly string[];
}

export interface AdminChangeResource {
  targetUserId: string;
  targetIsAdmin: boolean;
  makeAdmin: boolean;
  activeAdminCount: number;
}

/** What the user is on an opening (from opening_team and the interview panel). */
export interface HiringResource {
  role: 'hiring_manager' | 'coordinator' | 'interviewer' | null;
}

/** Every action and the resource it needs (undefined = no resource). */
export interface ActionResources {
  'today.view': undefined;
  'tracker.view': undefined;
  'tracker.edit': undefined;
  'tracker.setStatus': undefined;
  'tracker.setAdminApproval': undefined;
  'tracker.setLeadApproval': TrackerEntryResource;
  'task.comment': undefined;
  'weekly.viewAll': undefined;
  'weekly.view': WeeklyTabResource;
  'weekly.addTask': WeeklyTabResource;
  'weekly.editMemberTask': MemberTaskResource;
  'weekly.setLeadApproval': MemberTaskResource;
  'weekly.setAdminApproval': MemberTaskResource;
  'evidence.add': EvidenceTarget;
  'evidence.remove': EvidenceLinkResource;
  'weeklyLinks.view': undefined;
  'weeklyLinks.edit': undefined;
  'chat.use': undefined;
  'chat.read': ChatChannelResource;
  'chat.createGroup': undefined;
  'clients.view': undefined;
  'clients.edit': undefined;
  'clients.assign': undefined;
  'reports.view': undefined;
  'reports.manage': undefined;
  'reports.delete': undefined;
  'weeklyMessages.generate': undefined;
  'weeklyMessages.send': undefined;
  'portalPreview.view': undefined;
  'rules.view': undefined;
  'rules.edit': undefined;
  'blockers.add': undefined;
  'blockers.edit': undefined;
  'ops.view': undefined;
  'ops.edit': undefined;
  'manage.view': undefined;
  'manage.edit': undefined;
  'team.setAdmin': AdminChangeResource;
  'team.setLead': undefined;
  'team.managePasswords': undefined;
  'settings.manageKeys': undefined;
  'pilot.use': undefined;
  'hiring.view': HiringResource;
  'hiring.manage': undefined;
  'hiring.move': HiringResource;
  'hiring.email': HiringResource;
  'hiring.score': HiringResource;
  'hiring.offer.approve': undefined;
}

export type Action = keyof ActionResources;

/** Actions that take no resource argument. */
export type SimpleAction = { [A in Action]: ActionResources[A] extends undefined ? A : never }[Action];

type ResourceArgs<A extends Action> = ActionResources[A] extends undefined ? [] : [resource: ActionResources[A]];

/** Exact denial text from spec section 7, shown by Pilot and Server Actions. */
export const AUTHORITY_DENIED =
  "Authority check: Team Members cannot edit Tracker statuses or other members' tables. Only an Admin can make that change.";

export class AuthorityError extends Error {
  readonly action: Action;
  constructor(action: Action, message: string = AUTHORITY_DENIED) {
    super(message);
    this.name = 'AuthorityError';
    this.action = action;
  }
}

function isAssigned(user: Actor, clientId: string | null): boolean {
  return clientId !== null && user.assignedClientIds.has(clientId);
}

function ownsTrackerTask(user: Actor, r: TrackerEntryResource): boolean {
  return r.taskOwnerIds.includes(user.id) && isAssigned(user, r.clientId);
}

function canAddEvidence(user: Actor, target: EvidenceTarget): boolean {
  if (user.role === 'admin') return true;
  if (target.kind === 'trackerEntry') return ownsTrackerTask(user, target);
  return target.ownerId === user.id;
}

/** Admin-only actions that need no resource. */
const ADMIN_ONLY: ReadonlySet<Action> = new Set<Action>([
  'today.view',
  'tracker.edit',
  'tracker.setStatus',
  'tracker.setAdminApproval',
  'clients.edit',
  'clients.assign',
  'reports.manage',
  'weeklyMessages.generate',
  'weeklyMessages.send',
  'rules.edit',
  'blockers.edit',
  'ops.edit',
  'manage.view',
  'manage.edit',
  'team.setLead',
  'team.managePasswords',
  'settings.manageKeys',
  'hiring.manage',
  'hiring.offer.approve',
]);

/** Actions every active staff member may take. */
const ANY_STAFF: ReadonlySet<Action> = new Set<Action>([
  'tracker.view',
  'task.comment',
  'weeklyLinks.view',
  'chat.use',
  'chat.createGroup',
  'clients.view',
  'reports.view',
  'portalPreview.view',
  'rules.view',
  'blockers.add',
  'ops.view',
  'pilot.use',
]);

/**
 * Returns true when `user` may perform `action` on `resource`.
 * A missing or inactive user can do nothing.
 */
export function can<A extends Action>(user: Actor | null | undefined, action: A, ...args: ResourceArgs<A>): boolean {
  if (!user || !user.isActive) return false;
  const resource = args[0] as ActionResources[Action] | undefined;
  const admin = user.role === 'admin';

  if (ANY_STAFF.has(action)) return true;
  if (ADMIN_ONLY.has(action)) return admin;

  switch (action as Action) {
    case 'tracker.setLeadApproval': {
      const r = resource as TrackerEntryResource;
      return admin || (user.isLead && isAssigned(user, r.clientId));
    }
    case 'reports.delete':
      return admin || user.isLead;
    case 'hiring.view': {
      const r = resource as HiringResource;
      return admin || r.role !== null;
    }
    case 'hiring.move':
    case 'hiring.email': {
      const r = resource as HiringResource;
      return admin || r.role === 'hiring_manager' || r.role === 'coordinator';
    }
    case 'hiring.score': {
      const r = resource as HiringResource;
      return admin || r.role !== null;
    }
    case 'weekly.viewAll':
      return admin || user.isLead;
    case 'weekly.view': {
      const r = resource as WeeklyTabResource;
      return admin || user.isLead || r.memberIds.includes(user.id);
    }
    case 'weekly.addTask': {
      const r = resource as WeeklyTabResource;
      return admin || r.memberIds.includes(user.id);
    }
    case 'weekly.editMemberTask': {
      const r = resource as MemberTaskResource;
      return admin || r.ownerId === user.id;
    }
    case 'weekly.setLeadApproval': {
      const r = resource as MemberTaskResource;
      return admin || (user.isLead && (r.clientId === null || isAssigned(user, r.clientId)));
    }
    case 'weekly.setAdminApproval':
      return admin;
    case 'evidence.add':
      return canAddEvidence(user, resource as EvidenceTarget);
    case 'evidence.remove': {
      const r = resource as EvidenceLinkResource;
      return admin || (r.addedBy === user.id && canAddEvidence(user, r.target));
    }
    case 'weeklyLinks.edit':
      return admin || user.canEditWeeklyLinks;
    case 'chat.read': {
      const r = resource as ChatChannelResource;
      return r.memberIds.includes(user.id);
    }
    case 'team.setAdmin': {
      const r = resource as AdminChangeResource;
      if (!admin) return false;
      const removesLastAdmin = r.targetIsAdmin && !r.makeAdmin && r.activeAdminCount <= 1;
      return !removesLastAdmin;
    }
    default:
      return false;
  }
}

/** Throws AuthorityError when the action is not allowed. Use at the top of every Server Action. */
export function assertCan<A extends Action>(user: Actor | null | undefined, action: A, ...args: ResourceArgs<A>): asserts user is Actor {
  if (!can(user, action, ...args)) {
    throw new AuthorityError(action);
  }
}

/** Pilot's refusal: the verbatim authority line plus what was asked. */
export function pilotDenial(request: string): string {
  return `${AUTHORITY_DENIED}\nYou asked to ${request.trim().replace(/[.?!]+$/, '')}. Nothing was changed.`;
}

export function roleLabel(user: Pick<Actor, 'role'>, fn?: string | null): string {
  if (user.role === 'admin') return fn ? `Admin · ${fn}` : 'Admin';
  return 'Team Member';
}
