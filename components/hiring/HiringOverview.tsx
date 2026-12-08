import Link from 'next/link';
import { fmtWhen } from './format';
import { HiringNav, Pill, SenderBanner } from './shared';

export interface OverviewData {
  admin: boolean;
  senderOk: boolean;
  openings: { id: string; title: string; status: string; department: string | null; active: number; managerName: string | null }[];
  interviews: { id: string; when: string; tz: string; candidate: string; opening: string; candidateId: string }[];
  pendingScorecards: { interviewId: string; candidate: string; candidateId: string; when: string; round: string }[];
  pendingOffers: { id: string; candidate: string; candidateId: string; title: string }[];
  stale: { candidate: string; candidateId: string; stage: string; days: number }[];
}

export function HiringOverview({ d }: { d: OverviewData }) {
  return (
    <div className="grid gap-3">
      <HiringNav admin={d.admin} current="/hiring" />
      <SenderBanner ready={d.senderOk} admin={d.admin} />
      <section className="card" aria-labelledby="ho-open">
        <div className="card-head">
          <h2 id="ho-open">Openings</h2>
          {d.admin ? (
            <Link className="btn btn-primary btn-sm" href="/hiring/openings/new">
              New opening
            </Link>
          ) : null}
        </div>
        <div className="card-body">
          {d.openings.length ? (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Opening</th>
                  <th>Department</th>
                  <th>Hiring manager</th>
                  <th>Active candidates</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {d.openings.map((o) => (
                  <tr key={o.id}>
                    <td>
                      <Link href={`/hiring/openings/${o.id}`}>{o.title}</Link>
                    </td>
                    <td>{o.department ?? ''}</td>
                    <td>{o.managerName ?? ''}</td>
                    <td>{o.active}</td>
                    <td>
                      <Pill tone={o.status === 'Open' ? 'ok' : 'neutral'}>{o.status}</Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="muted">{d.admin ? 'No openings yet. Create the first one.' : 'You are not on any opening yet.'}</p>
          )}
        </div>
      </section>
      <div className="hb-grid2">
        <section className="card" aria-labelledby="ho-iv">
          <div className="card-head">
            <h2 id="ho-iv">Interviews today and next</h2>
            <Link href="/hiring/interviews">All</Link>
          </div>
          <div className="card-body">
            {d.interviews.length ? (
              <ul className="m-0 grid gap-2 p-0" style={{ listStyle: 'none' }}>
                {d.interviews.map((i) => (
                  <li key={i.id}>
                    <strong>{fmtWhen(i.when, i.tz)}</strong> <Link href={`/hiring/candidates/${i.candidateId}`}>{i.candidate}</Link> <span className="muted">{i.opening}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">Nothing scheduled.</p>
            )}
          </div>
        </section>
        <section className="card" aria-labelledby="ho-sc">
          <div className="card-head">
            <h2 id="ho-sc">Scorecards waiting for you</h2>
          </div>
          <div className="card-body">
            {d.pendingScorecards.length ? (
              <ul className="m-0 grid gap-2 p-0" style={{ listStyle: 'none' }}>
                {d.pendingScorecards.map((s) => (
                  <li key={s.interviewId}>
                    <Link href={`/hiring/candidates/${s.candidateId}?tab=scorecards&interview=${s.interviewId}`}>{s.candidate}</Link> <span data-testid="pending-round">{s.round}</span> <span className="muted">{fmtWhen(s.when)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">All caught up.</p>
            )}
          </div>
        </section>
      </div>
      {d.admin ? (
        <div className="hb-grid2">
          <section className="card" aria-labelledby="ho-of">
            <div className="card-head">
              <h2 id="ho-of">Offers waiting for approval</h2>
            </div>
            <div className="card-body">
              {d.pendingOffers.length ? (
                <ul className="m-0 grid gap-2 p-0" style={{ listStyle: 'none' }}>
                  {d.pendingOffers.map((o) => (
                    <li key={o.id}>
                      <Link href={`/hiring/candidates/${o.candidateId}?tab=offer`}>{o.candidate}</Link> <span className="muted">{o.title}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">None.</p>
              )}
            </div>
          </section>
          <section className="card" aria-labelledby="ho-st">
            <div className="card-head">
              <h2 id="ho-st">Over the stage limit</h2>
            </div>
            <div className="card-body">
              {d.stale.length ? (
                <ul className="m-0 grid gap-2 p-0" style={{ listStyle: 'none' }}>
                  {d.stale.map((s) => (
                    <li key={s.candidateId + s.stage}>
                      <Link href={`/hiring/candidates/${s.candidateId}`}>{s.candidate}</Link> <span className="muted">{s.days} days in {s.stage}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No one is over a stage limit.</p>
              )}
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
