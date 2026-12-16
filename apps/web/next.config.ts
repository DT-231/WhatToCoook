import type { NextConfig } from 'next';

const config: NextConfig = {
  // Q11: mặc định VI
  async redirects() {
    return [{ source: '/', destination: '/vi', permanent: false }];
  },
};

export default config;
