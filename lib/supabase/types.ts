/**
 * Database types for supabase-js, written to match supabase/schema.sql.
 * After the project exists you can replace this file with generated types:
 *   npx supabase gen types typescript --project-id <id> > lib/supabase/types.ts
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type UserRole = 'admin' | 'member';
export type TrackerStatus = 'Due' | 'Done' | 'NA';
export type LeadApproval = 'Pending' | 'Approved' | 'Redo';
export type AdminApproval = 'Approved' | 'Redo';
export type ReportStatus = 'Preparing' | 'Ready' | 'Sent';
export type ClientType = 'Restaurant' | 'Clinics' | 'E-commerce' | 'Salon / Spa' | 'Real Estate' | 'Other';
export type NewOld = 'New' | 'Old';
export type ReportType = 'Monthly SEO report' | 'Monthly SEO + GBP' | 'GBP insights' | 'Website audit';
export type WeeklyMessageStatus = 'Draft ready' | 'Sent';

// Row types are type aliases (not interfaces) so they satisfy supabase-js's Record<string, unknown> constraint.
/** Insert shape: every column, with the ones that have defaults made optional. */
type Ins<R, Optional extends keyof R> = Omit<R, Optional> & Partial<Pick<R, Optional>>;
type Tbl<R, I> = { Row: R; Insert: I; Update: Partial<R>; Relationships: [] };

export type UsersProfileRow = {
  id: string;
  name: string;
  short_name: string;
  role: UserRole;
  function: string | null;
  work_email: string | null;
  is_lead: boolean;
  can_edit_weekly_links: boolean;
  weekly_tab: string | null;
  chat_sound: boolean;
  avatar_color: string | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type ClientRow = {
  id: string;
  client_code: string;
  name: string;
  client_type: ClientType;
  status_new_old: NewOld;
  onboarding_date: string;
  portal_email: string | null;
  sheet_url: string | null;
  drive_url: string | null;
  services: string[];
  sort_order: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ClientPortalUserRow = {
  id: string;
  client_id: string;
  email: string;
  auth_user_id: string | null;
};

export type ClientAssignmentRow = {
  client_id: string;
  user_id: string;
  created_at: string;
};

export type TaskMasterRow = {
  id: string;
  task_code: string;
  phase_seq: number;
  phase_code: string;
  phase_name: string;
  title: string;
  owner_label: string;
  owner_function: string | null;
  when_rule: string;
  offset_days: number;
  offset_end_days: number;
  client_visible: boolean;
  sort_order: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type TaskOwnerRow = {
  task_id: string;
  user_id: string;
};

export type TrackerEntryRow = {
  id: string;
  client_id: string;
  task_id: string;
  status: TrackerStatus | null;
  start_date: string;
  due_date: string;
  lead_approval: LeadApproval | null;
  lead_approved_by: string | null;
  admin_approval: AdminApproval | null;
  admin_approved_by: string | null;
  notes: string | null;
  client_visible: boolean;
  carried_over_count: number;
  done_at: string | null;
  updated_by: string | null;
  updated_at: string;
};

export type MemberTaskRow = {
  id: string;
  owner_id: string;
  client_id: string | null;
  title: string;
  due_date: string;
  lead_approval: LeadApproval | null;
  admin_approval: AdminApproval | null;
  created_at: string;
};

export type EvidenceLinkRow = {
  id: string;
  tracker_entry_id: string | null;
  member_task_id: string | null;
  url: string;
  http_status: number | null;
  last_checked_at: string | null;
  added_by: string;
  created_at: string;
};

export type WeeklyLinkWeekRow = {
  id: string;
  week_label: string;
  week_start: string;
  week_end: string;
  created_by: string | null;
  created_at: string;
};

export type WeeklyLinkRow = {
  id: string;
  week_id: string;
  week_label: string;
  client_type: ClientType;
  task_name: string;
  platforms: string | null;
  keywords: string | null;
  topics: string | null;
  sort_order: number;
  updated_by: string | null;
  updated_at: string;
};

export type ClientReportRow = {
  id: string;
  client_id: string;
  month_label: string;
  month_date: string;
  report_type: ReportType;
  file_url: string | null;
  storage_path: string | null;
  file_name: string | null;
  status: ReportStatus;
  hidden_from_client: boolean;
  uploaded_by: string | null;
  uploaded_at: string;
};

export type WeeklyMessageRow = {
  id: string;
  client_id: string;
  week_start: string;
  checks: Json;
  body: string;
  status: WeeklyMessageStatus;
  generated_by: string | null;
  model: string | null;
  sent_at: string | null;
  created_at: string;
};

export type ChatChannelRow = {
  id: string;
  name: string | null;
  is_dm: boolean;
  is_group: boolean;
  created_by: string | null;
  created_at: string;
};

export type ChatMemberRow = {
  channel_id: string;
  user_id: string;
  last_read_at: string;
};

export type ChatAttachment = {
  path: string;
  name: string;
  size: number;
  mime: string;
  width?: number;
  height?: number;
};

export type ChatMessageRow = {
  id: string;
  channel_id: string;
  sender_id: string;
  body: string | null;
  shared_entity_type: 'task' | 'client' | 'report' | 'screen' | null;
  shared_entity_id: string | null;
  shared_entities: Json;
  attachments: Json;
  created_at: string;
  edited_at: string | null;
};

export type ActivityLogRow = {
  id: number;
  actor_id: string | null;
  entity_type: string;
  entity_id: string;
  action: string;
  before: Json | null;
  after: Json | null;
  message: string | null;
  created_at: string;
};

export type BlockerRow = {
  id: string;
  client_id: string | null;
  blocked_by: string;
  owner_id: string | null;
  status: string;
  since: string;
  resolved_at: string | null;
  created_by: string | null;
};

export type PlaybookEntryRow = {
  id: string;
  kind: 'playbook' | 'rule' | 'checklist';
  title: string;
  body: string;
  sort_order: number;
};

export type JobRunRow = {
  id: number;
  job_key: 'nightly_sync' | 'weekend_carry' | 'health_daily' | 'weekly_backup' | 'monthly_archive' | 'portal_refresh' | 'hiring_sender_check';
  started_at: string;
  finished_at: string | null;
  ok: boolean | null;
  summary: Json | null;
};

export type PortalAuthAttemptRow = {
  id: number;
  email: string;
  kind: 'send' | 'verify_fail' | 'verify_ok';
  ip: string | null;
  created_at: string;
};

export type AppSettingsRow = {
  id: number;
  /** bytea columns travel as hex strings ("\\x..."). Encrypted by lib/settings.ts. */
  groq_api_key_enc: string | null;
  gemini_api_key_enc: string | null;
  slack_webhook_url_enc: string | null;
  resend_api_key_enc: string | null;
  resend_from_email: string | null;
  pilot_model_primary: string | null;
  pilot_model_fallback: string | null;
  slack_enabled: boolean;
  slack_due_reminder_enabled: boolean;
  slack_carry_over_enabled: boolean;
  slack_health_enabled: boolean;
  updated_by: string | null;
  updated_at: string;
};

export type PhaseRow = {
  phase_seq: number;
  phase_code: string;
  phase_name: string;
  phase_label: string;
  task_count: number;
};

export type Database = {
  public: {
    Tables: {
      users_profile: Tbl<
        UsersProfileRow,
        Ins<
          UsersProfileRow,
          | 'role'
          | 'function'
          | 'work_email'
          | 'is_lead'
          | 'can_edit_weekly_links'
          | 'weekly_tab'
          | 'chat_sound'
          | 'avatar_color'
          | 'is_active'
          | 'created_at'
          | 'updated_at'
        >
      >;
      clients: Tbl<
        ClientRow,
        Ins<
          ClientRow,
          'id' | 'client_type' | 'status_new_old' | 'portal_email' | 'sheet_url' | 'drive_url' | 'services' | 'archived_at' | 'created_at' | 'updated_at'
        >
      >;
      client_portal_users: Tbl<ClientPortalUserRow, Ins<ClientPortalUserRow, 'id' | 'auth_user_id'>>;
      client_assignments: Tbl<ClientAssignmentRow, Ins<ClientAssignmentRow, 'created_at'>>;
      tasks_master: Tbl<
        TaskMasterRow,
        Ins<TaskMasterRow, 'id' | 'owner_function' | 'client_visible' | 'archived_at' | 'created_at' | 'updated_at'>
      >;
      task_owners: Tbl<TaskOwnerRow, TaskOwnerRow>;
      tracker_entries: Tbl<
        TrackerEntryRow,
        Ins<
          TrackerEntryRow,
          | 'id'
          | 'status'
          | 'lead_approval'
          | 'lead_approved_by'
          | 'admin_approval'
          | 'admin_approved_by'
          | 'notes'
          | 'client_visible'
          | 'carried_over_count'
          | 'done_at'
          | 'updated_by'
          | 'updated_at'
        >
      >;
      member_tasks: Tbl<MemberTaskRow, Ins<MemberTaskRow, 'id' | 'client_id' | 'lead_approval' | 'admin_approval' | 'created_at'>>;
      evidence_links: Tbl<
        EvidenceLinkRow,
        Ins<EvidenceLinkRow, 'id' | 'tracker_entry_id' | 'member_task_id' | 'http_status' | 'last_checked_at' | 'created_at'>
      >;
      weekly_link_weeks: Tbl<WeeklyLinkWeekRow, Ins<WeeklyLinkWeekRow, 'id' | 'created_by' | 'created_at'>>;
      weekly_links: Tbl<
        WeeklyLinkRow,
        Ins<WeeklyLinkRow, 'id' | 'platforms' | 'keywords' | 'topics' | 'sort_order' | 'updated_by' | 'updated_at'>
      >;
      client_reports: Tbl<
        ClientReportRow,
        Ins<
          ClientReportRow,
          'id' | 'file_url' | 'storage_path' | 'file_name' | 'status' | 'hidden_from_client' | 'uploaded_by' | 'uploaded_at'
        >
      >;
      weekly_messages: Tbl<WeeklyMessageRow, Ins<WeeklyMessageRow, 'id' | 'status' | 'generated_by' | 'model' | 'sent_at' | 'created_at'>>;
      chat_channels: Tbl<ChatChannelRow, Ins<ChatChannelRow, 'id' | 'name' | 'is_dm' | 'is_group' | 'created_by' | 'created_at'>>;
      chat_members: Tbl<ChatMemberRow, Ins<ChatMemberRow, 'last_read_at'>>;
      chat_messages: Tbl<
        ChatMessageRow,
        Ins<
          ChatMessageRow,
          'id' | 'body' | 'shared_entity_type' | 'shared_entity_id' | 'shared_entities' | 'attachments' | 'created_at' | 'edited_at'
        >
      >;
      activity_log: Tbl<ActivityLogRow, Ins<ActivityLogRow, 'id' | 'actor_id' | 'before' | 'after' | 'message' | 'created_at'>>;
      blockers: Tbl<BlockerRow, Ins<BlockerRow, 'id' | 'client_id' | 'owner_id' | 'status' | 'since' | 'resolved_at' | 'created_by'>>;
      playbook_entries: Tbl<PlaybookEntryRow, Ins<PlaybookEntryRow, 'id' | 'kind' | 'sort_order'>>;
      app_settings: Tbl<AppSettingsRow, Partial<AppSettingsRow>>;
      portal_auth_attempts: Tbl<PortalAuthAttemptRow, Ins<PortalAuthAttemptRow, 'id' | 'ip' | 'created_at'>>;
      job_runs: Tbl<JobRunRow, Ins<JobRunRow, 'id' | 'started_at' | 'finished_at' | 'ok' | 'summary'>>;
    };
    Views: {
      team_public: { Row: UsersProfileRow; Relationships: [] };
      phases_v: { Row: PhaseRow; Relationships: [] };
    };
    Functions: {
      today_ist: { Args: Record<string, never>; Returns: string };
      tracker_grid: { Args: Record<string, never>; Returns: unknown };
      weekly_table: { Args: { p_member_ids: string[]; p_month: string }; Returns: unknown };
      assigned_projects: { Args: { p_user_id: string }; Returns: unknown };
      entry_detail: { Args: { p_client_id: string; p_task_id: string }; Returns: unknown };
      entry_ref: { Args: { p_entry_id: string }; Returns: unknown };
      my_profile_id: { Args: Record<string, never>; Returns: string | null };
      is_staff: { Args: Record<string, never>; Returns: boolean };
      is_admin: { Args: Record<string, never>; Returns: boolean };
      has_hiring_access: { Args: Record<string, never>; Returns: boolean };
      is_lead: { Args: Record<string, never>; Returns: boolean };
      portal_client_id: { Args: Record<string, never>; Returns: string | null };
      my_channel_unreads: { Args: Record<string, never>; Returns: unknown };
      my_unread_count: { Args: Record<string, never>; Returns: number };
      mark_channel_read: { Args: { p_channel_id: string }; Returns: undefined };
      set_lead_approval: { Args: { p_entry_id: string; p_value: LeadApproval | null }; Returns: TrackerEntryRow };
      set_member_task_lead_approval: { Args: { p_task_id: string; p_value: LeadApproval | null }; Returns: MemberTaskRow };
      admin_set_password_display: { Args: { p_user_id: string; p_password: string; p_key: string }; Returns: undefined };
      admin_reveal_password: { Args: { p_user_id: string; p_key: string; p_reason?: 'reveal' | 'copy' }; Returns: string | null };
      reorder_rows: { Args: { p_kind: 'clients' | 'tasks' | 'team'; p_ids: string[] }; Returns: number };
      set_task_client_visible: { Args: { p_task_id: string; p_value: boolean }; Returns: undefined };
      reassign_client: { Args: { p_client_id: string; p_from: string; p_to: string }; Returns: undefined };
      tasks_on_day: { Args: { p_user_id: string; p_day: string }; Returns: Json };
      set_task_owners: { Args: { p_task_id: string; p_label: string }; Returns: undefined };
      auth_user_id_by_email: { Args: { p_email: string }; Returns: string | null };
      portal_snapshot: { Args: { p_client_id: string; p_today: string }; Returns: unknown };
      job_due_counts: { Args: { p_day: string }; Returns: unknown };
      job_weekend_carry: { Args: { p_from: string; p_to: string }; Returns: unknown };
      today_overview: { Args: Record<string, never>; Returns: unknown };
      week_start_ist: { Args: { p_day?: string }; Returns: string };
      client_360: { Args: { p_client_id: string }; Returns: unknown };
      weekly_message_facts: { Args: { p_client_id: string; p_week_start: string }; Returns: unknown };
      weekly_messages_overview: { Args: { p_week_start: string }; Returns: unknown };
      create_chat_group: { Args: { p_name: string; p_member_ids: string[] }; Returns: string };
      open_dm: { Args: { p_other_id: string }; Returns: string };
    };
    Enums: {
      user_role: UserRole;
      tracker_status: TrackerStatus;
      lead_approval: LeadApproval;
      admin_approval: AdminApproval;
      report_status: ReportStatus;
      client_type: ClientType;
      new_old: NewOld;
    };
    CompositeTypes: Record<string, never>;
  };
};
