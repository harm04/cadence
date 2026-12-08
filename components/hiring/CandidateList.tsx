'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { PipeApp, PipeStage } from './types';
import { Pill, daysSince, fmtDay } from './shared';

export function CandidateList({ apps, stages, selected, onToggle, onToggleAll, canMove }: { apps: PipeApp[]; stages: PipeStage[]; selected: Set<string>; onToggle: (id: string, on: boolean) => void; onToggleAll: (ids: string[], on: boolean) => void; canMove: boolean }) {
  const [q, setQ] = useState('');
  const [stage, setStage] = useState('');
  const [source, setSource] = useState('');
  const [tag, setTag] = useState('');
  const [status, setStatus] = useState('');
  const stageName = useMemo(() => new Map(stages.map((s) => [s.id, s.name])), [stages]);
  const sources = useMemo(() => [...new Set(apps.map((a) => a.source).filter(Boolean))] as string[], [apps]);
  const tags = useMemo(() => [...new Set(apps.flatMap((a) => a.tags))], [apps]);
  const rows = apps.filter(
    (a) =>
      (!q || `${a.name} ${a.email ?? ''} ${a.company ?? ''}`.toLowerCase().includes(q.toLowerCase())) &&
      (!stage || a.stageId === stage) &&
      (!source || a.source === source) &&
      (!tag || a.tags.includes(tag)) &&
      (!status || a.status === status),
  );
  const allOn = rows.length > 0 && rows.every((r) => selected.has(r.id));
  return (
    <div className="grid gap-2">
      <div className="toolbar">
        <input className="inp" aria-label="Search candidates" placeholder="Search name, email, company" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 260 }} />
        <select className="inp" aria-label="Stage" value={stage} onChange={(e) => setStage(e.target.value)} style={{ maxWidth: 160 }}>
          <option value="">All stages</option>
          {stages.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select className="inp" aria-label="Source" value={source} onChange={(e) => setSource(e.target.value)} style={{ maxWidth: 160 }}>
          <option value="">All sources</option>
          {sources.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select className="inp" aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)} style={{ maxWidth: 160 }}>
          <option value="">All tags</option>
          {tags.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select className="inp" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} style={{ maxWidth: 140 }}>
          <option value="">Any status</option>
          {['Active', 'Rejected', 'Hired', 'Withdrawn'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <span className="muted">{rows.length} shown</span>
      </div>
      <table className="tbl">
        <thead>
          <tr>
            {canMove ? (
              <th style={{ width: 28 }}>
                <input type="checkbox" aria-label="Select all shown" checked={allOn} onChange={(e) => onToggleAll(rows.map((r) => r.id), e.target.checked)} />
              </th>
            ) : null}
            <th>Name</th>
            <th>Stage</th>
            <th>Company</th>
            <th>Source</th>
            <th>Applied</th>
            <th>In stage</th>
            <th>Tags</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              {canMove ? (
                <td>
                  <input type="checkbox" aria-label={`Select ${a.name}`} checked={selected.has(a.id)} onChange={(e) => onToggle(a.id, e.target.checked)} />
                </td>
              ) : null}
              <td>
                <Link href={`/hiring/candidates/${a.candidateId}`}>{a.name}</Link>
              </td>
              <td>
                {stageName.get(a.stageId)} {a.status !== 'Active' ? <Pill tone={a.status === 'Hired' ? 'ok' : 'bad'}>{a.status}</Pill> : null}
              </td>
              <td>{a.company ?? ''}</td>
              <td>{a.source ?? ''}</td>
              <td>{fmtDay(a.appliedAt)}</td>
              <td>{daysSince(a.stageEnteredAt)} days</td>
              <td>{a.tags.join(', ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
