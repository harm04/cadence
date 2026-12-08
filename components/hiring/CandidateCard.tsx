'use client';

import Link from 'next/link';
import type { PipeApp, PipeStage } from './types';
import { Pill, daysSince } from './shared';

export function CandidateCard({ app, stage, selected, onSelect, canMove }: { app: PipeApp; stage: PipeStage; selected: boolean; onSelect: (on: boolean) => void; canMove: boolean }) {
  const days = daysSince(app.stageEnteredAt);
  const over = stage.sla_days != null && days > stage.sla_days;
  return (
    <div
      className="hb-card"
      data-sel={selected}
      data-testid="candidate-card"
      draggable={canMove}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/plain', app.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
    >
      <div className="flex items-start gap-2">
        {canMove ? <input type="checkbox" aria-label={`Select ${app.name}`} checked={selected} onChange={(e) => onSelect(e.target.checked)} /> : null}
        <div className="min-w-0">
          <Link href={`/hiring/candidates/${app.candidateId}`}>{app.name}</Link>
          <div className="muted">{[app.title, app.company].filter(Boolean).join(' at ')}</div>
        </div>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {app.source ? <Pill>{app.source}</Pill> : null}
        {app.tags.slice(0, 2).map((t) => (
          <Pill key={t} tone={t === 'email-bounced' ? 'bad' : 'neutral'}>
            {t}
          </Pill>
        ))}
        <span className={over ? 'hb-sla' : 'muted small'}>{over ? `${days} days, limit ${stage.sla_days}` : `${days} days here`}</span>
      </div>
    </div>
  );
}
