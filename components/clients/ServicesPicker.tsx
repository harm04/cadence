'use client';

import { X } from 'lucide-react';
import { CLIENT_SERVICES, normalizeServices } from '@/lib/clients/services';

/** Service chips with a remove button, plus a "+ Service" dropdown. Same look as Assigned team. */
export function ServicesPicker({
  value,
  label,
  onChange,
  disabled,
}: {
  value: string[];
  label: string;
  onChange: (next: string[]) => void;
  disabled?: boolean;
}) {
  const have = normalizeServices(value);
  const free = CLIENT_SERVICES.filter((s) => !have.includes(s));
  return (
    <div className="achips" data-testid="services-picker">
      {have.map((s) => (
        <span key={s} className="achip">
          {s}
          {disabled ? null : (
            <button type="button" aria-label={`Remove ${s} from ${label}`} title="Remove" onClick={() => onChange(have.filter((x) => x !== s))}>
              <X size={11} aria-hidden="true" />
            </button>
          )}
        </span>
      ))}
      {!disabled && free.length ? (
        <select
          className="asel"
          value=""
          aria-label={`Add a service to ${label}`}
          onChange={(e) => e.target.value && onChange(normalizeServices([...have, e.target.value]))}
        >
          <option value="">+ Service</option>
          {free.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      ) : null}
      {disabled && have.length === 0 ? <span className="text-[11.5px] text-muted">None</span> : null}
    </div>
  );
}
