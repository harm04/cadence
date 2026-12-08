'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui';
import { composeEmail, type ComposeTemplate } from '@/lib/hiring/compose';
import type { EmailBrand } from '@/lib/hiring/emailHtml';
import { SAMPLE_VALUES } from '@/lib/hiring/mergeFields';

type Props =
  | { template: ComposeTemplate; brand: EmailBrand; html?: undefined; text?: undefined; subject?: undefined; sample?: boolean }
  | { html: string; text: string; subject?: string; sample?: boolean; template?: undefined; brand?: undefined };

/**
 * The email exactly as it is sent: the same renderer builds this HTML and the message. Shown in a sandboxed frame,
 * so nothing in it can run. Desktop and Mobile widths; Email and Plain text views.
 */
export function EmailPreview(props: Props) {
  const [width, setWidth] = useState<'desktop' | 'mobile'>('desktop');
  const [view, setView] = useState<'email' | 'text'>('email');
  const [out, setOut] = useState<{ html: string; text: string; subject: string; error: string | null }>({ html: '', text: '', subject: '', error: null });
  const { template, brand } = props;
  const tplKey = template ? JSON.stringify(template) : '';
  const brandKey = brand ? JSON.stringify(brand) : '';

  useEffect(() => {
    if (props.html !== undefined) {
      setOut({ html: props.html, text: props.text ?? '', subject: props.subject ?? '', error: null });
      return;
    }
    const t = setTimeout(() => {
      const tpl = JSON.parse(tplKey) as ComposeTemplate;
      const b = JSON.parse(brandKey) as EmailBrand;
      const c = composeEmail(tpl, { ...SAMPLE_VALUES, company_name: b.companyName }, b);
      if (c.ok) setOut({ html: c.html, text: c.text, subject: c.subject, error: null });
      else setOut((o) => ({ ...o, error: `This template uses a field that has no sample value: ${c.missing.join(', ')}.` }));
    }, 250);
    return () => clearTimeout(t);
  }, [props.html, props.text, props.subject, tplKey, brandKey]);

  return (
    <div className="grid gap-2" data-testid="email-preview">
      <div className="flex flex-wrap items-center gap-2">
        {props.sample !== false && props.html === undefined ? <span className="muted small">Sample values</span> : null}
        <span className="flex gap-1" role="group" aria-label="Preview width">
          <Button size="sm" aria-pressed={width === 'desktop'} onClick={() => setWidth('desktop')}>
            Desktop
          </Button>
          <Button size="sm" aria-pressed={width === 'mobile'} onClick={() => setWidth('mobile')}>
            Mobile
          </Button>
        </span>
        <span className="flex gap-1" role="group" aria-label="Preview type">
          <Button size="sm" aria-pressed={view === 'email'} onClick={() => setView('email')}>
            Email
          </Button>
          <Button size="sm" aria-pressed={view === 'text'} onClick={() => setView('text')}>
            Plain text
          </Button>
        </span>
      </div>
      {out.subject ? (
        <div className="small">
          <span className="muted">Subject: </span>
          <strong data-testid="email-preview-subject">{out.subject}</strong>
        </div>
      ) : null}
      {out.error ? (
        <p className="err small m-0" role="alert">
          {out.error}
        </p>
      ) : null}
      {view === 'email' ? (
        <div style={{ overflow: 'auto', background: '#f4f4f4', border: '1px solid #e5e5e5' }}>
          <iframe
            title="Email preview"
            data-testid="email-preview-frame"
            data-width={width}
            sandbox=""
            srcDoc={out.html}
            style={{ width: width === 'mobile' ? 375 : '100%', maxWidth: width === 'desktop' ? 640 : 375, height: 460, border: 0, display: 'block', margin: '0 auto', background: '#f4f4f4' }}
          />
        </div>
      ) : (
        <pre className="hb-pre m-0" data-testid="email-preview-text">
          {out.text}
        </pre>
      )}
    </div>
  );
}
