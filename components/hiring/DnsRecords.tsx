'use client';

import { Button, useToast } from '@/components/ui';
import type { DnsRecord } from '@/lib/hiring/sender';
import { Pill } from './shared';

export function DnsRecords({ records }: { records: DnsRecord[] }) {
  const { toast } = useToast();
  async function copy(v: string) {
    try {
      await navigator.clipboard.writeText(v);
      toast('Copied');
    } catch {
      toast('Could not copy. Select the text and copy it.', { tone: 'error' });
    }
  }
  if (!records.length) return <p className="muted m-0">No DNS records yet. Save the sender address to get them.</p>;
  return (
    <table className="tbl" data-testid="dns-records">
      <thead>
        <tr>
          <th>Type</th>
          <th>Name</th>
          <th>Value</th>
          <th>Status</th>
        </tr>
      </thead>
      <tbody>
        {records.map((r, i) => (
          <tr key={`${r.type}-${r.name}-${i}`}>
            <td>
              {r.type}
              {r.priority != null ? ` (${r.priority})` : ''}
            </td>
            <td>
              <span className="hb-mono">{r.name}</span> <Button size="sm" onClick={() => void copy(r.name)} aria-label={`Copy name of ${r.type} record`}>Copy</Button>
            </td>
            <td>
              <span className="hb-mono">{r.value}</span> <Button size="sm" onClick={() => void copy(r.value)} aria-label={`Copy value of ${r.type} record`}>Copy</Button>
            </td>
            <td>
              <Pill tone={r.status === 'verified' ? 'ok' : 'warn'}>{r.status ?? 'pending'}</Pill>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
