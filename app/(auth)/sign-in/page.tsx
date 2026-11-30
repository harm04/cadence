import { CadenceLockup } from '@/components/brand/CadenceLogo';
import { getPublicEnv } from '@/lib/env';
import { SignInForm } from './SignInForm';

export const metadata = { title: 'Sign in' };

interface Props {
  searchParams: Promise<{ next?: string; error?: string; expired?: string }>;
}

export default async function SignInPage({ searchParams }: Props) {
  const { next, error, expired } = await searchParams;
  const configured = getPublicEnv() !== null;
  const notice =
    error === 'no-access'
      ? 'This account does not have access to Cadence. Ask an Admin to check your team profile.'
      : expired === '1'
        ? 'Session expired, sign in again. You will go back to the page you were on.'
        : null;

  return (
    <main className="view-enter grid min-h-screen place-items-center bg-side px-4 py-10">
      <div className="w-full max-w-[380px]">
        <div className="mb-5">
          <CadenceLockup size={36} centered />
        </div>
        <div className="card">
          <div className="card-head">Sign in</div>
          <div className="card-body pb-4 pt-3">
            {!configured ? (
              <p className="err mb-2 mt-0" role="alert">
                Supabase is not configured. Copy .env.example to .env.local, fill in the Supabase values and restart the dev server.
              </p>
            ) : null}
            {notice ? (
              <p className="err mb-2 mt-0" role="alert">
                {notice}
              </p>
            ) : null}
            <SignInForm next={next ?? ''} />
          </div>
        </div>
        <p className="mt-4 text-center text-[11.5px] text-muted">
          Team accounts are created by an Admin in Manage. Clients sign in at <a href="/p/sign-in">the client portal</a>.
        </p>
      </div>
    </main>
  );
}
