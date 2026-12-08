/** The Round 10 wording, used by the migration to tell an untouched seed from an edited row. */
export const LEGACY_SEEDS = [
  { kind: 'interview_invite', name: 'Interview invite', subject: 'Interview for {{opening_title}} at {{company_name}}', body: 'Hi {{candidate_first_name}},\n\nWe would like to invite you to an interview for {{opening_title}}.\n\nWhen: {{interview_datetime}}\nWhere: {{interview_link}}\n\nA calendar invite is attached. Reply to this email if the time does not work.\n\nRegards,\n{{sender_name}}' },
  { kind: 'reschedule', name: 'Interview rescheduled', subject: 'Updated time: interview for {{opening_title}}', body: 'Hi {{candidate_first_name}},\n\nYour interview for {{opening_title}} has a new time.\n\nWhen: {{interview_datetime}}\nWhere: {{interview_link}}\n\nThe calendar invite is updated.\n\nRegards,\n{{sender_name}}' },
  { kind: 'rejection', name: 'Rejection', subject: 'Your application for {{opening_title}}', body: 'Hi {{candidate_first_name}},\n\nThank you for your interest in {{opening_title}} at {{company_name}} and for the time you gave us. We have decided not to move forward with your application.\n\nWe wish you the best.\n\nRegards,\n{{sender_name}}' },
  { kind: 'offer', name: 'Offer', subject: 'Your offer for {{opening_title}}', body: 'Hi {{candidate_first_name}},\n\nWe are pleased to share your offer for {{opening_title}} at {{company_name}}. The letter is attached. Use the link below to accept or decline.\n\n{{offer_link}}\n\nRegards,\n{{sender_name}}' },
  { kind: 'assignment', name: 'Assignment', subject: 'Next step for {{opening_title}}', body: 'Hi {{candidate_first_name}},\n\nThe next step for {{opening_title}} is a short assignment. Details are below.\n\n{{interview_link}}\n\nRegards,\n{{sender_name}}' },
  { kind: 'custom', name: 'Test email', subject: 'Hiring email test', body: 'This is a test of the hiring sender for {{company_name}}.\n\nRegards,\n{{sender_name}}' },
] as const;

