'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { StatusChip } from '@/components/ui/StatusChip';
import { useToast } from '@/components/ui/Toast';
import { runJobNow } from '@/lib/actions/ops';

export interface JobRow {
  key: string;
  label: string;
  what: string;
  when: string;
  status: string;
  lastRun: string | null;
  nextRun: string;
  summary: string;
}

/** The 6 scheduled jobs with last run, result and next run (spec 3.8, 8). */
export function JobsCard({ jobs, editor }: { jobs: JobRow[]; editor: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function run(j: JobRow) {
    setBusy(j.key);
    const res = await runJobNow({ job: j.key });
    setBusy(null);
    if (!res.ok) toast(res.error, { tone: 'error', duration: 7000 });
    else toast(`${j.label} ran`);
    router.refresh();
  }

  return (
    <section className="card">
      <div className="card-head">
        <span>Scheduled jobs</span>
        <span className="cnt2">{jobs.length}</span>
        <span className="flex-1" />
        <span className="small muted">times in IST</span>
      </div>
      <div className="card-body">
        {jobs.map((j) => (
          <div className="jrow job-row" key={j.key} data-job={j.key}>
            <span className={j.status === 'Failed' ? 'dotx w' : 'dotx'} aria-hidden />
            <div className="flex-1">
              <div className="jt1">{j.label}</div>
              <p className="jt2">{j.what}</p>
              <p className="jt2">
                {j.when} | last run {j.lastRun ?? 'never'} | next {j.nextRun}
              </p>
              {j.summary ? <p className="jt2 job-sum">{j.summary}</p> : null}
            </div>
            <StatusChip value={j.status} />
            {editor ? (
              <Button variant="quiet" size="sm" disabled={busy !== null} onClick={() => void run(j)} aria-label={`Run ${j.label} now`}>
                {busy === j.key ? 'Running' : 'Run now'}
              </Button>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}
