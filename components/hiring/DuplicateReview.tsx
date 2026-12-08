'use client';

import type { PreviewRow } from '@/lib/actions/hiring/import';

export type Decision = 'merge' | 'skip' | 'create';

const WHY: Record<string, string> = { email: 'Same email', phone: 'Same phone', possible: 'Similar name and company', in_file: 'Repeated in this file' };

export function defaultDecision(kind: string): Decision {
  return kind === 'email' || kind === 'phone' ? 'merge' : kind === 'in_file' ? 'skip' : 'create';
}

export function DuplicateReview({ rows, decisions, onChange }: { rows: PreviewRow[]; decisions: Record<string, Decision>; onChange: (d: Record<string, Decision>) => void }) {
  const dups = rows.filter((r) => r.duplicate && !r.errors.length);
  if (!dups.length) return <p className="muted m-0">No duplicates found.</p>;
  return (
    <div className="grid gap-2" data-testid="duplicate-review">
      <strong>{dups.length} possible duplicate{dups.length === 1 ? '' : 's'}</strong>
      <table className="tbl">
        <thead>
          <tr>
            <th>Row</th>
            <th>In your file</th>
            <th>Already in Cadence</th>
            <th>Why</th>
            <th>What to do</th>
          </tr>
        </thead>
        <tbody>
          {dups.map((r) => {
            const d = r.duplicate!;
            return (
              <tr key={r.index}>
                <td>{r.index + 2}</td>
                <td>
                  {r.draft.full_name}
                  <div className="muted">{r.draft.email ?? r.draft.phone}</div>
                </td>
                <td>
                  {d.name ?? ''}
                  <div className="muted">{d.email ?? ''}</div>
                </td>
                <td>{WHY[d.kind]}</td>
                <td>
                  <select className="inp" aria-label={`Decision for row ${r.index + 2}`} value={decisions[String(r.index)] ?? defaultDecision(d.kind)} onChange={(e) => onChange({ ...decisions, [String(r.index)]: e.target.value as Decision })}>
                    {d.kind === 'in_file' ? null : <option value="merge">Merge into existing</option>}
                    <option value="skip">Skip</option>
                    <option value="create">Create new</option>
                  </select>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
