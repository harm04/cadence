'use client';

import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui';
import { approveOffer, returnOffer } from '@/lib/actions/hiring/offers';
import { useRun } from './shared';

/** Admin only: the one place an offer becomes Approved. */
export function OfferApproval({ offerId, version }: { offerId: string; version: number }) {
  const router = useRouter();
  const { run, busy } = useRun();
  return (
    <div className="hb-banner" data-testid="offer-approval">
      <strong>Version {version} is waiting for your approval.</strong>
      <div className="mt-2 flex gap-2">
        <Button
          variant="primary"
          size="sm"
          disabled={busy}
          onClick={async () => {
            const r = await run(() => approveOffer(offerId), 'Offer approved');
            if (r !== null) router.refresh();
          }}
        >
          Approve offer
        </Button>
        <Button
          size="sm"
          disabled={busy}
          onClick={async () => {
            const r = await run(() => returnOffer(offerId), 'Sent back as a draft');
            if (r !== null) router.refresh();
          }}
        >
          Send back for changes
        </Button>
      </div>
    </div>
  );
}
