'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, ConfirmDialog, Tabs } from '@/components/ui';
import { addNote, addTags, deleteCandidateData, updateCandidate } from '@/lib/actions/hiring/candidates';
import { cancelInterview, markInterview } from '@/lib/actions/hiring/interviews';
import { prepareOnboarding, type OnboardingPrefill } from '@/lib/actions/hiring/handoff';
import { getScorecardForm } from '@/lib/actions/hiring/scorecards';
import type { Criterion } from '@/lib/hiring/scoring';
import { OfferBuilder, type OfferForm, type OfferVersion } from './OfferBuilder';
import { ResumeViewer } from './ResumeViewer';
import { ScheduleInterviewModal, type ExistingInterview } from './ScheduleInterviewModal';
import { ScorecardForm, type MyScorecard } from './ScorecardForm';
import { Pill, fmtDay, fmtWhen, useRun } from './shared';

type Role = 'hiring_manager' | 'coordinator' | 'interviewer' | null;
export interface ProfileData {
  candidate: {
    id: string;
    full_name: string;
    email: string | null;
    phone: string | null;
    location: string | null;
    current_company: string | null;
    current_title: string | null;
    experience_years: number | null;
    notice_period_days: number | null;
    linkedin_url: string | null;
    portfolio_url: string | null;
    source: string | null;
    tags: string[];
    consent_at: string | null;
    consent_source: string | null;
    retain_until: string | null;
    anonymised_at: string | null;
    expected_ctc: number | null;
    current_ctc: number | null;
    hasResume: boolean;
  };
  applications: { id: string; openingId: string; openingTitle: string; openingLocation: string | null; stageId: string; stageName: string; status: string; role: Role; appliedAt: string; rejectReason: string | null }[];
  interviews: { id: string; applicationId: string; stageId: string | null; roundName: string | null; startsAt: string; durationMin: number; timezone: string; mode: 'Video' | 'Phone' | 'In person' | null; locationOrLink: string | null; status: string; panel: { id: string; name: string }[]; onPanel: boolean; mineSubmitted: boolean }[];
  rounds: { id: string; name: string; openingId: string }[];
  scorecards: { id: string; interviewId: string; interviewer: string; ratings: Record<string, number>; recommendation: string | null; strengths: string | null; concerns: string | null; submittedAt: string | null; score: number | null }[];
  emails: { id: string; subject: string; to: string; status: string; at: string; sendAfter: string | null }[];
  notes: { id: string; body: string; author: string; at: string; visibility: string }[];
  offers: Record<string, OfferVersion[]>;
  events: { id: number; kind: string; at: string; actor: string; detail: string }[];
  people: { id: string; name: string }[];
  inviteTemplate: { subject: string; body: string; heading: string | null; button_label: string | null; button_link: string | null } | null;
  companyName: string;
  validityDays: number;
  offerDefaults: { comp_label: 'Stipend' | 'Salary'; working_days_hours: string; probation_months: number; notice_days: number; acceptance_days: number; signatory_name: string; signatory_title: string; today: string; expiry: string };
  offerMissing: string[];
  senderOk: boolean;
  admin: boolean;
  canSeeComp: boolean;
  initialTab: string;
}

const TABS = ['overview', 'resume', 'interviews', 'scorecards', 'emails', 'notes', 'offer', 'history'] as const;
type Tab = (typeof TABS)[number];
const LABEL: Record<Tab, string> = { overview: 'Overview', resume: 'Resume', interviews: 'Interviews', scorecards: 'Scorecards', emails: 'Emails', notes: 'Notes', offer: 'Offer', history: 'History' };

export function CandidateProfile({ d }: { d: ProfileData }) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>((TABS as readonly string[]).includes(d.initialTab) ? (d.initialTab as Tab) : 'overview');
  const c = d.candidate;
  const manage = d.admin || d.applications.some((a) => a.role === 'hiring_manager' || a.role === 'coordinator');
  const visibleTabs = TABS.filter((t) => manage || t === 'overview' || t === 'resume' || t === 'interviews' || t === 'scorecards');
  const refresh = () => router.refresh();
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/hiring/candidates" className="muted">
          Candidates
        </Link>
        <span className="muted">/</span>
        <strong>{c.full_name}</strong>
        {c.tags.map((t) => (
          <Pill key={t} tone={t === 'email-bounced' ? 'bad' : 'neutral'}>
            {t}
          </Pill>
        ))}
        {c.anonymised_at ? <Pill tone="warn">Data deleted</Pill> : null}
      </div>
      <Tabs label="Candidate sections" items={visibleTabs.map((t) => ({ value: t, label: LABEL[t] }))} value={tab} onChange={setTab} />
      {tab === 'overview' ? <Overview d={d} manage={manage} refresh={refresh} /> : null}
      {tab === 'resume' ? <ResumeViewer candidateId={c.id} hasResume={c.hasResume} canEdit={manage && !c.anonymised_at} /> : null}
      {tab === 'interviews' ? <Interviews d={d} manage={manage} refresh={refresh} /> : null}
      {tab === 'scorecards' ? <Scorecards d={d} refresh={refresh} /> : null}
      {tab === 'emails' ? (
        <table className="tbl">
          <thead>
            <tr>
              <th>When</th>
              <th>Subject</th>
              <th>To</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {d.emails.map((e) => (
              <tr key={e.id}>
                <td>{fmtWhen(e.at)}</td>
                <td>{e.subject}</td>
                <td>{e.to}</td>
                <td>
                  <Pill tone={e.status === 'Bounced' || e.status === 'Failed' || e.status === 'Complained' ? 'bad' : e.status === 'Delivered' || e.status === 'Sent' ? 'ok' : 'neutral'}>{e.status}</Pill>
                  {e.status === 'Queued' && e.sendAfter ? <span className="muted small"> sends {fmtWhen(e.sendAfter)}</span> : null}
                </td>
              </tr>
            ))}
            {!d.emails.length ? (
              <tr>
                <td colSpan={4} className="muted">
                  No emails yet.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      ) : null}
      {tab === 'notes' ? <Notes d={d} refresh={refresh} /> : null}
      {tab === 'offer' ? <OfferTab d={d} /> : null}
      {tab === 'history' ? (
        <ul className="m-0 grid gap-1 p-0" style={{ listStyle: 'none' }}>
          {d.events.map((e) => (
            <li key={e.id}>
              <span className="muted">{fmtWhen(e.at)}</span> {e.detail} <span className="muted">{e.actor}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Overview({ d, manage, refresh }: { d: ProfileData; manage: boolean; refresh: () => void }) {
  const c = d.candidate;
  const { run, busy } = useRun();
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const [f, setF] = useState({ full_name: c.full_name, email: c.email ?? '', phone: c.phone ?? '', location: c.location ?? '', current_company: c.current_company ?? '', current_title: c.current_title ?? '', source: c.source ?? '', expected_ctc: c.expected_ctc?.toString() ?? '', current_ctc: c.current_ctc?.toString() ?? '' });
  const [tag, setTag] = useState('');
  const kv = (k: string, v: React.ReactNode) => (
    <>
      <dt>{k}</dt>
      <dd className="m-0">{v || <span className="muted">Not set</span>}</dd>
    </>
  );
  return (
    <div className="grid gap-3">
      <div className="hb-grid2">
        <section className="card">
          <div className="card-head">
            <h3>Profile</h3>
            {manage && !c.anonymised_at ? (
              <Button size="sm" onClick={() => setEdit((v) => !v)}>
                {edit ? 'Cancel' : 'Edit'}
              </Button>
            ) : null}
          </div>
          <div className="card-body">
            {edit ? (
              <form
                className="grid gap-2"
                noValidate
                onSubmit={async (e) => {
                  e.preventDefault();
                  const num = (s: string) => (s.trim() ? Number(s) : null);
                  const r = await run(() => updateCandidate(c.id, { full_name: f.full_name, email: f.email, phone: f.phone, location: f.location || null, current_company: f.current_company || null, current_title: f.current_title || null, source: f.source || null, ...(d.canSeeComp ? { expected_ctc: num(f.expected_ctc), current_ctc: num(f.current_ctc) } : {}) }), 'Saved');
                  if (r !== null) {
                    setEdit(false);
                    refresh();
                  }
                }}
              >
                {(['full_name', 'email', 'phone', 'location', 'current_company', 'current_title', 'source'] as const).map((k) => (
                  <label key={k} className="fl">
                    {k.replace('_', ' ')}
                    <input className="inp" value={f[k]} onChange={(e) => setF((p) => ({ ...p, [k]: e.target.value }))} />
                  </label>
                ))}
                {d.canSeeComp
                  ? (['expected_ctc', 'current_ctc'] as const).map((k) => (
                      <label key={k} className="fl">
                        {k.replace('_', ' ')}
                        <input className="inp" type="number" min={0} value={f[k]} onChange={(e) => setF((p) => ({ ...p, [k]: e.target.value }))} />
                      </label>
                    ))
                  : null}
                <Button type="submit" variant="primary" disabled={busy}>
                  Save
                </Button>
              </form>
            ) : (
              <dl className="hb-kv m-0">
                {kv('Email', c.email)}
                {kv('Phone', c.phone)}
                {kv('Location', c.location)}
                {kv('Company', c.current_company)}
                {kv('Title', c.current_title)}
                {kv('Experience', c.experience_years != null ? `${c.experience_years} years` : '')}
                {kv('Notice period', c.notice_period_days != null ? `${c.notice_period_days} days` : '')}
                {d.canSeeComp ? kv('Expected CTC', c.expected_ctc) : null}
                {d.canSeeComp ? kv('Current CTC', c.current_ctc) : null}
                {kv('Source', c.source)}
                {kv('LinkedIn', c.linkedin_url ? <a href={c.linkedin_url} target="_blank" rel="noreferrer noopener">{c.linkedin_url}</a> : '')}
                {kv('Consent', c.consent_source ? `${c.consent_source}${c.consent_at ? `, ${fmtDay(c.consent_at)}` : ''}` : '')}
                {kv('Kept until', fmtDay(c.retain_until))}
              </dl>
            )}
          </div>
        </section>
        <section className="card">
          <div className="card-head">
            <h3>Openings</h3>
          </div>
          <div className="card-body grid gap-2">
            {d.applications.map((a) => (
              <div key={a.id}>
                <Link href={`/hiring/openings/${a.openingId}`}>{a.openingTitle}</Link> <Pill>{a.stageName}</Pill> {a.status !== 'Active' ? <Pill tone={a.status === 'Hired' ? 'ok' : 'bad'}>{a.status}</Pill> : null}
                {a.rejectReason ? <div className="muted small">{a.rejectReason}</div> : null}
              </div>
            ))}
            {manage ? (
              <div className="flex gap-2">
                <input className="inp" aria-label="New tag" placeholder="Add a tag" value={tag} onChange={(e) => setTag(e.target.value)} />
                <Button
                  size="sm"
                  disabled={busy || !tag.trim()}
                  onClick={async () => {
                    const r = await run(() => addTags([c.id], [tag]), 'Tag added');
                    if (r) {
                      setTag('');
                      refresh();
                    }
                  }}
                >
                  Add
                </Button>
              </div>
            ) : null}
          </div>
        </section>
      </div>
      {d.admin && !c.anonymised_at ? (
        <div>
          <Button size="sm" onClick={() => setDel(true)}>
            Delete candidate data
          </Button>
        </div>
      ) : null}
      <ConfirmDialog
        open={del}
        title="Delete this candidate's data?"
        confirmLabel="Delete data"
        busyLabel="Deleting"
        danger
        onClose={() => setDel(false)}
        onConfirm={async () => {
          const r = await run(() => deleteCandidateData(c.id), 'Candidate data deleted');
          if (r === null) return false;
          refresh();
        }}
      >
        Name, contact details, resume, notes and email text are erased now. Pipeline counts stay. This cannot be undone.
      </ConfirmDialog>
    </div>
  );
}

function Interviews({ d, manage, refresh }: { d: ProfileData; manage: boolean; refresh: () => void }) {
  const { run, busy } = useRun();
  const [sched, setSched] = useState<string | null>(null);
  const [edit, setEdit] = useState<ExistingInterview | null>(null);
  const [appId, setAppId] = useState(d.applications.find((a) => a.status === 'Active')?.id ?? d.applications[0]?.id ?? '');
  const app = d.applications.find((a) => a.id === appId);
  return (
    <div className="grid gap-3">
      {manage && app ? (
        <div className="flex items-center gap-2">
          {d.applications.length > 1 ? (
            <select className="inp" aria-label="Opening" value={appId} onChange={(e) => setAppId(e.target.value)} style={{ maxWidth: 240 }}>
              {d.applications.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.openingTitle}
                </option>
              ))}
            </select>
          ) : null}
          <Button variant="primary" size="sm" onClick={() => setSched(app.id)}>
            Schedule interview
          </Button>
        </div>
      ) : null}
      <table className="tbl">
        <thead>
          <tr>
            <th>Round</th>
            <th>When</th>
            <th>Mode</th>
            <th>Panel</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {d.interviews.map((i) => (
            <tr key={i.id} data-testid="interview-row">
              <td data-testid="interview-round">{i.roundName ?? 'Interview'}</td>
              <td>{fmtWhen(i.startsAt, i.timezone)}</td>
              <td>
                {i.mode}
                <div className="muted small">{i.locationOrLink}</div>
              </td>
              <td>{i.panel.map((p) => p.name).join(', ')}</td>
              <td>
                <Pill tone={i.status === 'Cancelled' || i.status === 'No show' ? 'bad' : i.status === 'Completed' ? 'ok' : 'neutral'}>{i.status}</Pill>
              </td>
              <td>
                {manage && ['Scheduled', 'Rescheduled'].includes(i.status) ? (
                  <div className="flex flex-wrap gap-1">
                    <Button size="sm" onClick={() => setEdit({ id: i.id, stageId: i.stageId, startsAt: i.startsAt, durationMin: i.durationMin, timezone: i.timezone, mode: i.mode, locationOrLink: i.locationOrLink, panel: i.panel.map((p) => p.id) })}>
                      Reschedule
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={async () => {
                        const r = await run(() => cancelInterview(i.id, d.senderOk), 'Interview cancelled');
                        if (r) refresh();
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={async () => {
                        const r = await run(() => markInterview(i.id, 'Completed'), 'Marked completed');
                        if (r !== null) refresh();
                      }}
                    >
                      Completed
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={async () => {
                        const r = await run(() => markInterview(i.id, 'No show'), 'Marked no show');
                        if (r !== null) refresh();
                      }}
                    >
                      No show
                    </Button>
                  </div>
                ) : null}
              </td>
            </tr>
          ))}
          {!d.interviews.length ? (
            <tr>
              <td colSpan={6} className="muted">
                No interviews yet.
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
      {app && (sched || edit) ? (
        <ScheduleInterviewModal
          key={edit?.id ?? 'new'}
          open
          onClose={() => {
            setSched(null);
            setEdit(null);
          }}
          applicationId={app.id}
          currentStageId={app.stageId}
          rounds={d.rounds.filter((r) => r.openingId === app.openingId)}
          takenRoundIds={d.interviews.filter((i) => i.applicationId === app.id && ['Scheduled', 'Rescheduled', 'Completed'].includes(i.status) && i.stageId).map((i) => i.stageId as string)}
          candidateName={d.candidate.full_name}
          openingTitle={app.openingTitle}
          companyName={d.companyName}
          people={d.people}
          inviteTemplate={d.inviteTemplate}
          senderOk={d.senderOk}
          admin={d.admin}
          existing={edit}
          onDone={refresh}
        />
      ) : null}
    </div>
  );
}

function Scorecards({ d, refresh }: { d: ProfileData; refresh: () => void }) {
  const [open, setOpen] = useState<{ id: string; criteria: Criterion[]; mine: MyScorecard | null } | null>(null);
  const { run, busy } = useRun();
  const mineList = d.interviews.filter((i) => i.onPanel && i.status !== 'Cancelled');
  // one group per interview round, in the order of the opening's stages
  const roundOrder = d.rounds.map((r) => r.id);
  const roundOf = (interviewId: string) => d.interviews.find((i) => i.id === interviewId);
  const groups = new Map<string, { name: string; cards: ProfileData['scorecards'] }>();
  for (const s of d.scorecards.filter((x) => x.submittedAt)) {
    const iv = roundOf(s.interviewId);
    const key = iv?.stageId ?? 'none';
    const g = groups.get(key) ?? { name: iv?.roundName ?? 'Interview', cards: [] };
    g.cards.push(s);
    groups.set(key, g);
  }
  const ordered = [...groups.entries()].sort((a, b) => roundOrder.indexOf(a[0]) - roundOrder.indexOf(b[0]));
  return (
    <div className="grid gap-3">
      {mineList.length ? (
        <section className="card">
          <div className="card-head">
            <h3>Your scorecards</h3>
          </div>
          <div className="card-body grid gap-2">
            {mineList.map((i) => (
              <div key={i.id} className="flex items-center gap-2">
                <strong>{i.roundName ?? 'Interview'}</strong>
                <span>{fmtWhen(i.startsAt, i.timezone)}</span>
                <Pill tone={i.mineSubmitted ? 'ok' : 'warn'}>{i.mineSubmitted ? 'Submitted' : 'Not submitted'}</Pill>
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    const r = await run(() => getScorecardForm(i.id));
                    if (r) setOpen({ id: i.id, ...r });
                  }}
                >
                  {i.mineSubmitted ? 'View' : 'Fill in'}
                </Button>
              </div>
            ))}
            {open ? (
              <div className="mt-2">
                <ScorecardForm
                  key={open.id}
                  interviewId={open.id}
                  criteria={open.criteria}
                  mine={open.mine}
                  onSubmitted={() => {
                    setOpen(null);
                    refresh();
                  }}
                />
              </div>
            ) : null}
          </div>
        </section>
      ) : null}
      {ordered.map(([key, g]) => (
        <section key={key} className="card" data-testid="scorecard-round">
          <div className="card-head">
            <h3>{g.name}</h3>
          </div>
          <div className="card-body grid gap-3">
            {g.cards.map((s) => (
              <div key={s.id} data-testid="scorecard-row">
                <strong>{s.interviewer}</strong> <Pill>{s.recommendation}</Pill> {s.score != null ? <span className="muted">score {s.score} of 4</span> : null}
                {s.strengths ? <div className="small">Strengths: {s.strengths}</div> : null}
                {s.concerns ? <div className="small">Concerns: {s.concerns}</div> : null}
              </div>
            ))}
          </div>
        </section>
      ))}
      {!ordered.length ? (
        <section className="card">
          <div className="card-body">
            <p className="muted m-0">Nothing visible yet. Other interviewers&apos; scorecards show after you submit your own.</p>
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Notes({ d, refresh }: { d: ProfileData; refresh: () => void }) {
  const { run, busy } = useRun();
  const [body, setBody] = useState('');
  const [vis, setVis] = useState<'team' | 'admin'>('team');
  return (
    <div className="grid gap-3">
      <form
        className="grid gap-2"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          const r = await run(() => addNote(d.candidate.id, body, vis), 'Note added');
          if (r !== null) {
            setBody('');
            refresh();
          }
        }}
      >
        <textarea className="ta" rows={3} aria-label="New note" value={body} maxLength={4000} onChange={(e) => setBody(e.target.value)} />
        <div className="flex items-center gap-2">
          {d.admin ? (
            <select className="inp" aria-label="Who can see" value={vis} onChange={(e) => setVis(e.target.value as 'team' | 'admin')} style={{ maxWidth: 180 }}>
              <option value="team">Hiring team</option>
              <option value="admin">Admins only</option>
            </select>
          ) : null}
          <Button type="submit" variant="primary" disabled={busy || !body.trim()}>
            Add note
          </Button>
        </div>
      </form>
      {d.notes.map((n) => (
        <div key={n.id} className="hb-pre">
          {n.body}
          <div className="muted small">
            {n.author}, {fmtWhen(n.at)} {n.visibility === 'admin' ? '(Admins only)' : ''}
          </div>
        </div>
      ))}
    </div>
  );
}

function OfferTab({ d }: { d: ProfileData }) {
  const [app, setApp] = useState(d.applications.find((a) => a.status !== 'Rejected')?.id ?? d.applications[0]?.id ?? '');
  const a = d.applications.find((x) => x.id === app);
  const { run, busy } = useRun();
  const [handoff, setHandoff] = useState<OnboardingPrefill | null>(null);
  if (!a) return <p className="muted">No application.</p>;
  const versions = d.offers[a.id] ?? [];
  const canManage = d.admin || a.role === 'hiring_manager';
  const od = d.offerDefaults;
  const defaults: OfferForm = { position: a.openingTitle, candidate_address: d.candidate.location ?? '', comp_label: od.comp_label, comp_amount: '', joining_date: '', working_days_hours: od.working_days_hours, probation_months: String(od.probation_months), notice_days: String(od.notice_days), acceptance_days: String(od.acceptance_days), issue_date: od.today, expiry_date: od.expiry, signatory_name: od.signatory_name, signatory_title: od.signatory_title };
  const accepted = versions.find((v) => v.status === 'Accepted');
  return (
    <div className="grid gap-3">
      {d.applications.length > 1 ? (
        <select className="inp" aria-label="Opening" value={app} onChange={(e) => setApp(e.target.value)} style={{ maxWidth: 260 }}>
          {d.applications.map((x) => (
            <option key={x.id} value={x.id}>
              {x.openingTitle}
            </option>
          ))}
        </select>
      ) : null}
      <OfferBuilder key={a.id} applicationId={a.id} defaults={defaults} versions={versions} admin={d.admin} canManage={canManage} senderOk={d.senderOk} missingSettings={d.offerMissing} />
      {accepted && d.admin ? (
        <section className="card" data-testid="handoff">
          <div className="card-head">
            <h3>Hire and hand over to onboarding</h3>
          </div>
          <div className="card-body grid gap-2">
            <p className="muted m-0">Marks the candidate Hired and gives you the details to add them in Manage. It never creates a sign-in.</p>
            {handoff ? (
              <div className="grid gap-2">
                <dl className="hb-kv m-0">
                  <dt>Name</dt>
                  <dd className="m-0">{handoff.name}</dd>
                  <dt>Work email</dt>
                  <dd className="m-0">{handoff.work_email}</dd>
                  <dt>Function</dt>
                  <dd className="m-0">{handoff.function}</dd>
                  <dt>Joining date</dt>
                  <dd className="m-0">{handoff.joining_date}</dd>
                </dl>
                <strong className="small">Onboarding checklist</strong>
                <ul className="m-0 pl-4 small">
                  {handoff.checklist.map((i) => (
                    <li key={i.title}>{i.title}</li>
                  ))}
                  {!handoff.checklist.length ? <li className="muted">No checklist in Ops &amp; playbook yet.</li> : null}
                </ul>
                <Link className="btn btn-primary" href="/manage?tab=team">
                  Open Manage to add the member
                </Link>
              </div>
            ) : (
              <div>
                <Button
                  variant="primary"
                  disabled={busy}
                  onClick={async () => {
                    const r = await run(() => prepareOnboarding(a.id), 'Marked Hired');
                    if (r) setHandoff(r);
                  }}
                >
                  Hire and prepare onboarding
                </Button>
              </div>
            )}
          </div>
        </section>
      ) : null}
    </div>
  );
}
