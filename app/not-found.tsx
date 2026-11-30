import Link from 'next/link';
import { CadenceLockup } from '@/components/brand/CadenceLogo';
import { BackLink } from '@/components/shell/BackLink';

export const metadata = { title: 'Page not found' };

/** Branded 404 (QA item 27): says what happened and offers a way back. */
export default function NotFound() {
  return (
    <main className="view-enter grid min-h-screen place-items-center bg-side px-4 py-10">
      <div className="w-full max-w-[420px]">
        <div className="mb-5">
          <CadenceLockup size={32} centered />
        </div>
        <div className="card">
          <h1 className="card-head m-0">Page not found</h1>
          <div className="card-body py-4">
            <p className="m-0 text-[12.5px] text-ink-2">
              This page does not exist or was moved. If you followed a link to a client or task, it may have been archived.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <BackLink />
              <Link href="/tracker" className="btn btn-primary">
                Go to the Tracker
              </Link>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
