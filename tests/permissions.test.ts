import { describe, expect, it } from 'vitest';
import { AUTHORITY_DENIED, AuthorityError, assertCan, can, pilotDenial, type Actor, type SimpleAction } from '@/lib/auth/permissions';
import { isAdminOnlyPath, isViewOnlyPath, navFor } from '@/lib/nav';

const CLIENT_A = 'client-a'; // assigned to the member and the lead
const CLIENT_B = 'client-b'; // assigned to nobody below

const admin: Actor = {
  id: 'harsh',
  role: 'admin',
  isLead: false,
  canEditWeeklyLinks: true,
  isActive: true,
  assignedClientIds: new Set(),
};
const lead: Actor = {
  id: 'rizwan',
  role: 'member',
  isLead: true,
  canEditWeeklyLinks: true,
  isActive: true,
  assignedClientIds: new Set([CLIENT_A]),
};
const otherLead: Actor = { ...lead, id: 'arshitha', canEditWeeklyLinks: false };
const member: Actor = {
  id: 'jiya',
  role: 'member',
  isLead: false,
  canEditWeeklyLinks: false,
  isActive: true,
  assignedClientIds: new Set([CLIENT_A]),
};

const jiyaEntry = { clientId: CLIENT_A, taskOwnerIds: ['ameen', 'jiya'] };
const jiyaEntryUnassigned = { clientId: CLIENT_B, taskOwnerIds: ['ameen', 'jiya'] };
const someoneElsesEntry = { clientId: CLIENT_A, taskOwnerIds: ['rizwan'] };

const ADMIN_ONLY: SimpleAction[] = [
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
];

const ANY_STAFF: SimpleAction[] = [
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
];

describe('Admin', () => {
  it('can do every admin-only action', () => {
    for (const a of ADMIN_ONLY) expect(can(admin, a), a).toBe(true);
  });
  it('can do every staff action', () => {
    for (const a of ANY_STAFF) expect(can(admin, a), a).toBe(true);
  });
  it('can approve, edit any weekly row and manage evidence anywhere', () => {
    expect(can(admin, 'tracker.setLeadApproval', jiyaEntryUnassigned)).toBe(true);
    expect(can(admin, 'weekly.view', { memberIds: ['jiya'] })).toBe(true);
    expect(can(admin, 'weekly.addTask', { memberIds: ['jiya'] })).toBe(true);
    expect(can(admin, 'weekly.editMemberTask', { ownerId: 'jiya', clientId: CLIENT_A })).toBe(true);
    expect(can(admin, 'weekly.setAdminApproval', { ownerId: 'jiya', clientId: CLIENT_A })).toBe(true);
    expect(can(admin, 'evidence.add', { kind: 'trackerEntry', ...jiyaEntryUnassigned })).toBe(true);
    expect(can(admin, 'evidence.remove', { addedBy: 'jiya', target: { kind: 'trackerEntry', ...jiyaEntry } })).toBe(true);
    expect(can(admin, 'weeklyLinks.edit')).toBe(true);
  });
  it('can grant Admin and remove it from another Admin', () => {
    expect(can(admin, 'team.setAdmin', { targetUserId: 'jiya', targetIsAdmin: false, makeAdmin: true, activeAdminCount: 1 })).toBe(true);
    expect(can(admin, 'team.setAdmin', { targetUserId: 'x', targetIsAdmin: true, makeAdmin: false, activeAdminCount: 2 })).toBe(true);
  });
  it('cannot remove the last Admin', () => {
    expect(can(admin, 'team.setAdmin', { targetUserId: 'harsh', targetIsAdmin: true, makeAdmin: false, activeAdminCount: 1 })).toBe(false);
  });
  it('reads only chat channels they belong to', () => {
    expect(can(admin, 'chat.read', { memberIds: ['harsh', 'jiya'] })).toBe(true);
    expect(can(admin, 'chat.read', { memberIds: ['jiya', 'ameen'] })).toBe(false);
  });
});

describe('Lead member', () => {
  it('cannot do admin-only actions', () => {
    for (const a of ADMIN_ONLY) expect(can(lead, a), a).toBe(false);
  });
  it('can do every staff action', () => {
    for (const a of ANY_STAFF) expect(can(lead, a), a).toBe(true);
  });
  it('sets lead approval only on assigned clients', () => {
    expect(can(lead, 'tracker.setLeadApproval', jiyaEntry)).toBe(true);
    expect(can(lead, 'tracker.setLeadApproval', jiyaEntryUnassigned)).toBe(false);
    expect(can(lead, 'weekly.setLeadApproval', { ownerId: 'jiya', clientId: CLIENT_A })).toBe(true);
    expect(can(lead, 'weekly.setLeadApproval', { ownerId: 'jiya', clientId: CLIENT_B })).toBe(false);
    expect(can(lead, 'weekly.setLeadApproval', { ownerId: 'jiya', clientId: null })).toBe(true);
  });
  it('never sets Admin approval or Tracker status', () => {
    expect(can(lead, 'weekly.setAdminApproval', { ownerId: 'jiya', clientId: CLIENT_A })).toBe(false);
    expect(can(lead, 'tracker.setStatus')).toBe(false);
  });
  it('reads every weekly tab but adds tasks only to their own', () => {
    expect(can(lead, 'weekly.viewAll')).toBe(true);
    expect(can(lead, 'weekly.view', { memberIds: ['jiya'] })).toBe(true);
    expect(can(lead, 'weekly.addTask', { memberIds: ['jiya'] })).toBe(false);
    expect(can(lead, 'weekly.addTask', { memberIds: ['rizwan'] })).toBe(true);
    expect(can(lead, 'weekly.editMemberTask', { ownerId: 'jiya', clientId: CLIENT_A })).toBe(false);
  });
  it('edits weekly links only with can_edit_weekly_links', () => {
    expect(can(lead, 'weeklyLinks.edit')).toBe(true);
    expect(can(otherLead, 'weeklyLinks.edit')).toBe(false);
  });
  it('adds proof only to tasks they own on assigned clients', () => {
    expect(can(lead, 'evidence.add', { kind: 'trackerEntry', ...someoneElsesEntry })).toBe(true);
    expect(can(lead, 'evidence.add', { kind: 'trackerEntry', ...jiyaEntry })).toBe(false);
  });
});

describe('Member', () => {
  it('cannot do admin-only actions', () => {
    for (const a of ADMIN_ONLY) expect(can(member, a), a).toBe(false);
  });
  it('can do every staff action', () => {
    for (const a of ANY_STAFF) expect(can(member, a), a).toBe(true);
  });
  it('cannot set any approval', () => {
    expect(can(member, 'tracker.setLeadApproval', jiyaEntry)).toBe(false);
    expect(can(member, 'weekly.setLeadApproval', { ownerId: 'jiya', clientId: CLIENT_A })).toBe(false);
    expect(can(member, 'weekly.setAdminApproval', { ownerId: 'jiya', clientId: CLIENT_A })).toBe(false);
  });
  it('sees and edits only their own weekly table', () => {
    expect(can(member, 'weekly.viewAll')).toBe(false);
    expect(can(member, 'weekly.view', { memberIds: ['jiya'] })).toBe(true);
    expect(can(member, 'weekly.view', { memberIds: ['arshitha', 'aayush'] })).toBe(false);
    expect(can(member, 'weekly.addTask', { memberIds: ['jiya'] })).toBe(true);
    expect(can(member, 'weekly.addTask', { memberIds: ['ameen'] })).toBe(false);
    expect(can(member, 'weekly.editMemberTask', { ownerId: 'jiya', clientId: CLIENT_A })).toBe(true);
    expect(can(member, 'weekly.editMemberTask', { ownerId: 'ameen', clientId: CLIENT_A })).toBe(false);
  });
  it('adds and removes own proof links only on own tasks for assigned clients', () => {
    expect(can(member, 'evidence.add', { kind: 'trackerEntry', ...jiyaEntry })).toBe(true);
    expect(can(member, 'evidence.add', { kind: 'trackerEntry', ...jiyaEntryUnassigned })).toBe(false);
    expect(can(member, 'evidence.add', { kind: 'trackerEntry', ...someoneElsesEntry })).toBe(false);
    expect(can(member, 'evidence.add', { kind: 'memberTask', ownerId: 'jiya', clientId: null })).toBe(true);
    expect(can(member, 'evidence.add', { kind: 'memberTask', ownerId: 'ameen', clientId: null })).toBe(false);
    expect(can(member, 'evidence.remove', { addedBy: 'jiya', target: { kind: 'trackerEntry', ...jiyaEntry } })).toBe(true);
    expect(can(member, 'evidence.remove', { addedBy: 'ameen', target: { kind: 'trackerEntry', ...jiyaEntry } })).toBe(false);
  });
  it('cannot edit weekly links or change Admin rights', () => {
    expect(can(member, 'weeklyLinks.edit')).toBe(false);
    expect(can(member, 'team.setAdmin', { targetUserId: 'jiya', targetIsAdmin: false, makeAdmin: true, activeAdminCount: 1 })).toBe(false);
  });
});

describe('Inactive or missing users', () => {
  it('can do nothing', () => {
    expect(can(null, 'tracker.view')).toBe(false);
    expect(can(undefined, 'chat.use')).toBe(false);
    expect(can({ ...admin, isActive: false }, 'manage.view')).toBe(false);
  });
});

describe('assertCan and Pilot denial', () => {
  it('throws the exact authority message', () => {
    expect(() => assertCan(member, 'tracker.setStatus')).toThrow(AuthorityError);
    expect(() => assertCan(member, 'tracker.setStatus')).toThrow(AUTHORITY_DENIED);
    expect(() => assertCan(admin, 'tracker.setStatus')).not.toThrow();
  });
  it('builds the Pilot refusal from spec 7', () => {
    expect(pilotDenial('mark Northshore Image Submission Done.')).toBe(
      `${AUTHORITY_DENIED}\nYou asked to mark Northshore Image Submission Done. Nothing was changed.`,
    );
  });
});

describe('Navigation and routes', () => {
  it('hides Today and Manage from members only', () => {
    const keys = (a: Actor) => navFor(a).flatMap((s) => s.items.map((i) => i.key));
    expect(keys(admin)).toEqual(expect.arrayContaining(['today', 'manage']));
    expect(keys(member)).not.toContain('today');
    expect(keys(member)).not.toContain('manage');
    expect(keys(lead)).not.toContain('manage');
  });
  it('marks Admin-only routes', () => {
    expect(isAdminOnlyPath('/today')).toBe(true);
    expect(isAdminOnlyPath('/manage')).toBe(true);
    expect(isAdminOnlyPath('/manage/team')).toBe(true);
    expect(isAdminOnlyPath('/tracker')).toBe(false);
    expect(isAdminOnlyPath('/todayx')).toBe(false);
  });
  it('shows View only on read-only pages for members', () => {
    for (const p of ['/tracker', '/clients/PXL-024', '/reports', '/portal-preview/PXL-001', '/weekly-links', '/rules', '/ops']) {
      expect(isViewOnlyPath(member, p), p).toBe(true);
      expect(isViewOnlyPath(admin, p), p).toBe(false);
    }
    expect(isViewOnlyPath(member, '/weekly/jiya')).toBe(false);
    expect(isViewOnlyPath(member, '/chat/x')).toBe(false);
    expect(isViewOnlyPath(lead, '/weekly-links')).toBe(false);
  });
});
