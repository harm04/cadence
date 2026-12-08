import 'server-only';
import type { StaffUser } from '@/lib/auth/session';
import { hdb } from '@/lib/hiring/db';
import { funnel, type AppRow, type EventRow, type StageRow } from '@/lib/hiring/analytics';
import { createClient } from '@/lib/supabase/server';
import type { ToolCall } from './intent';
import type { ToolOutcome } from './tools';

/**
 * Hiring tools for Pilot. Reads run on the user's session, so RLS decides what they can see. Pilot drafts and summarises only:
 * it never sends email, moves a candidate, makes an offer, or scores or ranks anyone.
 */
const no = (text: string): ToolOutcome => ({ ok: false, changed: false, text });
const SAFE = (s: string) => s.replace(/[%,()]/g, ' ').trim().slice(0, 80);

export function hiringKind(word: string): 'interview_invite' | 'reschedule' | 'rejection' | 'offer' | 'assignment' | 'custom' | null {
  const w = word.toLowerCase();
  if (/interview|invite/.test(w)) return 'interview_invite';
  if (/resched/.test(w)) return 'reschedule';
  if (/reject|regret/.test(w)) return 'rejection';
  if (/offer/.test(w)) return 'offer';
  if (/assign/.test(w)) return 'assignment';
  return w ? 'custom' : null;
}

export async function runHiringTool(user: StaffUser, call: ToolCall): Promise<ToolOutcome> {
  const sb = await createClient();
  const db = hdb(sb);
  if (user.role !== 'admin') {
    const { data } = await sb.rpc('has_hiring_access');
    if (data !== true) return no('You do not have access to Hiring.');
  }
  const a = call.args;

  const findOpening = async (name: string | undefined) => {
    const q = SAFE(name ?? '');
    if (!q) return null;
    const { data } = await db.from('job_openings').select('id, title').ilike('title', `%${q}%`).limit(5);
    return (data ?? []) as { id: string; title: string }[];
  };

  switch (call.name) {
    case 'hiring_pipeline': {
      let openings: { id: string; title: string }[];
      if (a.opening) {
        openings = (await findOpening(a.opening)) ?? [];
        if (!openings.length) return no(`I could not find an opening called "${a.opening}".`);
        if (openings.length > 1) return no(`More than one opening matches: ${openings.map((o) => o.title).join(', ')}. Say which one.`);
      } else {
        const { data } = await db.from('job_openings').select('id, title').eq('status', 'Open').order('created_at', { ascending: false }).limit(10);
        openings = (data ?? []) as { id: string; title: string }[];
      }
      if (!openings.length) return { ok: true, changed: false, text: 'There are no open openings you can see.', links: [{ label: 'Open Hiring', href: '/hiring' }] };
      const lines: string[] = [];
      for (const o of openings) {
        const [{ data: st }, { data: ap }] = await Promise.all([db.from('opening_stages').select('id, name, sort_order').eq('opening_id', o.id).order('sort_order'), db.from('applications').select('stage_id').eq('opening_id', o.id).eq('status', 'Active')]);
        const counts = new Map<string, number>();
        for (const r of (ap ?? []) as { stage_id: string }[]) counts.set(r.stage_id, (counts.get(r.stage_id) ?? 0) + 1);
        const parts = ((st ?? []) as { id: string; name: string }[]).filter((s) => counts.get(s.id)).map((s) => `${s.name} ${counts.get(s.id)}`);
        lines.push(`${o.title}: ${parts.length ? parts.join(', ') : 'no active candidates'}`);
      }
      return { ok: true, changed: false, text: lines.join('\n'), links: openings.map((o) => ({ label: `Open ${o.title}`, href: `/hiring/openings/${o.id}` })) };
    }

    case 'candidate_lookup': {
      const q = SAFE(a.query ?? a.candidate ?? '');
      if (!q) return no('Give a name or an email.');
      const { data } = await db.from('candidates').select('id, full_name, email, current_title, current_company, applications(status, job_openings(title), opening_stages(name))').is('anonymised_at', null).or(`full_name.ilike.%${q}%,email.ilike.%${q}%`).limit(6);
      const rows = (data ?? []) as unknown as { id: string; full_name: string; email: string | null; current_title: string | null; current_company: string | null; applications: { status: string; job_openings: { title: string }; opening_stages: { name: string } }[] }[];
      if (!rows.length) return no(`I found no candidate matching "${a.query ?? a.candidate}" that you can see.`);
      return {
        ok: true,
        changed: false,
        text: rows.map((r) => `${r.full_name}${r.current_title ? `, ${r.current_title}` : ''}${r.current_company ? ` at ${r.current_company}` : ''}: ${r.applications.map((p) => `${p.job_openings.title} (${p.opening_stages.name}${p.status !== 'Active' ? `, ${p.status}` : ''})`).join('; ') || 'no openings'}`).join('\n'),
        links: rows.slice(0, 3).map((r) => ({ label: `Open ${r.full_name}`, href: `/hiring/candidates/${r.id}` })),
      };
    }

    case 'interviews_today': {
      const start = new Date();
      start.setUTCHours(0, 0, 0, 0);
      const { data } = await db
        .from('interviews')
        .select('starts_at, timezone, mode, applications(candidates(full_name), job_openings(title))')
        .in('status', ['Scheduled', 'Rescheduled'])
        .gte('starts_at', new Date(start.getTime() - 5.5 * 3_600_000).toISOString())
        .lt('starts_at', new Date(start.getTime() + 18.5 * 3_600_000).toISOString())
        .order('starts_at');
      const rows = (data ?? []) as unknown as { starts_at: string; timezone: string; mode: string | null; applications: { candidates: { full_name: string }; job_openings: { title: string } } }[];
      const fmt = (r: { starts_at: string; timezone: string }) => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: r.timezone }).format(new Date(r.starts_at));
      return { ok: true, changed: false, text: rows.length ? `Interviews today:\n${rows.map((r) => `${fmt(r)} ${r.applications.candidates.full_name} for ${r.applications.job_openings.title}${r.mode ? ` (${r.mode})` : ''}`).join('\n')}` : 'No interviews today.', links: [{ label: 'Open Interviews', href: '/hiring/interviews' }] };
    }

    case 'pending_scorecards': {
      const [{ data: panel }, { data: mine }] = await Promise.all([
        db.from('interview_panel').select('interview_id, interviews(starts_at, status, applications(candidate_id, candidates(full_name)))').eq('user_id', user.id),
        db.from('scorecards').select('interview_id, submitted_at').eq('interviewer_id', user.id),
      ]);
      const done = new Set(((mine ?? []) as { interview_id: string; submitted_at: string | null }[]).filter((s) => s.submitted_at).map((s) => s.interview_id));
      const rows = ((panel ?? []) as unknown as { interview_id: string; interviews: { starts_at: string; status: string; applications: { candidate_id: string; candidates: { full_name: string } } } }[]).filter((p) => p.interviews && new Date(p.interviews.starts_at) < new Date() && p.interviews.status !== 'Cancelled' && !done.has(p.interview_id));
      return { ok: true, changed: false, text: rows.length ? `You owe ${rows.length} scorecard${rows.length === 1 ? '' : 's'}: ${rows.map((r) => r.interviews.applications.candidates.full_name).join(', ')}.` : 'You have no scorecards waiting.', links: rows.slice(0, 3).map((r) => ({ label: `Fill in ${r.interviews.applications.candidates.full_name}`, href: `/hiring/candidates/${r.interviews.applications.candidate_id}?tab=scorecards` })) };
    }

    case 'hiring_funnel': {
      const ops = await findOpening(a.opening);
      if (!ops?.length) return no(a.opening ? `I could not find an opening called "${a.opening}".` : 'Which opening?');
      if (ops.length > 1) return no(`More than one opening matches: ${ops.map((o) => o.title).join(', ')}. Say which one.`);
      const range = Math.min(365, Math.max(7, Number(a.range) || 90));
      const since = new Date(Date.now() - range * 86_400_000).toISOString();
      const o = ops[0]!;
      const [{ data: ap }, { data: st }] = await Promise.all([db.from('applications').select('id, opening_id, stage_id, status, applied_at, hired_at, reject_reason').eq('opening_id', o.id).gte('applied_at', since).limit(3000), db.from('opening_stages').select('id, opening_id, name, kind, sort_order').eq('opening_id', o.id)]);
      const apps = ((ap ?? []) as Omit<AppRow, 'source'>[]).map((x) => ({ ...x, source: null }));
      const ids = apps.map((x) => x.id);
      const { data: ev } = ids.length ? await db.from('application_events').select('application_id, kind, from_stage, to_stage, created_at').in('application_id', ids.slice(0, 1000)).limit(10000) : { data: [] };
      const f = funnel(apps, (st ?? []) as StageRow[], (ev ?? []) as EventRow[]);
      return { ok: true, changed: false, text: `${o.title}, last ${range} days, ${apps.length} applications:\n${f.map((r) => `${r.stage} ${r.count}${r.conversion != null ? ` (${r.conversion}% of the stage before)` : ''}`).join('\n')}`, links: [{ label: 'Open analytics', href: `/hiring/analytics?opening=${o.id}&range=${range}` }] };
    }

    case 'draft_email': {
      const kind = hiringKind(a.template ?? '');
      if (!kind) return no('Which email? For example an interview invite, a rejection or an assignment.');
      const names = (a.candidates ?? '').split(/,| and /i).map((s) => SAFE(s)).filter(Boolean);
      if (!names.length) return no('Which candidates?');
      const ids: string[] = [];
      let openingId: string | null = null;
      for (const n of names) {
        const { data } = await db.from('applications').select('id, opening_id, status, candidates!inner(full_name, email)').or(`full_name.ilike.%${n}%,email.ilike.%${n}%`, { referencedTable: 'candidates' }).eq('status', 'Active').limit(3);
        const rows = (data ?? []) as unknown as { id: string; opening_id: string }[];
        if (!rows.length) return no(`I found no active candidate matching "${n}".`);
        if (rows.length > 1) return no(`More than one match for "${n}". Use the full name or email. Nothing was drafted.`);
        if (openingId && openingId !== rows[0]!.opening_id) return no('Those candidates are on different openings. Draft one opening at a time.');
        openingId = rows[0]!.opening_id;
        ids.push(rows[0]!.id);
      }
      return { ok: true, changed: false, text: `I opened a ${kind.replace('_', ' ')} draft for ${ids.length} candidate${ids.length === 1 ? '' : 's'}. Review the recipients and press send yourself. I never send hiring email.`, links: [{ label: 'Open the draft', href: `/hiring/openings/${openingId}?compose=${kind}&to=${ids.join(',')}` }] };
    }

    case 'summarise_candidate': {
      const q = SAFE(a.candidate ?? '');
      if (!q) return no('Which candidate?');
      const { data } = await db.from('candidates').select('id, full_name, current_title, current_company, experience_years, notice_period_days, location, source, applications(id, status, job_openings(title), opening_stages(name))').is('anonymised_at', null).or(`full_name.ilike.%${q}%,email.ilike.%${q}%`).limit(3);
      const rows = (data ?? []) as unknown as { id: string; full_name: string; current_title: string | null; current_company: string | null; experience_years: number | null; notice_period_days: number | null; location: string | null; source: string | null; applications: { id: string; status: string; job_openings: { title: string }; opening_stages: { name: string } }[] }[];
      if (!rows.length) return no(`I found no candidate matching "${a.candidate}" that you can see.`);
      if (rows.length > 1) return no(`More than one match: ${rows.map((r) => r.full_name).join(', ')}. Use the full name or email.`);
      const c = rows[0]!;
      const appIds = c.applications.map((x) => x.id);
      const { data: ivs } = appIds.length ? await db.from('interviews').select('id, status').in('application_id', appIds) : { data: [] };
      const ivRows = (ivs ?? []) as { id: string; status: string }[];
      const { data: cards } = ivRows.length ? await db.from('scorecards').select('recommendation, submitted_at').in('interview_id', ivRows.map((i) => i.id)) : { data: [] };
      const sub = ((cards ?? []) as { recommendation: string | null; submitted_at: string | null }[]).filter((s) => s.submitted_at);
      const recs = sub.reduce<Record<string, number>>((m, s) => ({ ...m, [s.recommendation ?? 'None']: (m[s.recommendation ?? 'None'] ?? 0) + 1 }), {});
      const lines = [
        `${c.full_name}${c.current_title ? `, ${c.current_title}` : ''}${c.current_company ? ` at ${c.current_company}` : ''}.`,
        [c.experience_years != null ? `${c.experience_years} years of experience` : null, c.notice_period_days != null ? `notice ${c.notice_period_days} days` : null, c.location, c.source ? `from ${c.source}` : null].filter(Boolean).join(', '),
        `Applications: ${c.applications.map((x) => `${x.job_openings.title} (${x.opening_stages.name}${x.status !== 'Active' ? `, ${x.status}` : ''})`).join('; ') || 'none'}.`,
        `Interviews: ${ivRows.filter((i) => i.status === 'Completed').length} completed, ${ivRows.filter((i) => ['Scheduled', 'Rescheduled'].includes(i.status)).length} upcoming.`,
        sub.length ? `Scorecards you can see: ${Object.entries(recs).map(([k, v]) => `${v} ${k}`).join(', ')}.` : 'No scorecards visible to you yet.',
        'This is a plain summary of the record. I do not score or rank candidates.',
      ].filter(Boolean);
      return { ok: true, changed: false, text: lines.join('\n'), links: [{ label: `Open ${c.full_name}`, href: `/hiring/candidates/${c.id}` }] };
    }

    default:
      return no('That hiring tool is not available.');
  }
}
