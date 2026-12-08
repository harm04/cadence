import type { NextConfig } from 'next';

/**
 * Security headers (QA round 1, security and ops). Cadence is an internal
 * tool: nothing is indexed, nothing embeds it, and the browser may only talk
 * to this app and the project's Supabase.
 */
function supabaseOrigins(): { http: string; ws: string } {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  try {
    const u = new URL(raw);
    return { http: u.origin, ws: `${u.protocol === 'http:' ? 'ws:' : 'wss:'}//${u.host}` };
  } catch {
    return { http: 'https://*.supabase.co', ws: 'wss://*.supabase.co' };
  }
}

const isDev = process.env.NODE_ENV !== 'production';
const sb = supabaseOrigins();

const csp = [
  "default-src 'self'",
  // Next.js and the portal page use small inline bootstrap scripts; dev mode also needs eval for fast refresh.
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  `img-src 'self' data: blob: ${sb.http}`,
  `media-src 'self' blob: ${sb.http}`,
  `connect-src 'self' ${sb.http} ${sb.ws}`,
  `frame-src 'self' blob: ${sb.http}`,
  "frame-ancestors 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  ...(!isDev && sb.http.startsWith('https:') ? ['upgrade-insecure-requests'] : []),
].join('; ');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  serverExternalPackages: ['nodemailer', 'pdf-lib', '@pdf-lib/fontkit'],
  // Round 11: the offer letter PDF reads its fonts from disk at run time.
  outputFileTracingIncludes: { '/**': ['./lib/hiring/fonts/**'] },
  experimental: {
    // Round 9: never replay an old page payload on back/forward or link clicks.
    staleTimes: { dynamic: 0, static: 0 },
    serverActions: {
      // Report PDFs are uploaded straight to Supabase Storage, so actions stay small.
      bodySizeLimit: '2mb',
    },
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'Content-Security-Policy', value: csp },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
        ],
      },
    ];
  },
};

export default nextConfig;
