'use client';

import { useEffect, useState } from 'react';
import { fromZonedTime } from 'date-fns-tz';
import { Button, Modal } from '@/components/ui';
import { getEmailBrand } from '@/lib/actions/hiring/email';
import { rescheduleInterview, scheduleInterview } from '@/lib/actions/hiring/interviews';
import type { ComposeTemplate } from '@/lib/hiring/compose';
import { composeEmail } from '@/lib/hiring/compose';
import type { EmailBrand } from '@/lib/hiring/emailHtml';
import { EmailPreview } from './EmailPreview';
import { SenderBanner, useRun } from './shared';

const ZONES = ['Asia/Kolkata', 'Asia/Dubai', 'Europe/London', 'America/New_York', 'UTC'];

export interface ExistingInterview {
  id: string;
  stageId: string | null;
  startsAt: string;
  durationMin: number;
  timezone: string;
  mode: 'Video' | 'Phone' | 'In person' | null;
  locationOrLink: string | null;
  panel: string[];
}

export function ScheduleInterviewModal({
  open,
  onClose,
  applicationId,
  currentStageId,
  rounds,
  takenRoundIds,
  candidateName,
  openingTitle,
  companyName,
  people,
  inviteTemplate,
  senderOk,
  admin,
  existing,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  applicationId: string;
  currentStageId: string;
  rounds: { id: string; name: string }[];
  takenRoundIds: string[];
  candidateName: string;
  openingTitle: string;
  companyName: string;
  people: { id: string; name: string }[];
  inviteTemplate: ComposeTemplate | null;
  senderOk: boolean;
  admin: boolean;
  existing?: ExistingInterview | null;
  onDone: () => void;
}) {
  const { run, busy } = useRun();
  const [tz, setTz] = useState(existing?.timezone ?? 'Asia/Kolkata');
  const [local, setLocal] = useState(existing ? new Date(existing.startsAt).toLocaleString('sv-SE', { timeZone: existing.timezone }).replace(' ', 'T').slice(0, 16) : '');
  const [duration, setDuration] = useState(existing?.durationMin ?? 45);
  const [mode, setMode] = useState<'Video' | 'Phone' | 'In person'>(existing?.mode ?? 'Video');
  const [where, setWhere] = useState(existing?.locationOrLink ?? '');
  const [panel, setPanel] = useState<string[]>(existing?.panel ?? []);
  const [send, setSend] = useState(senderOk);
  const [conflicts, setConflicts] = useState<string[]>([]);
  // default round: the stage the candidate is in if it is a round, else the first round with no interview yet
  const defaultRound = existing?.stageId ?? (rounds.find((r) => r.id === currentStageId)?.id ?? rounds.find((r) => !takenRoundIds.includes(r.id))?.id ?? rounds[0]?.id ?? '');
  const [round, setRound] = useState(defaultRound);
  const roundName = rounds.find((r) => r.id === round)?.name ?? '';
  const [brand, setBrand] = useState<EmailBrand | null>(null);
  useEffect(() => {
    void getEmailBrand().then((r) => r.ok && setBrand(r.data));
  }, []);

  const startsAt = local ? fromZonedTime(local, tz).toISOString() : '';
  const whenText = local ? new Intl.DateTimeFormat('en-IN', { dateStyle: 'full', timeStyle: 'short', timeZone: tz }).format(new Date(startsAt)) + ` (${tz})` : '';
  const previewMail =
    inviteTemplate && brand && local && where && roundName
      ? composeEmail(inviteTemplate, { candidate_first_name: candidateName.split(/\s+/)[0], candidate_name: candidateName, opening_title: openingTitle, interview_round: roundName, interview_datetime: whenText, interview_link: where, company_name: companyName, sender_name: companyName }, brand)
      : null;
  const preview = previewMail && previewMail.ok ? previewMail : null;

  async function save(force: boolean) {
    const base = { startsAt, durationMin: duration, timezone: tz, mode, locationOrLink: where, panelUserIds: panel, sendInvites: send && senderOk, force };
    const r = await run(() => (existing ? rescheduleInterview({ ...base, interviewId: existing.id }) : scheduleInterview({ ...base, applicationId, stageId: round })), undefined);
    if (!r) return;
    if (r.conflicts.length && !force) return setConflicts(r.conflicts);
    setConflicts([]);
    onDone();
    onClose();
  }

  return (
    <Modal open={open} onClose={onClose} title={existing ? 'Reschedule interview' : 'Schedule interview'} width={640}>
      <div className="grid gap-3">
        <SenderBanner ready={senderOk} admin={admin} />
        <label className="fl">
          Round
          <select className="inp" aria-label="Round" data-testid="round-select" value={round} disabled={!!existing} onChange={(e) => setRound(e.target.value)}>
            {rounds.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          {!rounds.length ? <span className="err small">This opening has no interview rounds. Add one in the opening&apos;s stages.</span> : null}
        </label>
        <div className="hb-grid2">
          <label className="fl">
            Date and time
            <input className="inp" type="datetime-local" value={local} onChange={(e) => { setLocal(e.target.value); setConflicts([]); }} />
          </label>
          <label className="fl">
            Time zone
            <select className="inp" value={tz} onChange={(e) => setTz(e.target.value)}>
              {ZONES.map((z) => (
                <option key={z}>{z}</option>
              ))}
            </select>
          </label>
          <label className="fl">
            Length (minutes)
            <input className="inp" type="number" min={10} max={480} value={duration} onChange={(e) => setDuration(Number(e.target.value) || 45)} />
          </label>
          <label className="fl">
            Mode
            <select className="inp" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
              {['Video', 'Phone', 'In person'].map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
        </div>
        <label className="fl">
          Meeting link, phone number or place
          <input className="inp" value={where} maxLength={400} onChange={(e) => setWhere(e.target.value)} />
        </label>
        <fieldset className="fl">
          <legend>Panel</legend>
          <div className="grid gap-1" style={{ maxHeight: 140, overflow: 'auto' }}>
            {people.map((p) => (
              <label key={p.id} className="flex items-center gap-2">
                <input type="checkbox" checked={panel.includes(p.id)} onChange={() => setPanel((x) => (x.includes(p.id) ? x.filter((i) => i !== p.id) : [...x, p.id]))} /> {p.name}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={send && senderOk} disabled={!senderOk} onChange={(e) => setSend(e.target.checked)} /> Email the invite with a calendar file to the candidate and the panel
        </label>
        {preview && send && senderOk ? (
          <div data-testid="invite-preview">
            <div className="small muted">Invite preview</div>
            <EmailPreview html={preview.html} text={preview.text} subject={preview.subject} />
          </div>
        ) : null}
        {conflicts.length ? (
          <div className="hb-banner" role="alert" data-testid="conflicts">
            {conflicts.map((c) => (
              <div key={c}>{c}</div>
            ))}
          </div>
        ) : null}
        <div className="flex gap-2">
          {conflicts.length ? (
            <Button variant="primary" disabled={busy} onClick={() => void save(true)}>
              {existing ? 'Reschedule anyway' : 'Schedule anyway'}
            </Button>
          ) : (
            <Button variant="primary" disabled={busy || !local || !where.trim() || !panel.length || !round} onClick={() => void save(false)}>
              {existing ? 'Reschedule' : 'Schedule'}
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
        </div>
      </div>
    </Modal>
  );
}
