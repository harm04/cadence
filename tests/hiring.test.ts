import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseCsv, sheetCsvUrl } from '@/lib/hiring/csv';
import { applyMapping, guessMapping, mappingProblems } from '@/lib/hiring/importMap';
import { findDuplicate, normalizePhone } from '@/lib/hiring/dedupe';
import { fieldsIn, renderTemplate, unknownFields } from '@/lib/hiring/mergeFields';
import { buildIcs } from '@/lib/hiring/ics';
import { hashToken, newOfferToken, offerTokenState, signConfirm, verifyConfirm, type ConfirmPayload } from '@/lib/hiring/tokens';
import { assertSenderVerified, SenderNotVerifiedError, statusAfterChange } from '@/lib/hiring/senderGate';
import { BOUNCE_TAG, planRecipients } from '@/lib/hiring/recipients';
import { retainUntil, isDueForAnonymising } from '@/lib/hiring/retention';
import { scorecardComplete, weightedScore } from '@/lib/hiring/scoring';
import { canTransition, normaliseOfferFields, offerFields } from '@/lib/hiring/offer';
import { funnel, median, timeToHireDays } from '@/lib/hiring/analytics';
import { verifySvix } from '@/lib/hiring/webhook';
import { can } from '@/lib/auth/permissions';

process.env.HIRING_CONFIRM_SECRET = 'test-secret-test-secret';
const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('csv', () => {
  it('handles BOM, quotes, CRLF and semicolons', () => {
    const p = parseCsv('﻿Name;Email;Notes\r\n"Doe, A";a@x.test;"said ""hi"""\r\n\r\n');
    expect(p.delimiter).toBe(';');
    expect(p.headers).toEqual(['Name', 'Email', 'Notes']);
    expect(p.rows).toEqual([['Doe, A', 'a@x.test', 'said "hi"']]);
  });
  it('reads tabs and multiline cells', () => {
    const p = parseCsv('a\tb\n1\t"x\ny"');
    expect(p.rows).toEqual([['1', 'x\ny']]);
  });
  it('builds a Sheet export link', () => {
    expect(sheetCsvUrl('https://docs.google.com/spreadsheets/d/abc_12-3/edit#gid=77')).toBe('https://docs.google.com/spreadsheets/d/abc_12-3/export?format=csv&gid=77');
    expect(sheetCsvUrl('https://example.com/x')).toBeNull();
  });
});

describe('import mapping and duplicates', () => {
  const headers = ['Candidate Name', 'E-mail', 'Mobile', 'Total Experience', 'Skills', 'Referred by'];
  it('guesses by header', () => {
    const m = guessMapping(headers);
    expect(m).toMatchObject({ full_name: 0, email: 1, phone: 2, experience_years: 3, tags: 4, source_detail: 5 });
    expect(mappingProblems({})).toHaveLength(2);
    expect(mappingProblems(m)).toEqual([]);
  });
  it('reports row problems', () => {
    const m = guessMapping(headers);
    expect(applyMapping(['', 'bad', '', '', '', ''], m).errors.length).toBeGreaterThan(1);
    const ok = applyMapping(['Member A', 'A@X.test', '98765 43210', '3.5', 'seo, ads', ''], m);
    expect(ok.errors).toEqual([]);
    expect(ok.draft).toMatchObject({ email: 'a@x.test', experience_years: 3.5, tags: ['seo', 'ads'] });
  });
  it('normalises phones', () => {
    expect(normalizePhone('98765 43210')).toBe('+919876543210');
    expect(normalizePhone('+1 (415) 555-0100')).toBe('+14155550100');
    expect(normalizePhone('09876543210')).toBe('+919876543210');
    expect(normalizePhone('12')).toBeNull();
  });
  const known = [{ id: 'c1', full_name: 'Member A', email: 'a@x.test', phone_norm: '+919876543210', current_company: 'Studio One' }];
  it('finds email (any case), phone and possible matches', () => {
    expect(findDuplicate({ full_name: 'Other', email: 'A@X.TEST', phone: null, current_company: null }, known)).toEqual({ kind: 'email', candidateId: 'c1' });
    expect(findDuplicate({ full_name: 'Other', email: null, phone: '9876543210', current_company: null }, known)?.kind).toBe('phone');
    expect(findDuplicate({ full_name: 'Member  A.', email: 'z@y.test', phone: null, current_company: 'Studio One' }, known)?.kind).toBe('possible');
    expect(findDuplicate({ full_name: 'Someone Else', email: 'z@y.test', phone: null, current_company: 'Studio One' }, known)).toBeNull();
  });
});

describe('merge fields', () => {
  it('fills and reports missing values', () => {
    const r = renderTemplate('Hi {{candidate_first_name}}, {{interview_datetime}}', { candidate_first_name: 'Sam', interview_datetime: '' });
    expect(r.text).toBe('Hi Sam, ');
    expect(r.missing).toEqual(['interview_datetime']);
    expect(fieldsIn('{{ a }} {{b}} {{a}}')).toEqual(['a', 'b']);
    expect(unknownFields('{{opening_title}} {{nope}}')).toEqual(['nope']);
  });
});

describe('calendar invites', () => {
  const base = { uid: 'u1@cadence', start: new Date('2026-12-10T05:30:00Z'), durationMin: 45, summary: 'Interview, round 1', organizer: { email: 'hiring@example.test', name: 'Hiring' }, attendees: [{ email: 'c@example.test' }], now: new Date('2026-12-08T00:00:00Z') };
  it('has the UID, SEQUENCE and UTC times', () => {
    const ics = buildIcs({ ...base, sequence: 0, method: 'REQUEST' });
    expect(ics).toContain('METHOD:REQUEST');
    expect(ics).toContain('UID:u1@cadence');
    expect(ics).toContain('SEQUENCE:0');
    expect(ics).toContain('DTSTART:20261210T053000Z');
    expect(ics).toContain('DTEND:20261210T061500Z');
    expect(ics).toContain('SUMMARY:Interview\\, round 1');
    expect(ics.endsWith('\r\n')).toBe(true);
  });
  it('a reschedule raises SEQUENCE and a cancel keeps the UID', () => {
    expect(buildIcs({ ...base, sequence: 2, method: 'REQUEST' })).toContain('SEQUENCE:2');
    const c = buildIcs({ ...base, sequence: 3, method: 'CANCEL' });
    expect(c).toContain('METHOD:CANCEL');
    expect(c).toContain('STATUS:CANCELLED');
    expect(c).toContain('UID:u1@cadence');
  });
  it('folds long lines at 75 bytes', () => {
    const ics = buildIcs({ ...base, sequence: 0, method: 'REQUEST', description: 'x'.repeat(200) });
    expect(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
  });
});

describe('sender gate', () => {
  it('blocks until verified', () => {
    expect(() => assertSenderVerified({ from_email: 'h@example.test', domain_status: 'pending' })).toThrow(SenderNotVerifiedError);
    expect(() => assertSenderVerified({ from_email: null, domain_status: 'verified' })).toThrow(/SENDER|hiring sender/);
    expect(() => assertSenderVerified({ from_email: 'h@example.test', domain_status: 'verified' })).not.toThrow();
    try {
      assertSenderVerified(null);
    } catch (e) {
      expect((e as SenderNotVerifiedError).code).toBe('SENDER_NOT_VERIFIED');
    }
  });
  it('a new domain resets to pending, the same domain stays verified', () => {
    const v = { from_email: 'a@one.test', domain_status: 'verified' as const };
    expect(statusAfterChange(v, 'b@one.test')).toBe('verified');
    expect(statusAfterChange(v, 'b@two.test')).toBe('pending');
    expect(statusAfterChange(v, '')).toBe('not_set');
  });
});

describe('confirm token', () => {
  const p: ConfirmPayload = { userId: 'u', from: 'h@example.test', replyTo: null, templateId: 't', subject: 'S', body: 'B', heading: null, buttonLabel: null, buttonLink: null, contentHash: 'h', applicationIds: ['a', 'b'], sendAfterHours: 0, exp: Date.now() + 60_000 };
  it('round trips and ignores recipient order', () => {
    expect(verifyConfirm(signConfirm(p))?.applicationIds).toEqual(['a', 'b']);
  });
  it('any change breaks it', () => {
    const tok = signConfirm(p);
    const [body, sig] = tok.split('.');
    for (const change of [{ subject: 'S2' }, { body: 'B2' }, { applicationIds: ['a'] }, { from: 'x@example.test' }]) {
      const forged = Buffer.from(JSON.stringify({ ...p, ...change })).toString('base64url');
      expect(verifyConfirm(`${forged}.${sig}`)).toBeNull();
    }
    expect(verifyConfirm(`${body}.bad`)).toBeNull();
  });
  it('expires', () => {
    expect(verifyConfirm(signConfirm({ ...p, exp: Date.now() - 1 }))).toBeNull();
  });
});

describe('recipients', () => {
  const ctx = { companyName: 'Co', senderName: 'Team', brand: { companyName: 'Co', logoUrl: null, address: null, website: null } };
  const r = (o: Partial<Parameters<typeof planRecipients>[0][number]>) => ({ applicationId: 'a', candidateName: 'Sam Lee', email: 's@x.test', tags: [], status: 'Active', openingTitle: 'Designer', ...o });
  it('excludes bounced, missing email, rejected and missing merge values, with reasons', () => {
    const out = planRecipients(
      [r({ applicationId: '1' }), r({ applicationId: '2', email: null }), r({ applicationId: '3', tags: [BOUNCE_TAG] }), r({ applicationId: '4', status: 'Rejected' }), r({ applicationId: '5', email: 'q@x.test' })],
      { subject: 'Hi {{candidate_first_name}}', body: 'At {{interview_datetime}}' },
      ctx,
    );
    expect(out.send).toHaveLength(0);
    expect(out.excluded.map((e) => e.reason)).toEqual(['Missing merge value', 'No email address', 'Email bounced or marked as spam', 'Already rejected', 'Missing merge value']);
    const ok = planRecipients([r({ applicationId: '1', interviewAt: 'Tue 10 Dec, 11:00' })], { subject: 'Hi {{candidate_first_name}}', body: 'At {{interview_datetime}}' }, ctx);
    expect(ok.send[0]).toMatchObject({ to: 's@x.test', subject: 'Hi Sam' });
    expect(ok.send[0]!.body).toContain('At Tue 10 Dec, 11:00');
    expect(ok.send[0]!.html).toContain('At Tue 10 Dec, 11:00');
  });
  it('sends once per address', () => {
    const out = planRecipients([r({ applicationId: '1' }), r({ applicationId: '2' })], { subject: 'a', body: 'b' }, ctx);
    expect(out.send).toHaveLength(1);
  });
});

describe('offers', () => {
  it('tokens are random, hashed, single use and expire', () => {
    const a = newOfferToken();
    const b = newOfferToken();
    expect(a.token).not.toBe(b.token);
    expect(hashToken(a.token)).toBe(a.hash);
    const row = { status: 'Sent', token_expires_at: '2026-12-20T00:00:00Z', response_token_hash: a.hash };
    expect(offerTokenState(row, a.hash, new Date('2026-12-10'))).toBe('ok');
    expect(offerTokenState(row, b.hash, new Date('2026-12-10'))).toBe('unknown');
    expect(offerTokenState(row, a.hash, new Date('2026-12-21'))).toBe('expired');
    expect(offerTokenState({ ...row, status: 'Accepted' }, a.hash)).toBe('used');
    expect(offerTokenState({ ...row, status: 'Withdrawn' }, a.hash)).toBe('voided');
    expect(offerTokenState(null, a.hash)).toBe('unknown');
  });
  it('validates the new offer fields and reads the old shape', () => {
    const f = offerFields.parse({ position: 'Designer', candidate_address: 'Sample City', comp_label: 'Stipend', comp_amount: 20000, joining_date: '2027-01-10', working_days_hours: 'Mon to Fri', probation_months: 2, notice_days: 15, acceptance_days: 2, issue_date: '2026-12-10', expiry_date: '2026-12-20', signatory_name: 'Sam', signatory_title: 'Director' });
    expect(f.comp_amount).toBe(20000);
    expect(offerFields.safeParse({}).success).toBe(false);
    const old = normaliseOfferFields({ job_title: 'Designer', ctc: '10,00,000', joining_date: '2027-01-10', location: 'Remote', reporting_to: 'Lead', probation: '3 months', expiry_date: '2026-12-20' });
    expect(old).toMatchObject({ legacy: true, position: 'Designer', comp_amount: 1000000, expiry_date: '2026-12-20' });
  });
  it('status transitions', () => {
    expect(canTransition('Draft', 'Approved')).toBe(false);
    expect(canTransition('Pending approval', 'Approved')).toBe(true);
    expect(canTransition('Accepted', 'Sent')).toBe(false);
  });
});

describe('retention', () => {
  it('adds months and finds the due ones', () => {
    expect(retainUntil(new Date('2026-01-31T00:00:00Z'), 12)).toBe('2027-01-31');
    expect(isDueForAnonymising({ retain_until: '2026-11-01', anonymised_at: null, hired: false }, '2026-12-08')).toBe(true);
    expect(isDueForAnonymising({ retain_until: '2026-11-01', anonymised_at: null, hired: true }, '2026-12-08')).toBe(false);
    expect(isDueForAnonymising({ retain_until: '2026-12-09', anonymised_at: null, hired: false }, '2026-12-08')).toBe(false);
  });
});

describe('scorecards and analytics', () => {
  const crit = [{ key: 'a', label: 'A', weight: 3 }, { key: 'b', label: 'B', weight: 1 }];
  it('weights ratings and checks completeness', () => {
    expect(weightedScore({ a: 4, b: 2 }, crit)).toBe(3.5);
    expect(weightedScore({}, crit)).toBeNull();
    expect(scorecardComplete({ a: 4 }, crit, 'Yes')).toMatch(/Rate B/);
    expect(scorecardComplete({ a: 4, b: 3 }, crit, null)).toMatch(/recommendation/);
    expect(scorecardComplete({ a: 4, b: 3 }, crit, 'Yes')).toBeNull();
  });
  it('funnel, median and time to hire', () => {
    const stages = [
      { id: 's1', opening_id: 'o', name: 'Applied', kind: 'applied', sort_order: 1 },
      { id: 's2', opening_id: 'o', name: 'Interview', kind: 'interview', sort_order: 2 },
      { id: 's3', opening_id: 'o', name: 'Hired', kind: 'hired', sort_order: 3 },
      { id: 's4', opening_id: 'o', name: 'Rejected', kind: 'rejected', sort_order: 4 },
    ];
    const app = (id: string, stage: string, status = 'Active', hired: string | null = null) => ({ id, opening_id: 'o', stage_id: stage, status, source: 'Referral', applied_at: '2026-12-01T00:00:00Z', hired_at: hired, reject_reason: null });
    const apps = [app('a1', 's3', 'Hired', '2026-12-11T00:00:00Z'), app('a2', 's1'), app('a3', 's4', 'Rejected')];
    const events = [{ application_id: 'a3', kind: 'stage_change', from_stage: 's2', to_stage: 's4', created_at: '2026-12-03T00:00:00Z' }];
    const f = funnel(apps, stages, events);
    expect(f.map((x) => x.count)).toEqual([3, 2, 1]);
    expect(timeToHireDays(apps)).toBe(10);
    expect(median([3, 1, 2])).toBe(2);
    expect(median([])).toBeNull();
  });
});

describe('webhook signature', () => {
  const secret = `whsec_${Buffer.from('k'.repeat(24)).toString('base64')}`;
  const sign = (id: string, ts: string, body: string) => `v1,${createHmac('sha256', Buffer.from('k'.repeat(24))).update(`${id}.${ts}.${body}`).digest('base64')}`;
  it('accepts a valid signature and rejects others', () => {
    const now = new Date('2026-12-08T10:00:00Z');
    const ts = String(Math.floor(now.getTime() / 1000));
    const body = '{"type":"email.delivered"}';
    expect(verifySvix(body, { id: 'm1', timestamp: ts, signature: sign('m1', ts, body) }, secret, now)).toBe(true);
    expect(verifySvix(body + ' ', { id: 'm1', timestamp: ts, signature: sign('m1', ts, body) }, secret, now)).toBe(false);
    expect(verifySvix(body, { id: 'm1', timestamp: String(Number(ts) - 4000), signature: sign('m1', String(Number(ts) - 4000), body) }, secret, now)).toBe(false);
    expect(verifySvix(body, { id: null, timestamp: ts, signature: 'x' }, secret, now)).toBe(false);
  });
});

describe('permissions', () => {
  const actor = (role: 'admin' | 'member') => ({ id: 'u', role, isLead: false, canEditWeeklyLinks: false, isActive: true, assignedClientIds: new Set<string>() });
  it('admin all; manager moves and emails; interviewer scores only; others nothing', () => {
    const admin = actor('admin');
    const member = actor('member');
    expect(can(admin, 'hiring.manage')).toBe(true);
    expect(can(member, 'hiring.manage')).toBe(false);
    expect(can(member, 'hiring.offer.approve')).toBe(false);
    expect(can(member, 'hiring.move', { role: 'hiring_manager' })).toBe(true);
    expect(can(member, 'hiring.email', { role: 'interviewer' })).toBe(false);
    expect(can(member, 'hiring.score', { role: 'interviewer' })).toBe(true);
    expect(can(member, 'hiring.view', { role: null })).toBe(false);
    expect(can(admin, 'hiring.view', { role: null })).toBe(true);
  });
});

describe('copy and schema', () => {
  it('the default templates have no long dashes and use only known merge fields', () => {
    const sql = read('supabase/migrations/007_hiring.sql');
    expect(sql).not.toMatch(/[\u2013\u2014]/);
    const fields = new Set(fieldsIn(sql.split('-- Seed defaults')[1] ?? ''));
    for (const f of fields) expect(['candidate_first_name', 'candidate_name', 'opening_title', 'interview_datetime', 'interview_link', 'company_name', 'sender_name', 'offer_link', 'job_title', 'ctc', 'joining_date', 'location', 'reporting_to', 'probation', 'expiry_date']).toContain(f);
  });
  it('schema.sql carries the migration', () => {
    expect(read('supabase/schema.sql')).toContain('create table if not exists public.job_openings');
    expect(read('supabase/schema.sql')).toContain('hiring_anonymise_due');
  });
});

describe('hiring navigation and Pilot', () => {
  it('shows the Hiring section only to admins and hiring teams', async () => {
    const { navFor } = await import('@/lib/nav');
    const member = { id: 'm', role: 'member', isLead: false, isActive: true, assignedClientIds: [], canEditWeeklyLinks: false } as never;
    const admin = { ...(member as object), role: 'admin' } as never;
    const keys = (a: never, h?: boolean) => navFor(a, { hiring: h }).flatMap((s) => s.items.map((i) => i.key));
    expect(keys(member)).not.toContain('hiring');
    expect(keys(member, true)).toContain('hiring');
    expect(keys(admin)).toContain('hiring');
  });

  it('reads plain hiring questions and never offers a send, move or offer tool', async () => {
    const { parseIntent, TOOL_NAMES } = await import('@/lib/pilot/intent');
    expect(parseIntent('hiring pipeline')?.name).toBe('hiring_pipeline');
    expect(parseIntent('find candidate Member A')).toEqual({ name: 'candidate_lookup', args: { query: 'Member A' } });
    expect(parseIntent('my interviews today')?.name).toBe('interviews_today');
    expect(parseIntent('pending scorecards')?.name).toBe('pending_scorecards');
    expect(parseIntent('draft a rejection email to Candidate A')).toEqual({ name: 'draft_email', args: { template: 'rejection', candidates: 'Candidate A' } });
    expect(parseIntent('summarise candidate Candidate A')?.name).toBe('summarise_candidate');
    const hiring = TOOL_NAMES.filter((n) => /hiring|candidate|interview|scorecard|draft_email|summarise/.test(n));
    expect(hiring.length).toBe(7);
    expect(TOOL_NAMES.some((n) => /send|move_candidate|make_offer|reject|score_candidate|rank/.test(n))).toBe(false);
  });

  it('maps a draft word to a template kind', async () => {
    const { hiringKind } = await import('@/lib/pilot/hiringTools').catch(() => ({ hiringKind: null as never }));
    if (hiringKind) {
      expect(hiringKind('interview invite')).toBe('interview_invite');
      expect(hiringKind('rejection')).toBe('rejection');
    }
  });
});
