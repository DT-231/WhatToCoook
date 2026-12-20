import type { MetadataRoute } from 'next';
import { buildAbsoluteUrl } from '@/lib/seo/siteUrl';

export const dynamic = 'force-dynamic';

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/admin', '/api', '/*/results'],
    },
    sitemap: buildAbsoluteUrl('/sitemap.xml'),
  };
}
