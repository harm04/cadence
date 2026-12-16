import { linkState } from '@/lib/tracker/linkState';
import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { addBusinessDays, formatDay, todayIst } from '@/lib/domain/dates';
import { checkLink, UnsafeUrlError } from '@/lib/tracker/linkCheck';
import { istParts, shouldRun, type JobKey } from '@/lib/ops/schedule';
import { hiringTick } from '@/lib/hiring/jobs';
import { postSlack, sendEmail } from './notify';

/**
 * Scheduled job bodies (spec 8). They run with the service role, because no
 * user is signed in; each writes one job_runs row with its summary.
 */

type Summary = Record<string, unknown>;
type Admin = ReturnType<typeof createAdminClient>;

export async function runJob(job: JobKey, now = new Date(), opts: { force?: boolean } = {}): Promise<{ ok: boolean; summary: Summary }> {
  const admin = createAdminClient();
  if (!opts.force && !shouldRun(job, now)) {
    return { ok: true, summary: { skipped: true, reason: 'Not a run day in IST' } };
  }
  const { data: run } = await admin.from('job_runs').insert({ job_key: job }).select('id').single();
  let ok = true;
  let summary: Summary;
  try {
    summary = await BODIES[job](admin, now);
  } catch (err) {
    ok = false;
    summary = { error: err instanceof Error ? err.message : 'Job failed' };
  }
  if (run)
    await admin
      .from('job_runs')
      .update({ finished_at: new Date().toISOString(), ok, summary: summary as never })
      .eq('id', run.id);
  return { ok, summary };
}

const BODIES: Record<JobKey, (admin: Admin, now: Date) => Promise<Summary>> = {
  async nightly_sync(admin, now) {
    const tomorrow = addBusinessDays(todayIst(now), 1);
    const { data, error } = await admin.rpc('job_due_counts', { p_day: tomorrow });
    if (error) throw new Error(error.message);
    const rows = (data as { name: string; n: number }[] | null) ?? [];
    const busy = rows.filter((r) => r.n > 0);
    const total = busy.reduce((s, r) => s + r.n, 0);
    const text = total
      ? `Cadence: ${total} weekly-table ${total === 1 ? 'task is' : 'tasks are'} due tomorrow (${formatDay(tomorrow)}). ${busy.map((r) => `${r.name} ${r.n}`).join(', ')}.`
      : `Cadence: nothing is due tomorrow (${formatDay(tomorrow)}).`;
    const slack = await postSlack('due_reminder', text);
    return { tomorrow, total, perMember: busy, slack };
  },

  async weekend_carry(admin, now) {
    const p = istParts(now);
    const today = todayIst(now);
    const last = new Date(Date.UTC(p.y, p.m + 1, 0)).getUTCDate();
    // The week that just ended starts after the previous guard day.
    const prevGuard =
      p.d === 7
        ? addBusinessDays(today, -7)
        : p.d === 14
          ? addBusinessDays(today, -7)
          : p.d === 21
            ? addBusinessDays(today, -7)
            : addBusinessDays(today, -(last - 21));
    const { data, error } = await admin.rpc('job_weekend_carry', { p_from: prevGuard, p_to: today });
    if (error) throw new Error(error.message);
    const res = data as { trackerCells: number; ownTasks: number };
    const slack = await postSlack(
      'carry_over',
      `Cadence week-end carry over: ${res.trackerCells} Tracker ${res.trackerCells === 1 ? 'task' : 'tasks'} and ${res.ownTasks} own ${res.ownTasks === 1 ? 'task' : 'tasks'} moved to next week (not yet approved).`,
    );
    return { from: prevGuard, to: today, ...res, slack };
  },

  async health_daily(admin) {
    const { data: links, error } = await admin
      .from('evidence_links')
      .select('id, url')
      .order('last_checked_at', { ascending: true, nullsFirst: true })
      .limit(600);
    if (error) throw new Error(error.message);
    const list = links ?? [];
    let okCount = 0;
    const broken: { url: string; code: number }[] = [];
    let unverified = 0;
    const queue = [...list];
    const worker = async () => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        let code: number;
        try {
          code = await checkLink(item.url);
        } catch (err) {
          code = err instanceof UnsafeUrlError ? 0 : 0;
        }
        await admin.from('evidence_links').update({ http_status: code, last_checked_at: new Date().toISOString() }).eq('id', item.id);
        const st = linkState(code);
        if (st === 'broken') broken.push({ url: item.url, code });
        else if (st === 'ok') okCount += 1;
        else unverified += 1;
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    const text = broken.length
      ? `Cadence link health: ${okCount} of ${list.length} proof links load. ${broken.length} are gone and need a look${unverified ? ` (${unverified} more could not be verified from here)` : ''}:\n${broken
          .slice(0, 15)
          .map((b) => `HTTP ${b.code || 'no answer'} · ${b.url}`)
          .join('\n')}`
      : `Cadence link health: no broken proof links${unverified ? `; ${unverified} could not be verified from here` : ''}.`;
    const { data: admins } = await admin.from('users_profile').select('work_email').eq('role', 'admin').eq('is_active', true);
    const [slack, email] = await Promise.all([
      postSlack('health', text),
      sendEmail(
        (admins ?? []).map((a) => a.work_email).filter((e): e is string => Boolean(e)),
        `Cadence link health: ${broken.length} broken`,
        text,
      ),
    ]);
    return { checked: list.length, ok: okCount, unverified, broken: broken.length, slack, email };
  },

  async weekly_backup(admin, now) {
    const stamp = todayIst(now);
    const tables = [
      'clients',
      'client_portal_users',
      'client_assignments',
      'tasks_master',
      'task_owners',
      'tracker_entries',
      'member_tasks',
      'evidence_links',
      'weekly_link_weeks',
      'weekly_links',
      'client_reports',
      'weekly_messages',
      'chat_channels',
      'chat_members',
      'chat_messages',
      'blockers',
      'playbook_entries',
      'job_runs',
    ] as const;
    const out: Record<string, number> = {};
    for (const t of tables) {
      const rows: unknown[] = [];
      for (let from = 0; ; from += 1000) {
        const { data, error } = await admin
          .from(t)
          .select('*')
          .range(from, from + 999);
        if (error) throw new Error(`${t}: ${error.message}`);
        rows.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      const { error } = await admin.storage
        .from('backups')
        .upload(`${stamp}/${t}.json`, new Blob([JSON.stringify(rows)], { type: 'application/json' }), {
          upsert: true,
          contentType: 'application/json',
        });
      if (error) throw new Error(`${t}: ${error.message}`);
      out[t] = rows.length;
    }
    // The team list without the encrypted password column.
    const { data: team } = await admin.from('team_public').select('*');
    await admin.storage
      .from('backups')
      .upload(`${stamp}/users_profile.json`, new Blob([JSON.stringify(team ?? [])], { type: 'application/json' }), {
        upsert: true,
        contentType: 'application/json',
      });
    out.users_profile = team?.length ?? 0;
    return { folder: `backups/${stamp}/`, tables: out };
  },

  async monthly_archive(admin, now) {
    const p = istParts(now);
    const start = new Date(Date.UTC(p.y, p.m - 1, 1)).toISOString().slice(0, 10);
    const end = new Date(Date.UTC(p.y, p.m, 0)).toISOString().slice(0, 10);
    const month = start.slice(0, 7);
    const [{ data: team }, { data: messages }, { data: own }] = await Promise.all([
      admin.from('team_public').select('id, short_name, weekly_tab').eq('is_active', true),
      admin.from('weekly_messages').select('*').gte('week_start', start).lte('week_start', end),
      admin.from('member_tasks').select('*').gte('due_date', start).lte('due_date', end),
    ]);
    const tables: Record<string, unknown> = {};
    for (const m of team ?? []) {
      const { data } = await admin.rpc('weekly_table', { p_member_ids: [m.id], p_month: start });
      tables[m.short_name] = data ?? null;
    }
    const snapshot = {
      month,
      archivedAt: new Date().toISOString(),
      weeklyTables: tables,
      weeklyMessages: messages ?? [],
      ownTasks: own ?? [],
    };
    const { error } = await admin.storage
      .from('backups')
      .upload(`archive/${month}/weekly.json`, new Blob([JSON.stringify(snapshot)], { type: 'application/json' }), {
        upsert: true,
        contentType: 'application/json',
      });
    if (error) throw new Error(error.message);
    return {
      month,
      members: Object.keys(tables).length,
      messages: messages?.length ?? 0,
      ownTasks: own?.length ?? 0,
      file: `backups/archive/${month}/weekly.json`,
    };
  },

  async hiring_sender_check(_admin, now) {
    return hiringTick(now);
  },

  async portal_refresh(admin, now) {
    const { data: clients } = await admin.from('clients').select('id, client_code').is('archived_at', null);
    let ok = 0;
    const failed: string[] = [];
    for (const c of clients ?? []) {
      const { error } = await admin.rpc('portal_snapshot', { p_client_id: c.id, p_today: todayIst(now) });
      if (error) failed.push(c.client_code);
      else ok += 1;
    }
    return { portals: ok, failed };
  },
};
