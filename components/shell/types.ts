import type { Role } from '@/lib/auth/permissions';

/** The signed-in staff member as passed from the server layout to client components. */
export interface ShellUser {
  id: string;
  name: string;
  shortName: string;
  /** Label of the weekly tab this person appears under, e.g. 'Member 5' or 'Member 2 / Member 3'. */
  weeklyTab: string;
  role: Role;
  function: string | null;
  avatarColor: string | null;
  isLead: boolean;
  canEditWeeklyLinks: boolean;
  assignedClientIds: string[];
  /** Team chat chime on new messages (users_profile.chat_sound). */
  chatSound: boolean;
  /** Admin, or on a hiring team. Controls the Hiring sidebar item. */
  hiringAccess: boolean;
}

export interface ShellCounts {
  clients: number;
  tasks: number;
  unread: number;
}

/** A member's weekly tab label: the shared label when set, else their short name. */
export function weeklyTabLabel(member: { short_name: string; weekly_tab: string | null }): string {
  return member.weekly_tab ?? member.short_name;
}

/** URL slug for a weekly tab label: 'Member 2 / Member 3' becomes 'member-2-member-3'. */
export function weeklyTabSlug(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
