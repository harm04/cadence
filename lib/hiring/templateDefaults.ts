/**
 * Built-in email templates. The database rows are seeded from these (supabase/migrations/008_hiring_round11.sql
 * carries the same text; a test keeps the two in step) and "Reset to default" copies them back into the row.
 * Plain words, no company names, no long dashes.
 */
export const SYSTEM_KEYS = ['interview_invite', 'reschedule', 'rejection', 'offer', 'offer_reminder'] as const;
export type SystemKey = (typeof SYSTEM_KEYS)[number];
export type TemplateKind = 'interview_invite' | 'reschedule' | 'rejection' | 'offer' | 'custom';
export type ButtonLink = 'offer_link' | 'interview_link';

export interface TemplateDefault {
  key: SystemKey;
  kind: Exclude<TemplateKind, 'custom'>;
  name: string;
  description: string;
  subject: string;
  heading: string;
  body: string;
  button_label: string | null;
  button_link: ButtonLink | null;
}

export const TEMPLATE_DEFAULTS: readonly TemplateDefault[] = [
  {
    key: 'interview_invite',
    kind: 'interview_invite',
    name: 'Interview invite',
    description: 'Sent when you schedule an interview. Includes a calendar invite.',
    subject: 'Interview for {{opening_title}} at {{company_name}}',
    heading: 'Your interview',
    body: 'Hi {{candidate_first_name}},\n\nWe would like to invite you to {{interview_round}} for {{opening_title}}.\n\nWhen: {{interview_datetime}}\nWhere: {{interview_link}}\n\nA calendar invite is attached. Reply to this email if the time does not work.\n\nRegards,\n{{sender_name}}',
    button_label: null,
    button_link: null,
  },
  {
    key: 'reschedule',
    kind: 'reschedule',
    name: 'Interview rescheduled',
    description: 'Sent when you change an interview time. Includes an updated calendar invite.',
    subject: 'Updated time: interview for {{opening_title}}',
    heading: 'New interview time',
    body: 'Hi {{candidate_first_name}},\n\nYour {{interview_round}} for {{opening_title}} has a new time.\n\nWhen: {{interview_datetime}}\nWhere: {{interview_link}}\n\nThe calendar invite is updated. Reply to this email if the new time does not work.\n\nRegards,\n{{sender_name}}',
    button_label: null,
    button_link: null,
  },
  {
    key: 'rejection',
    kind: 'rejection',
    name: 'Rejection',
    description: 'Sent when you reject a candidate and choose to email them.',
    subject: 'Your application for {{opening_title}}',
    heading: 'Your application',
    body: 'Hi {{candidate_first_name}},\n\nThank you for your interest in {{opening_title}} at {{company_name}} and for the time you gave us. We have decided not to move forward with your application.\n\nWe wish you the best.\n\nRegards,\n{{sender_name}}',
    button_label: null,
    button_link: null,
  },
  {
    key: 'offer',
    kind: 'offer',
    name: 'Offer',
    description: 'Sent when an approved offer goes out. Includes the offer letter as a PDF.',
    subject: 'Your offer for {{opening_title}} at {{company_name}}',
    heading: 'Your offer from {{company_name}}',
    body: 'Hi {{candidate_first_name}},\n\nWe are pleased to share your offer for {{opening_title}} at {{company_name}}. Your offer letter is attached as a PDF. Use the button below to view the offer and accept or decline. You can also use this link:\n\n{{offer_link}}\n\nRegards,\n{{sender_name}}',
    button_label: 'View and accept offer',
    button_link: 'offer_link',
  },
  {
    key: 'offer_reminder',
    kind: 'offer',
    name: 'Offer reminder',
    description: 'Sent when you remind a candidate about an open offer. Includes the letter again.',
    subject: 'Reminder: your offer for {{opening_title}}',
    heading: 'A reminder about your offer',
    body: 'Hi {{candidate_first_name}},\n\nThis is a reminder about your offer for {{opening_title}} at {{company_name}}. The earlier link no longer works, so please use the button below or this new link:\n\n{{offer_link}}\n\nYour offer letter is attached again as a PDF.\n\nRegards,\n{{sender_name}}',
    button_label: 'View and accept offer',
    button_link: 'offer_link',
  },
];

export const defaultFor = (key: string): TemplateDefault | undefined => TEMPLATE_DEFAULTS.find((d) => d.key === key);

/** Group order and titles in the template list. */
export const TEMPLATE_GROUPS: { id: string; title: string; keys: SystemKey[] | null }[] = [
  { id: 'interview_invite', title: 'Interview invite', keys: ['interview_invite'] },
  { id: 'reschedule', title: 'Reschedule', keys: ['reschedule'] },
  { id: 'rejection', title: 'Rejection', keys: ['rejection'] },
  { id: 'offer', title: 'Offer', keys: ['offer', 'offer_reminder'] },
  { id: 'custom', title: 'Custom', keys: null },
];

/** Default stage list for a new opening. */
export const DEFAULT_STAGES = [
  { name: 'Applied', kind: 'applied' },
  { name: 'Screen', kind: 'screen' },
  { name: 'Interview round 1', kind: 'interview' },
  { name: 'Interview round 2', kind: 'interview' },
  { name: 'Offer', kind: 'offer' },
  { name: 'Hired', kind: 'hired' },
  { name: 'Rejected', kind: 'rejected' },
] as const;
