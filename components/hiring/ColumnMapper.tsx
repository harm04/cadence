'use client';

import { IMPORT_FIELDS, type Mapping } from '@/lib/hiring/importMap';

export function ColumnMapper({ headers, sample, mapping, onChange }: { headers: string[]; sample: string[][]; mapping: Mapping; onChange: (m: Mapping) => void }) {
  return (
    <div className="grid gap-2">
      <p className="muted small m-0">Match each Cadence field to a column in your file. A name is required, plus an email or a phone number.</p>
      <table className="tbl">
        <thead>
          <tr>
            <th>Field</th>
            <th>Column in your file</th>
            <th>First row</th>
          </tr>
        </thead>
        <tbody>
          {IMPORT_FIELDS.map((f) => {
            const idx = mapping[f.key];
            return (
              <tr key={f.key}>
                <td>{f.label}</td>
                <td>
                  <select
                    className="inp"
                    aria-label={`Column for ${f.label}`}
                    value={idx === undefined ? '' : String(idx)}
                    onChange={(e) => {
                      const next = { ...mapping };
                      if (e.target.value === '') delete next[f.key];
                      else next[f.key] = Number(e.target.value);
                      onChange(next);
                    }}
                  >
                    <option value="">Not in my file</option>
                    {headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `Column ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="muted">{idx !== undefined ? (sample[0]?.[idx] ?? '') : ''}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
