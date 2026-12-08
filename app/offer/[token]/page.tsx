import type { Metadata } from 'next';
import { getOfferByToken } from '@/lib/actions/hiring/offers';
import { OfferResponse } from '@/components/hiring/OfferResponse';

export const metadata: Metadata = { title: 'Your offer', robots: { index: false, follow: false }, referrer: 'no-referrer' };
export const dynamic = 'force-dynamic';

const MESSAGE = {
  unknown: 'This link is not valid. Check that you copied the whole link from the email.',
  expired: 'This offer has expired. Please contact the hiring team.',
  used: 'This offer has already been answered.',
  voided: 'This offer is no longer available. Please contact the hiring team.',
} as const;

export default async function OfferPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const o = await getOfferByToken(token);
  return (
    <main style={{ maxWidth: 680, margin: '40px auto', padding: '0 16px' }}>
      {o.state === 'ok' ? (
        <OfferResponse token={token} company={o.company!} candidate={o.candidate!} position={o.position ?? ''} expiry={o.expiry!} details={o.details ?? []} />
      ) : (
        <div role="status">
          <h1 className="th1">Offer</h1>
          <p>{MESSAGE[o.state]}</p>
        </div>
      )}
    </main>
  );
}
