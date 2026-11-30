'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ChevronDown } from 'lucide-react';
import { Segmented } from '@/components/ui/Segmented';
import { ViewOnlyBadge } from '@/components/ui/ViewOnlyBadge';

interface Props {
  clients: { code: string; name: string }[];
  code: string;
  mode: 'site' | 'gate';
  viewOnly: boolean;
}

/**
 * Staff preview of one client's portal (spec 2.7, acceptance 5): a switcher
 * over every client and the real portal page, rendered by the server for
 * that client, in a frame. The frame never shows hidden or internal data.
 */
export function PortalPreview({ clients, code, mode, viewOnly }: Props) {
  const router = useRouter();
  const go = (nextCode: string, nextMode: 'site' | 'gate') =>
    router.push(`/portal-preview/${nextCode}${nextMode === 'gate' ? '?mode=gate' : ''}`);
  return (
    <div className="pvwrap">
      <div className="pvbar">
        <Link href="/clients" className="btn">
          <ArrowLeft size={13} aria-hidden="true" /> Back to Cadence
        </Link>
        <label className="fsel pvsel">
          Viewing portal of
          <select value={code} aria-label="Viewing portal of" onChange={(e) => go(e.target.value, mode)}>
            {clients.map((c) => (
              <option key={c.code} value={c.code}>
                {c.name} ({c.code})
              </option>
            ))}
          </select>
          <ChevronDown size={11} strokeWidth={2.4} aria-hidden="true" />
        </label>
        <span className="pvn">{clients.length} client portals</span>
        {viewOnly ? <ViewOnlyBadge /> : null}
        <div className="flex-1" />
        <Segmented
          label="Portal screen"
          value={mode}
          onChange={(v) => go(code, v)}
          options={[
            { value: 'site', label: 'Signed in' },
            { value: 'gate', label: 'Sign-in screen' },
          ]}
        />
      </div>
      <iframe
        key={`${code}:${mode}`}
        className="pvframe"
        title={`Client portal preview for ${clients.find((c) => c.code === code)?.name ?? code}`}
        src={`/portal-preview/${code}/frame${mode === 'gate' ? '?mode=gate' : ''}`}
      />
    </div>
  );
}
