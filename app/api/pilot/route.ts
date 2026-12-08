import { GUIDE_RULES, guideNumbers, isHowToQuestion, isOnboardingQuestion, WALKTHROUGH } from '@/lib/pilot/guide';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { can } from '@/lib/auth/permissions';
import { getCurrentStaff } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import { todayIst } from '@/lib/domain/dates';
import { LONG_DASH } from '@/lib/domain/weeklyMessage';
import { chat, LlmUnavailableError, type LlmMessage } from '@/lib/pilot/llm';
import { inventsNumbers, parseIntent, PILOT_HELP, PILOT_COULD_NOT_REACH, PILOT_NOT_CONFIGURED, PILOT_TOOLS, TOOL_NAMES, type ToolCall, type ToolName } from '@/lib/pilot/intent';
import { runTool, type ToolOutcome } from '@/lib/pilot/tools';

export const dynamic = 'force-dynamic';

/**
 * Pilot (spec 7). The model only proposes tool calls; this server resolves
 * names, runs the same can() checks as the screens and the Server Actions,
 * and answers reads from database numbers only. 20 requests per user per
 * 10 minutes. Prompts and tool calls (no secrets) go to activity_log.
 */

const bodySchema = z.object({
  message: z.string().trim().min(1, 'Ask Pilot something first.').max(1000, 'Keep it under 1000 characters.'),
  page: z.string().max(200).default('/'),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) }))
    .max(10)
    .default([]),
});

const LIMIT = 20;
const WINDOW_MIN = 10;

const HELP = PILOT_HELP;

export async function POST(request: Request) {
  const user = await getCurrentStaff();
  if (!user) return NextResponse.json({ error: 'Sign in to use Pilot.' }, { status: 401 });
  if (!can(user, 'pilot.use')) return NextResponse.json({ error: 'Pilot is not available for this account.' }, { status: 403 });
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(request.url).host)
    return NextResponse.json({ error: 'Open Cadence and try again.' }, { status: 403 });

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Bad request.' }, { status: 400 });
  const { message, page, history } = parsed.data;

  const admin = createAdminClient();
  const since = new Date(Date.now() - WINDOW_MIN * 60_000).toISOString();
  const { count } = await admin
    .from('activity_log')
    .select('id', { count: 'exact', head: true })
    .eq('actor_id', user.id)
    .eq('entity_type', 'pilot')
    .gte('created_at', since);
  if ((count ?? 0) >= LIMIT) {
    return NextResponse.json(
      { error: `Pilot takes ${LIMIT} requests per ${WINDOW_MIN} minutes. Try again in a few minutes.` },
      { status: 429 },
    );
  }

  let calls: ToolCall[] = [];
  let freeText: string | null = null;
  let model = 'rules';
  if (isOnboardingQuestion(message)) {
    freeText = WALKTHROUGH;
    model = 'guide';
  } else try {
    const system: LlmMessage = {
      role: 'system',
      content: [
        'You are Pilot, the assistant inside Cadence, the Pixelizt agency work tracker.',
        `Signed-in user: ${user.name} (${user.role === 'admin' ? 'Admin, can change anything' : 'Team Member, own table only'}). Today in IST: ${todayIst()}. Current page: ${page}.`,
        'For any question about tasks, links, clients or reports, call a tool. For today tasks or the tasks of a named person call get_todays_tasks. For any change, call the matching tool with the names exactly as the user wrote them; the server checks permission and matches names.',
        'Never state a number, count or metric yourself. Only tools return numbers. If no tool fits, answer in one or two short sentences without numbers.',
        'Write plain sentences. No emoji. Use hyphens, never long dashes.',
        GUIDE_RULES,
      ].join('\n'),
    };
    const res = await chat(
      [system, ...history.map((h) => ({ role: h.role, content: h.content }) as LlmMessage), { role: 'user', content: message }],
      {
        tools: PILOT_TOOLS,
        temperature: 0.1,
        maxTokens: 500,
      },
    );
    model = res.model;
    for (const tc of res.message.tool_calls ?? []) {
      if (!(TOOL_NAMES as readonly string[]).includes(tc.function.name)) continue;
      let args: Record<string, unknown> = {};
      try {
        args = JSON.parse(tc.function.arguments || '{}') as Record<string, unknown>;
      } catch {
        args = {};
      }
      calls.push({
        name: tc.function.name as ToolName,
        args: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, v == null ? undefined : String(v)])),
      });
    }
    calls = calls.slice(0, 3);
    if (!calls.length) {
      // A model that skipped the tool for a today's-tasks question is overruled by the rule reader.
      const rule = parseIntent(message);
      if (rule?.name === 'get_todays_tasks') calls = [rule];
      else freeText = res.message.content?.trim() || null;
    }
  } catch (err) {
    if (!(err instanceof LlmUnavailableError)) console.error('Pilot model call failed', err instanceof Error ? err.name : 'unknown');
    const intent = parseIntent(message);
    if (intent) calls = [intent];
    else
      freeText =
        err instanceof LlmUnavailableError && !err.configured
          ? `${PILOT_NOT_CONFIGURED} ${HELP}`
          : `${PILOT_COULD_NOT_REACH} ${HELP}`;
  }

  // A model that answers in words is checked for invented numbers; a rule match can still run.
  // A how-to or where answer may repeat the numbers in the help guide (Day 5, Days 31-40, PXL-030); any other number is still refused.
  const allowedFromGuide = isHowToQuestion(message) ? guideNumbers() : undefined;
  if (!calls.length && freeText && model !== 'guide' && inventsNumbers(freeText, message, allowedFromGuide)) {
    const intent = parseIntent(message);
    if (intent) calls = [intent];
    else freeText = `I only give numbers that come from Cadence data. ${HELP}`;
  }

  const outcomes: (ToolOutcome & { tool: string })[] = [];
  for (const c of calls) {
    try {
      outcomes.push({ ...(await runTool(user, c, message)), tool: c.name });
    } catch (err) {
      console.error('Pilot tool failed', c.name, err);
      outcomes.push({ tool: c.name, ok: false, changed: false, text: 'That did not work. Nothing was changed. Try again.' });
    }
  }

  const reply = outcomes.length
    ? outcomes.map((o) => o.text).join('\n\n')
    : (freeText ?? HELP).replace(new RegExp(LONG_DASH.source, 'g'), '-');
  await admin.from('activity_log').insert({
    actor_id: user.id,
    entity_type: 'pilot',
    entity_id: 'request',
    action: outcomes.some((o) => o.changed) ? 'change' : 'ask',
    message: message.slice(0, 500),
    after: {
      page,
      model,
      tools: calls.map((c, i) => ({ name: c.name, args: c.args, ok: outcomes[i]?.ok ?? false, changed: outcomes[i]?.changed ?? false })),
    },
  });

  return NextResponse.json({
    reply,
    changed: outcomes.some((o) => o.changed),
    links: outcomes.flatMap((o) => o.links ?? []).slice(0, 4),
    model,
  });
}
