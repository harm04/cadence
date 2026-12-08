import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { autoAssignees } from '@/lib/clients/autoAssign';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('round 9: who is assigned automatically', () => {
  it('nobody, for a new client or a promoted Admin', () => {
    expect(autoAssignees('new-client', ['admin-1', 'admin-2'])).toEqual([]);
    expect(autoAssignees('promoted-admin', ['admin-1'])).toEqual([]);
  });
  it('the actions use the decision and no longer select Admins to assign', () => {
    const src = read('lib/actions/manage.ts');
    expect(src).toContain("autoAssignees('new-client'");
    expect(src).toContain("autoAssignees('promoted-admin'");
    expect(src).not.toMatch(/team_public'\)\.select\('id'\)\.eq\('role', 'admin'\)/);
  });
});

describe('round 9: migration 006 and schema agree', () => {
  it('both define the new functions and the shared link state', () => {
    for (const f of ['supabase/migrations/006_round9_fixes.sql', 'supabase/schema.sql']) {
      const sql = read(f);
      for (const fn of ['link_is_broken', 'set_task_client_visible', 'reassign_client', 'tasks_on_day', 'portal_snapshot']) {
        expect(sql, `${f} has ${fn}`).toContain(`function public.${fn}(`);
      }
      expect(sql).toContain('in (404, 410)');
    }
  });
  it('no place tests links by "not 2xx" any more', () => {
    for (const f of ['supabase/schema.sql', 'lib/pilot/tools.ts', 'app/(app)/ops/page.tsx', 'lib/jobs/run.ts']) {
      expect(read(f), f).not.toMatch(/http_status\.lt\.200|http_status < 200|code >= 200 && code < 300/);
    }
  });
});
