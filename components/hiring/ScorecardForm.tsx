'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';
import { saveScorecardDraft, submitScorecard } from '@/lib/actions/hiring/scorecards';
import { SCALE, type Criterion } from '@/lib/hiring/scoring';
import { useRun } from './shared';

const RECS = ['Strong no', 'No', 'Yes', 'Strong yes'] as const;

export interface MyScorecard {
  ratings: Record<string, number>;
  recommendation: string | null;
  strengths: string | null;
  concerns: string | null;
  submitted_at: string | null;
}

/** Ratings 1 to 4, autosaved as a draft; submitting locks it. */
export function ScorecardForm({ interviewId, criteria, mine, onSubmitted }: { interviewId: string; criteria: Criterion[]; mine: MyScorecard | null; onSubmitted: () => void }) {
  const { run, busy } = useRun();
  const locked = !!mine?.submitted_at;
  const [ratings, setRatings] = useState<Record<string, number>>(mine?.ratings ?? {});
  const [rec, setRec] = useState<(typeof RECS)[number] | null>((mine?.recommendation as (typeof RECS)[number] | null) ?? null);
  const [strengths, setStrengths] = useState(mine?.strengths ?? '');
  const [concerns, setConcerns] = useState(mine?.concerns ?? '');
  const [saved, setSaved] = useState<'idle' | 'saving' | 'saved'>('idle');
  const first = useRef(true);

  const payload = () => ({ interviewId, ratings, recommendation: rec, strengths: strengths || null, concerns: concerns || null });

  useEffect(() => {
    if (locked) return;
    if (first.current) {
      first.current = false;
      return;
    }
    setSaved('saving');
    const t = window.setTimeout(async () => {
      const r = await saveScorecardDraft(payload());
      setSaved(r.ok ? 'saved' : 'idle');
    }, 800);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ratings, rec, strengths, concerns]);

  return (
    <form
      className="grid gap-3"
      noValidate
      aria-label="Scorecard"
      onSubmit={async (e) => {
        e.preventDefault();
        const r = await run(() => submitScorecard(payload()), 'Scorecard submitted');
        if (r !== null) onSubmitted();
      }}
    >
      {criteria.map((c) => (
        <fieldset key={c.key} className="fl" disabled={locked}>
          <legend>
            {c.label} {c.description ? <span className="muted small">{c.description}</span> : null}
          </legend>
          <div className="flex flex-wrap gap-2">
            {SCALE.map((s) => (
              <label key={s.value} className="flex items-center gap-1">
                <input type="radio" name={`r-${c.key}`} checked={ratings[c.key] === s.value} onChange={() => setRatings((p) => ({ ...p, [c.key]: s.value }))} /> {s.value} {s.label}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      <fieldset className="fl" disabled={locked}>
        <legend>Overall recommendation</legend>
        <div className="flex flex-wrap gap-2">
          {RECS.map((r) => (
            <label key={r} className="flex items-center gap-1">
              <input type="radio" name="rec" checked={rec === r} onChange={() => setRec(r)} /> {r}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="fl">
        Strengths
        <textarea className="ta" rows={3} disabled={locked} value={strengths} maxLength={4000} onChange={(e) => setStrengths(e.target.value)} />
      </label>
      <label className="fl">
        Concerns
        <textarea className="ta" rows={3} disabled={locked} value={concerns} maxLength={4000} onChange={(e) => setConcerns(e.target.value)} />
      </label>
      {locked ? (
        <p className="muted m-0">Submitted. This scorecard is locked.</p>
      ) : (
        <div className="flex items-center gap-3">
          <Button type="submit" variant="primary" disabled={busy}>
            Submit scorecard
          </Button>
          <span className="muted small" aria-live="polite">
            {saved === 'saving' ? 'Saving draft' : saved === 'saved' ? 'Draft saved' : ''}
          </span>
        </div>
      )}
    </form>
  );
}
