import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/lib/i18n';
import type { PublicRecipeDetail } from '@/lib/recipe/detail';

let mockLocaleParam = 'vi';
const mockRouterRefresh = vi.fn();

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_HTTP_ERROR_FALLBACK;404');
  },
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: mockRouterRefresh,
  }),
  useParams: () => ({ locale: mockLocaleParam }),
}));

vi.mock('next/root-params', () => ({
  locale: async () => mockLocaleParam,
}));

vi.mock('next/font/google', () => ({
  Be_Vietnam_Pro: () => ({ variable: '--f-body' }),
  JetBrains_Mono: () => ({ variable: '--f-mono' }),
}));

import AdminError from '@/app/admin/error';
import AdminProtectedError from '@/app/admin/(protected)/error';
import AdminRecipeNotFound from '@/app/admin/(protected)/recipes/[id]/not-found';
import AdminReviewNotFound from '@/app/admin/(protected)/review/[id]/not-found';
import LocaleError from '@/app/[locale]/error';
import LocaleNotFound, { generateMetadata as generateLocaleNotFoundMetadata } from '@/app/[locale]/not-found';
import { generateMetadata as generateHomeMetadata } from '@/app/[locale]/page';
import robots, { dynamic as robotsDynamic } from '@/app/robots';
import sitemap, { dynamic as sitemapDynamic } from '@/app/sitemap';
import { AdminForbiddenView } from '@/components/admin/AdminForbiddenView';
import {
  DEFAULT_SITE_URL,
  buildAbsoluteUrl,
  buildCanonicalRecipeUrl,
  buildHomeAlternates,
  getSiteUrl,
} from './siteUrl';

const SAMPLE_VI_RECIPE: PublicRecipeDetail = {
  id: 'canh-ca-chua-trung',
  title: 'Canh cà chua trứng',
  language: 'vi',
  servings: 2,
  cuisine: { id: 'vietnamese', name: { vi: 'Việt', en: 'Vietnamese' } },
  ingredients: [
    {
      position: 1,
      ingredient: { id: 'tomato', name: { vi: 'Cà chua', en: 'Tomato' } },
      amountText: '2',
      unit: { id: 'piece', name: { vi: 'quả', en: 'piece' } },
      role: 'main',
      optional: false,
    },
  ],
  steps: [{ position: 1, content: 'Nấu chín.' }],
  source: null,
  updatedAt: '2026-12-19T08:30:00Z',
};

const SAMPLE_EN_RECIPE: PublicRecipeDetail = {
  ...SAMPLE_VI_RECIPE,
  id: 'garlic-egg-rice',
  title: 'Garlic Egg Fried Rice',
  language: 'en',
  updatedAt: '2026-12-20T09:15:00Z',
};

afterEach(() => {
  mockLocaleParam = 'vi';
  mockRouterRefresh.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('SEO siteUrl, canonical, and hreflang helpers', () => {
  it('normalizes NEXT_PUBLIC_SITE_URL, builds absolute URLs, home hreflang alternates, and content-locale canonicals', () => {
    expect(getSiteUrl()).toBe(DEFAULT_SITE_URL);

    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://whattocook.example/nested/ignored/');
    expect(getSiteUrl()).toBe('https://whattocook.example');
    expect(buildAbsoluteUrl('/vi/recipes/pho')).toBe('https://whattocook.example/vi/recipes/pho');
    expect(buildHomeAlternates()).toEqual({
      vi: 'https://whattocook.example/vi',
      en: 'https://whattocook.example/en',
      'x-default': 'https://whattocook.example/vi',
    });
    expect(buildCanonicalRecipeUrl({ id: 'pho bo', language: 'vi' })).toBe(
      'https://whattocook.example/vi/recipes/pho%20bo',
    );
    expect(buildCanonicalRecipeUrl({ id: 'toast', language: 'en' })).toBe(
      'https://whattocook.example/en/recipes/toast',
    );

    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'javascript:alert(1)');
    expect(getSiteUrl()).toBe(DEFAULT_SITE_URL);

    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'not-a-url');
    expect(getSiteUrl()).toBe(DEFAULT_SITE_URL);
  });

  it('emits absolute canonical + vi/en/x-default hreflang for home metadata and noindex for unsupported locale', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://whattocook.example');

    const metaVi = await generateHomeMetadata({ params: Promise.resolve({ locale: 'vi' }) });
    expect(metaVi).toEqual({
      alternates: {
        canonical: 'https://whattocook.example/vi',
        languages: {
          vi: 'https://whattocook.example/vi',
          en: 'https://whattocook.example/en',
          'x-default': 'https://whattocook.example/vi',
        },
      },
    });

    const metaEn = await generateHomeMetadata({ params: Promise.resolve({ locale: 'en' }) });
    expect(metaEn).toEqual({
      alternates: {
        canonical: 'https://whattocook.example/en',
        languages: {
          vi: 'https://whattocook.example/vi',
          en: 'https://whattocook.example/en',
          'x-default': 'https://whattocook.example/vi',
        },
      },
    });

    const metaUnknown = await generateHomeMetadata({ params: Promise.resolve({ locale: 'fr' }) });
    expect(metaUnknown.robots).toEqual({ index: false, follow: false });
  });
});

describe('robots.ts and dynamic sitemap.ts', () => {
  it('configures robots.txt rules to allow / and disallow /admin, /api, /*/results with absolute sitemap URL', () => {
    expect(robotsDynamic).toBe('force-dynamic');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://whattocook.example');
    expect(robots()).toEqual({
      rules: {
        userAgent: '*',
        allow: '/',
        disallow: ['/admin', '/api', '/*/results'],
      },
      sitemap: 'https://whattocook.example/sitemap.xml',
    });
  });

  it('builds dynamic uncached sitemap from ID-only API + detail language/updatedAt and skips 404 race only', async () => {
    expect(sitemapDynamic).toBe('force-dynamic');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://whattocook.example');

    const calls: Array<{ url: string; cache?: RequestCache }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, cache: init?.cache });
        if (url.endsWith('/api/public/recipes/ids')) {
          return new Response(
            JSON.stringify([
              { id: 'canh-ca-chua-trung' },
              { id: 'withdrawn-during-race' },
              { id: 'garlic-egg-rice' },
              { id: 'canh-ca-chua-trung' },
            ]),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/public/recipes/canh-ca-chua-trung')) {
          return new Response(JSON.stringify(SAMPLE_VI_RECIPE), { status: 200 });
        }
        if (url.endsWith('/api/public/recipes/withdrawn-during-race')) {
          return new Response(JSON.stringify({ status: 404, code: 'NOT_FOUND' }), { status: 404 });
        }
        if (url.endsWith('/api/public/recipes/garlic-egg-rice')) {
          return new Response(JSON.stringify(SAMPLE_EN_RECIPE), { status: 200 });
        }
        return new Response('Unexpected', { status: 500 });
      }),
    );

    const entries = await sitemap();
    expect(calls.every((c) => c.cache === 'no-store')).toBe(true);
    expect(calls.filter((c) => c.url.endsWith('/canh-ca-chua-trung'))).toHaveLength(1);
    expect(entries).toEqual([
      {
        url: 'https://whattocook.example/vi',
        alternates: {
          languages: {
            vi: 'https://whattocook.example/vi',
            en: 'https://whattocook.example/en',
            'x-default': 'https://whattocook.example/vi',
          },
        },
      },
      {
        url: 'https://whattocook.example/en',
        alternates: {
          languages: {
            vi: 'https://whattocook.example/vi',
            en: 'https://whattocook.example/en',
            'x-default': 'https://whattocook.example/vi',
          },
        },
      },
      {
        url: 'https://whattocook.example/vi/recipes/canh-ca-chua-trung',
        lastModified: new Date('2026-12-19T08:30:00Z'),
      },
      {
        url: 'https://whattocook.example/en/recipes/garlic-egg-rice',
        lastModified: new Date('2026-12-20T09:15:00Z'),
      },
    ]);
  });

  it('throws on upstream 5xx, network failure, or malformed payloads instead of returning an empty 200 sitemap', async () => {
    // 1. /ids returns 503
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Unavailable', { status: 503 })),
    );
    await expect(sitemap()).rejects.toMatchObject({ status: 503 });

    // 2. /ids returns malformed payload (missing id or reserved segment)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify([{ id: 'ids' }]), { status: 200 })),
    );
    await expect(sitemap()).rejects.toThrow('INVALID_SITEMAP_RECIPE_ID');

    // 3. /ids ok, detail returns 500 -> must throw, never skip as 404
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/api/public/recipes/ids')) {
          return new Response(JSON.stringify([{ id: 'canh-ca-chua-trung' }]), { status: 200 });
        }
        return new Response('Upstream error', { status: 500 });
      }),
    );
    await expect(sitemap()).rejects.toMatchObject({ status: 500 });

    // 4. Detail missing updatedAt -> must throw
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/api/public/recipes/ids')) {
          return new Response(JSON.stringify([{ id: 'canh-ca-chua-trung' }]), { status: 200 });
        }
        return new Response(
          JSON.stringify({ ...SAMPLE_VI_RECIPE, updatedAt: '' }),
          { status: 200 },
        );
      }),
    );
    await expect(sitemap()).rejects.toThrow('INVALID_SITEMAP_RECIPE_DETAIL');
  });
});

describe('Common 404 / 403 / temporary error template reuse', () => {
  it('renders 404 (MSG-04), 403, and temporary (MSG-03) via the same ErrorPageTemplate without rounded-[', async () => {
    mockLocaleParam = 'vi';
    const notFoundMeta = await generateLocaleNotFoundMetadata();
    expect(notFoundMeta.robots).toEqual({ index: false, follow: false });

    const html404 = renderToStaticMarkup(await LocaleNotFound());
    expect(html404).toContain('data-error-template="true"');
    expect(html404).toContain('data-error-kind="404"');
    expect(html404).toContain('>?<');
    expect(html404).toContain(getMessages('vi').msg.m04);
    expect(html404).toContain('href="/vi"');
    expect(html404).toContain('href="/vi/results"');
    expect(html404).not.toContain('rounded-[');

    mockLocaleParam = 'en';
    const html404En = renderToStaticMarkup(await LocaleNotFound());
    expect(html404En).toContain(getMessages('en').msg.m04);
    expect(html404En).toContain('href="/en"');

    const html403 = renderToStaticMarkup(
      createElement(AdminForbiddenView, { username: 'guest@whattocook.vn' }),
    );
    expect(html403).toContain('data-error-template="true"');
    expect(html403).toContain('data-error-kind="403"');
    expect(html403).toContain('>!<');
    expect(html403).toContain('Không có quyền quản trị');
    expect(html403).toContain('guest@whattocook.vn');
    expect(html403).toContain('href="/vi"');
    expect(html403).not.toContain('rounded-[');

    const resetSpy = vi.fn();
    mockLocaleParam = 'vi';
    const htmlTemp = renderToStaticMarkup(
      createElement(LocaleError, { error: new Error('503'), reset: resetSpy }),
    );
    expect(htmlTemp).toContain('data-error-template="true"');
    expect(htmlTemp).toContain('data-error-kind="temporary"');
    expect(htmlTemp).toContain('>!<');
    expect(htmlTemp).toContain(getMessages('vi').msg.m03);
    expect(htmlTemp).toContain(getMessages('vi').common.retry);

    const htmlAdminTemp = renderToStaticMarkup(
      createElement(AdminError, { error: new Error('500'), reset: resetSpy }),
    );
    expect(htmlAdminTemp).toContain('data-error-template="true"');
    expect(htmlAdminTemp).toContain('data-error-kind="temporary"');
    expect(htmlAdminTemp).toContain('href="/vi"');

    const htmlAdminProtectedTemp = renderToStaticMarkup(
      createElement(AdminProtectedError, { error: new Error('500'), reset: resetSpy }),
    );
    expect(htmlAdminProtectedTemp).toContain('data-error-template="true"');
    expect(htmlAdminProtectedTemp).toContain('data-error-kind="temporary"');
    expect(htmlAdminProtectedTemp).toContain('href="/admin"');

    const htmlAdminRecipe404 = renderToStaticMarkup(createElement(AdminRecipeNotFound));
    expect(htmlAdminRecipe404).toContain('data-error-kind="404"');
    expect(htmlAdminRecipe404).toContain('href="/admin/recipes"');

    const htmlAdminReview404 = renderToStaticMarkup(createElement(AdminReviewNotFound));
    expect(htmlAdminReview404).toContain('data-error-kind="404"');
    expect(htmlAdminReview404).toContain('href="/admin/review"');
  });
});
