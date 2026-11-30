import Link from 'next/link';

export const metadata = { title: 'No access' };

/** Shown (with HTTP 403 from middleware) when a Team Member opens an Admin-only page. */
export default function Forbidden() {
  return (
    <main className="grid min-h-screen place-items-center bg-side p-6">
      <div className="card w-full max-w-[420px]">
        <div className="card-head">No access</div>
        <div className="card-body py-4">
          <p className="m-0 text-[12.5px] text-ink-2">Only an Admin can open this page. If you need something changed here, ask an Admin.</p>
          <div className="mt-4">
            <Link href="/tracker" className="btn btn-primary">
              Go to the Tracker
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
