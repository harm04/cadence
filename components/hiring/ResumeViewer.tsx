'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui';
import { getResumeUrl, uploadResume } from '@/lib/actions/hiring/candidates';
import { useRun } from './shared';

export function ResumeViewer({ candidateId, hasResume, canEdit }: { candidateId: string; hasResume: boolean; canEdit: boolean }) {
  const router = useRouter();
  const { run, busy } = useRun();
  const [url, setUrl] = useState<{ url: string; ext: string } | null>(null);
  return (
    <div className="grid gap-3">
      {hasResume ? (
        <div className="flex gap-2">
          <Button
            disabled={busy}
            onClick={async () => {
              const r = await run(() => getResumeUrl(candidateId));
              if (r) setUrl(r);
            }}
          >
            {url ? 'Reload resume' : 'Open resume'}
          </Button>
          {url ? (
            <a className="btn" href={url.url} target="_blank" rel="noreferrer noopener">
              Open in a new tab
            </a>
          ) : null}
        </div>
      ) : (
        <p className="muted m-0">No resume on file.</p>
      )}
      {url?.ext === 'pdf' ? <iframe title="Resume" src={url.url} className="w-full" style={{ height: 560, border: '1px solid var(--line, #e2e5ec)', borderRadius: 6 }} /> : url ? <p className="muted">Word files open in a new tab.</p> : null}
      {canEdit ? (
        <label className="fl">
          {hasResume ? 'Replace resume' : 'Upload resume'} (PDF or Word, up to 5 MB)
          <input
            className="inp"
            type="file"
            accept=".pdf,.doc,.docx"
            data-testid="resume-file"
            disabled={busy}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const fd = new FormData();
              fd.set('candidateId', candidateId);
              fd.set('file', f);
              const r = await run(() => uploadResume(fd), 'Resume saved');
              if (r !== null) {
                setUrl(null);
                router.refresh();
              }
              e.target.value = '';
            }}
          />
        </label>
      ) : null}
    </div>
  );
}
