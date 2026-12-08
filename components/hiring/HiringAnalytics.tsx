import Link from 'next/link';
import { HiringNav } from './shared';

export interface AnalyticsData {
  admin: boolean;
  openings: { id: string; title: string }[];
  openingId: string | null;
  range: number;
  funnel: { stage: string; count: number; conversion: number | null }[];
  timeToHire: number | null;
  timeInStage: { stage: string; days: number | null }[];
  sources: { source: string; candidates: number; interviewed: number; offers: number; hires: number }[];
  interviewerLoad: { name: string; count: number }[];
  offers: { sent: number; accepted: number; declined: number; rate: number | null };
  rejections: { reason: string; count: number }[];
  total: number;
}

const days = (n: number | null) => (n == null ? 'No data' : `${Math.round(n * 10) / 10} days`);

function Bars({ rows }: { rows: { label: string; value: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="grid gap-2">
      {rows.map((r) => (
        <div key={r.label} className="grid items-center gap-2" style={{ gridTemplateColumns: '160px 1fr 40px' }}>
          <span className="small">{r.label}</span>
          <div className="hb-bar" aria-hidden="true">
            <i style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
          <span className="small">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function HiringAnalytics({ d }: { d: AnalyticsData }) {
  return (
    <div className="grid gap-3" data-testid="hiring-analytics">
      <HiringNav admin={d.admin} current="/hiring/analytics" />
      <form className="toolbar" method="get">
        <select className="inp" name="opening" aria-label="Opening" defaultValue={d.openingId ?? ''} style={{ maxWidth: 260 }}>
          <option value="">All openings</option>
          {d.openings.map((o) => (
            <option key={o.id} value={o.id}>
              {o.title}
            </option>
          ))}
        </select>
        <select className="inp" name="range" aria-label="Range" defaultValue={String(d.range)} style={{ maxWidth: 160 }}>
          {[30, 90, 180, 365].map((r) => (
            <option key={r} value={r}>
              Last {r} days
            </option>
          ))}
        </select>
        <button className="btn btn-sm" type="submit">
          Apply
        </button>
        <span className="muted">{d.total} applications in range</span>
      </form>
      <div className="hb-grid2">
        <section className="card">
          <div className="card-head">
            <h2>Funnel</h2>
          </div>
          <div className="card-body">
            {d.openingId ? (
              <>
                <Bars rows={d.funnel.map((f) => ({ label: `${f.stage}${f.conversion != null ? ` (${f.conversion}%)` : ''}`, value: f.count }))} />
              </>
            ) : (
              <p className="muted m-0">Pick one opening to see its funnel, because stages differ between openings.</p>
            )}
          </div>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Time</h2>
          </div>
          <div className="card-body grid gap-2">
            <div>
              Time to hire (median): <strong>{days(d.timeToHire)}</strong>
            </div>
            {d.openingId ? (
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Stage</th>
                    <th>Median time in stage</th>
                  </tr>
                </thead>
                <tbody>
                  {d.timeInStage.map((t) => (
                    <tr key={t.stage}>
                      <td>{t.stage}</td>
                      <td>{days(t.days)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="muted m-0">Time in each stage shows for one opening.</p>
            )}
          </div>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Source quality</h2>
          </div>
          <div className="card-body">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Source</th>
                  <th>Candidates</th>
                  <th>Interviewed</th>
                  <th>Offers</th>
                  <th>Hires</th>
                </tr>
              </thead>
              <tbody>
                {d.sources.map((s) => (
                  <tr key={s.source}>
                    <td>{s.source}</td>
                    <td>{s.candidates}</td>
                    <td>{s.interviewed}</td>
                    <td>{s.offers}</td>
                    <td>{s.hires}</td>
                  </tr>
                ))}
                {!d.sources.length ? (
                  <tr>
                    <td colSpan={5} className="muted">
                      No data in this range.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Interviewer load</h2>
          </div>
          <div className="card-body">{d.interviewerLoad.length ? <Bars rows={d.interviewerLoad.map((i) => ({ label: i.name, value: i.count }))} /> : <p className="muted m-0">No interviews in this range.</p>}</div>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Offers</h2>
          </div>
          <div className="card-body">
            {d.admin || d.offers.sent ? (
              <>
                Sent {d.offers.sent}, accepted {d.offers.accepted}, declined {d.offers.declined}. Acceptance rate: <strong>{d.offers.rate == null ? 'No answers yet' : `${d.offers.rate}%`}</strong>
              </>
            ) : (
              <span className="muted">Offer numbers are visible to Admins and hiring managers.</span>
            )}
          </div>
        </section>
        <section className="card">
          <div className="card-head">
            <h2>Rejection reasons</h2>
          </div>
          <div className="card-body">{d.rejections.length ? <Bars rows={d.rejections.map((r) => ({ label: r.reason, value: r.count }))} /> : <p className="muted m-0">No rejections in this range.</p>}</div>
        </section>
      </div>
      <p className="muted small m-0">
        <Link href="/hiring">Back to Hiring</Link>
      </p>
    </div>
  );
}
