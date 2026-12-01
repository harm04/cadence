import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CLIENT_SERVICES, findService, isClientService, normalizeServices } from '@/lib/clients/services';
import { parseIntent, TOOL_NAMES } from '@/lib/pilot/intent';
import { HELP_GUIDE } from '@/lib/pilot/guide';

const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

describe('round 8b: client services', () => {
  it('has the eight allowed values in order', () => {
    expect([...CLIENT_SERVICES]).toEqual([
      'Website',
      'Website SEO',
      'Google SEO',
      'Meta Ads',
      'Google Ads',
      'Review Consultation',
      'Walk-in consultation',
      'Influencer guidance consultation',
    ]);
  });
  it('validates and normalizes', () => {
    expect(isClientService('Meta Ads')).toBe(true);
    expect(isClientService('meta ads')).toBe(false);
    expect(normalizeServices(['Google Ads', 'Website', 'Website', 'Nope'])).toEqual(['Website', 'Google Ads']);
    expect(normalizeServices(null)).toEqual([]);
  });
  it('finds a service from loose text', () => {
    expect(findService('meta ads')).toBe('Meta Ads');
    expect(findService('  Google-SEO ')).toBe('Google SEO');
    expect(findService('billboards')).toBeNull();
  });
  it('the migration, schema and constant list the same values', () => {
    for (const f of ['supabase/migrations/005_client_services.sql', 'supabase/schema.sql']) {
      const sql = read(f);
      for (const s of CLIENT_SERVICES) expect(sql).toContain(`'${s}'`);
    }
  });
  it('Pilot answers which clients have a service', () => {
    expect(TOOL_NAMES).toContain('list_clients_by_service');
    expect(parseIntent('which clients have Meta Ads?')).toEqual({ name: 'list_clients_by_service', args: { service: 'Meta Ads' } });
    expect(parseIntent('clients with google seo')?.name).toBe('list_clients_by_service');
  });
  it('the help guide says where Services is edited', () => {
    expect(HELP_GUIDE).toMatch(/Services column/);
    expect(HELP_GUIDE).toMatch(/Details and links shows the client's Services/);
  });
});
