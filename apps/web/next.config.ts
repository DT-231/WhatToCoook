import type { NextConfig } from 'next';

const NOINDEX_HEADERS = [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }];
const NO_STORE_HEADERS = [{ key: 'Cache-Control', value: 'no-store' }];
const MEMBER_NOINDEX_NOSTORE_HEADERS = [
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
  { key: 'Cache-Control', value: 'no-store' },
];
const MEMBER_TOKEN_PAGE_HEADERS = [
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
  { key: 'Cache-Control', value: 'no-store' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
];

function buildContentSecurityPolicy(isDev: boolean): string {
  // Next.js App Router phát inline <script> cho RSC/hydration và Next/Tailwind/chart dùng inline style; giữ Report-Only mặc định đến khi đạt đủ T23 §4.
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "frame-src https://www.youtube-nocookie.com https://www.tiktok.com",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function buildSecurityHeaders(): Array<{ key: string; value: string }> {
  const isProd = process.env.NODE_ENV === 'production';
  const isDev = process.env.NODE_ENV === 'development';
  const cspEnforce = process.env.CSP_ENFORCE?.trim().toLowerCase() === 'true';

  const headers: Array<{ key: string; value: string }> = [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'X-Frame-Options', value: 'DENY' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    {
      key: cspEnforce ? 'Content-Security-Policy' : 'Content-Security-Policy-Report-Only',
      value: buildContentSecurityPolicy(isDev),
    },
  ];

  if (isProd) {
    headers.push({
      key: 'Strict-Transport-Security',
      value: 'max-age=31536000; includeSubDomains',
    });
  }

  return headers;
}

const config: NextConfig = {
  // Giữ nguyên query thô qua src/proxy.ts để route handler bắt đủ đoạn rỗng (?&&, ?a&&b) trước upstream.
  skipProxyUrlNormalize: true,
  experimental: {
    authInterrupts: true,
  },
  // Q11: mặc định VI
  async redirects() {
    return [{ source: '/', destination: '/vi', permanent: false }];
  },
  async headers() {
    return [
      { source: '/:path*', headers: buildSecurityHeaders() },
      { source: '/sitemap.xml', headers: NO_STORE_HEADERS },
      { source: '/:locale/results', headers: [{ key: 'X-Robots-Tag', value: 'noindex, follow' }] },
      { source: '/admin', headers: NOINDEX_HEADERS },
      { source: '/admin/:path*', headers: NOINDEX_HEADERS },
      { source: '/api/admin/:path*', headers: NOINDEX_HEADERS },
      { source: '/api/auth/:path*', headers: NOINDEX_HEADERS },
      { source: '/api/member/:path*', headers: MEMBER_TOKEN_PAGE_HEADERS },
      { source: '/:locale/login', headers: MEMBER_NOINDEX_NOSTORE_HEADERS },
      { source: '/:locale/register', headers: MEMBER_NOINDEX_NOSTORE_HEADERS },
      { source: '/:locale/forgot-password', headers: MEMBER_NOINDEX_NOSTORE_HEADERS },
      { source: '/:locale/account', headers: MEMBER_NOINDEX_NOSTORE_HEADERS },
      { source: '/:locale/suggestions', headers: MEMBER_NOINDEX_NOSTORE_HEADERS },
      { source: '/:locale/suggestions/:path*', headers: MEMBER_NOINDEX_NOSTORE_HEADERS },
      { source: '/:locale/my-posts', headers: MEMBER_NOINDEX_NOSTORE_HEADERS },
      { source: '/:locale/members/:path*', headers: MEMBER_NOINDEX_NOSTORE_HEADERS },
      { source: '/:locale/posts/new', headers: MEMBER_NOINDEX_NOSTORE_HEADERS },
      { source: '/:locale/posts/:id/edit', headers: MEMBER_NOINDEX_NOSTORE_HEADERS },
      { source: '/:locale/verify-email', headers: MEMBER_TOKEN_PAGE_HEADERS },
      { source: '/:locale/reset-password', headers: MEMBER_TOKEN_PAGE_HEADERS },
    ];
  },
};

export default config;
