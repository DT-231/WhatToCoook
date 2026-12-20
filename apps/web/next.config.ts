import type { NextConfig } from 'next';

const NOINDEX_HEADERS = [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }];
const NO_STORE_HEADERS = [{ key: 'Cache-Control', value: 'no-store' }];

const config: NextConfig = {
  experimental: {
    authInterrupts: true,
  },
  // Q11: mặc định VI
  async redirects() {
    return [{ source: '/', destination: '/vi', permanent: false }];
  },
  async headers() {
    return [
      { source: '/sitemap.xml', headers: NO_STORE_HEADERS },
      { source: '/:locale/results', headers: [{ key: 'X-Robots-Tag', value: 'noindex, follow' }] },
      { source: '/admin', headers: NOINDEX_HEADERS },
      { source: '/admin/:path*', headers: NOINDEX_HEADERS },
      { source: '/api/admin/:path*', headers: NOINDEX_HEADERS },
      { source: '/api/auth/:path*', headers: NOINDEX_HEADERS },
    ];
  },
};

export default config;
