import type { NextConfig } from 'next';

const NOINDEX_HEADERS = [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }];

const config: NextConfig = {
  // Q11: mặc định VI
  async redirects() {
    return [{ source: '/', destination: '/vi', permanent: false }];
  },
  async headers() {
    return [
      { source: '/admin', headers: NOINDEX_HEADERS },
      { source: '/admin/:path*', headers: NOINDEX_HEADERS },
      { source: '/api/admin/:path*', headers: NOINDEX_HEADERS },
      { source: '/api/auth/:path*', headers: NOINDEX_HEADERS },
    ];
  },
};

export default config;
