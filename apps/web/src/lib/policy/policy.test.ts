import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockNotFound, mockRedirect, mockForbidden } = vi.hoisted(() => ({
  mockNotFound: vi.fn((): never => {
    throw new Error('NEXT_HTTP_ERROR_FALLBACK;404');
  }),
  mockRedirect: vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  mockForbidden: vi.fn((): never => {
    throw new Error('NEXT_HTTP_ERROR_FALLBACK;403');
  }),
}));

vi.mock('next/navigation', () => ({
  notFound: mockNotFound,
  redirect: mockRedirect,
  forbidden: mockForbidden,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/admin/policies',
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [{ name: 'JSESSIONID', value: 'sess-t19' }] }),
  headers: async () => new Headers(),
}));

import PublicPolicyPage, { generateMetadata as generatePublicPolicyMetadata } from '@/app/[locale]/policies/[type]/page';
import AdminPolicyEditorPage from '@/app/admin/(protected)/policies/[type]/page';
import AdminPolicyPreviewPage from '@/app/admin/(protected)/policies/[type]/preview/page';
import {
  AdminPolicyEditorClient,
  resolvePolicySubmitPageVersion,
} from '@/components/admin/AdminPolicyEditorClient';
import { AdminPolicyListClient } from '@/components/admin/AdminPolicyListClient';
import { AdminPolicyPreviewClient } from '@/components/admin/AdminPolicyPreviewClient';
import { PolicyArticle, PolicyMarkdownContent } from '@/components/policy/PolicyArticle';
import * as serverAuth from '@/lib/admin/serverAuth';
import { ApiError } from '@/lib/api/client';
import { formatMessage, getAdminMessages, getPolicyAdminMessages } from '@/lib/i18n';
import {
  readPolicyAdminUiLocale,
  resetPolicyAdminUiLocaleForTests,
  setPolicyAdminUiLocale,
} from './adminUiLocale';
import { loadPublishedPoliciesSafe, loadPublishedPolicyDetail } from './serverApi';
import {
  extractPolicyToc,
  isSafePolicyHttpsUrl,
  parsePolicyMarkdown,
  validatePolicyFormClient,
} from './markdown';
import type { AdminPolicyDetail, AdminPolicyVersion, PublicPolicyDetail } from './types';

const SAMPLE_PUBLISHED_TERMS: PublicPolicyDetail = {
  type: 'terms',
  locale: 'vi',
  title: 'Điều khoản thử nghiệm',
  bodyMarkdown: [
    '## 1. Giới thiệu',
    'Nội dung thử nghiệm [liên kết mẫu](https://example.org/docs).',
    '',
    '- Mục danh sách một',
    '- Mục danh sách hai',
    '',
    '1. Bước một',
    '2. Bước hai',
  ].join('\n'),
  versionNumber: 2,
  effectiveFrom: '2026-12-21T05:00:00Z',
};

const SAMPLE_ADMIN_VERSION_PUBLISHED: AdminPolicyVersion = {
  id: 10,
  type: 'terms',
  locale: 'vi',
  title: 'Điều khoản thử nghiệm',
  bodyMarkdown: SAMPLE_PUBLISHED_TERMS.bodyMarkdown,
  changeSummary: 'Tóm tắt nội bộ',
  status: 'published',
  versionNumber: 2,
  effectiveFrom: '2026-12-21T05:00:00Z',
  createdBy: 'po-owner',
  publishedBy: 'po-owner',
  publishedAt: '2026-12-21T05:00:00Z',
  createdAt: '2026-12-21T04:50:00Z',
  updatedAt: '2026-12-21T05:00:00Z',
  version: 0,
};

const SAMPLE_ADMIN_VERSION_DRAFT: AdminPolicyVersion = {
  id: 11,
  type: 'terms',
  locale: 'vi',
  title: 'Bản nháp điều khoản thử nghiệm',
  bodyMarkdown: '## 1. Nháp\nĐoạn văn nháp kiểm thử.',
  changeSummary: 'Cập nhật nội bộ bản nháp',
  status: 'draft',
  versionNumber: null,
  effectiveFrom: null,
  createdBy: 'po-owner',
  publishedBy: null,
  publishedAt: null,
  createdAt: '2026-12-21T05:10:00Z',
  updatedAt: '2026-12-21T05:15:00Z',
  version: 0,
};

const SAMPLE_ADMIN_DETAIL: AdminPolicyDetail = {
  type: 'terms',
  locale: 'vi',
  pageVersion: 3,
  published: SAMPLE_ADMIN_VERSION_PUBLISHED,
  draft: SAMPLE_ADMIN_VERSION_DRAFT,
};

beforeEach(() => {
  resetPolicyAdminUiLocaleForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  mockNotFound.mockClear();
  mockRedirect.mockClear();
  mockForbidden.mockClear();
});

describe('T19 markdown parser, URL safety, and FE validation', () => {
  it('parses headings, paragraphs, ordered/unordered lists, and https links with TOC extraction', () => {
    const blocks = parsePolicyMarkdown(SAMPLE_PUBLISHED_TERMS.bodyMarkdown);
    const toc = extractPolicyToc(blocks);
    expect(toc).toEqual([{ id: 'sec-1', level: 2, text: '1. Giới thiệu' }]);
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'paragraph', 'list', 'list']);

    const html = renderToStaticMarkup(
      createElement(PolicyMarkdownContent, { bodyMarkdown: SAMPLE_PUBLISHED_TERMS.bodyMarkdown }),
    );
    expect(html).toContain('<h2 id="sec-1"');
    expect(html).toContain('href="https://example.org/docs"');
    expect(html).toContain('rel="noopener noreferrer nofollow"');
    expect(html).toContain('<ul');
    expect(html).toContain('<ol');
  });

  it('rejects HTML, scripts, images, reference links, and non-https/userInfo URLs at FE validation & renderer', () => {
    const v = getPolicyAdminMessages('vi').validation;

    expect(isSafePolicyHttpsUrl('https://example.org/path?a=1')).toBe(true);
    expect(isSafePolicyHttpsUrl('http://example.org')).toBe(false);
    expect(isSafePolicyHttpsUrl('javascript:alert(1)')).toBe(false);
    expect(isSafePolicyHttpsUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
    expect(isSafePolicyHttpsUrl('https://user:pass@example.org')).toBe(false);

    const htmlErrs = validatePolicyFormClient(
      {
        title: '<b>Tiêu đề</b>',
        bodyMarkdown: 'Đoạn văn <script>alert(1)</script>',
        changeSummary: '<img src=x onerror=alert(1)>',
      },
      v,
    );
    expect(htmlErrs.title).toBe(v.titleUnsafeHtml);
    expect(htmlErrs.bodyMarkdown).toBe(v.bodyUnsafeHtml);
    expect(htmlErrs.changeSummary).toBe(v.summaryUnsafeHtml);

    const unsafeUrlErr = validatePolicyFormClient(
      {
        title: 'Tiêu đề hợp lệ',
        bodyMarkdown: 'Bấm [tại đây](javascript:alert(1))',
        changeSummary: '',
      },
      v,
    );
    expect(unsafeUrlErr.bodyMarkdown).toContain('https://');

    const imgErr = validatePolicyFormClient(
      {
        title: 'Tiêu đề hợp lệ',
        bodyMarkdown: '![ảnh](https://example.org/a.png)',
        changeSummary: '',
      },
      v,
    );
    expect(imgErr.bodyMarkdown).toContain('ảnh Markdown');

    const refLinkErr = validatePolicyFormClient(
      {
        title: 'Tiêu đề hợp lệ',
        bodyMarkdown: '[ref]: https://example.org',
        changeSummary: '',
      },
      v,
    );
    expect(refLinkErr.bodyMarkdown).toContain('tham chiếu');

    // Defense in depth: even if untrusted markdown reached renderer, no HTML/script/javascript: executes
    const renderedUnsafe = renderToStaticMarkup(
      createElement(PolicyMarkdownContent, {
        bodyMarkdown:
          '<script>alert(1)</script>\n\n[xss](javascript:alert(1)) [http](http://evil.example)',
      }),
    );
    expect(renderedUnsafe).not.toContain('<script>');
    expect(renderedUnsafe).not.toContain('<a ');
    expect(renderedUnsafe).not.toContain('href=');
    expect(renderedUnsafe).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('QA02: parses and renders full accepted content beyond 2,000 blocks including trailing paragraph and list', () => {
    const v = getPolicyAdminMessages('vi').validation;
    const headingLines = Array.from({ length: 2005 }, (_, idx) => `# Mục ${idx + 1}`);
    const bodyMarkdown = [
      ...headingLines,
      '',
      'Đoạn văn kết thúc đầy đủ sau mốc hai nghìn khối.',
      '',
      '- Mục danh sách cuối cùng 1',
      '- Mục danh sách cuối cùng 2',
    ].join('\n');

    expect(bodyMarkdown.length).toBeLessThan(50_000);
    expect(
      validatePolicyFormClient(
        {
          title: 'Chính sách dài trên 2000 khối',
          bodyMarkdown,
          changeSummary: '',
        },
        v,
      ),
    ).toEqual({});

    const blocks = parsePolicyMarkdown(bodyMarkdown);
    const toc = extractPolicyToc(blocks);
    expect(blocks).toHaveLength(2007);
    expect(toc).toHaveLength(2005);
    expect(toc.at(-1)).toEqual({ id: 'sec-2005', level: 2, text: 'Mục 2005' });

    const html = renderToStaticMarkup(createElement(PolicyMarkdownContent, { bodyMarkdown }));
    expect(html).toContain('id="sec-2005"');
    expect(html).toContain('Mục 2005');
    expect(html).toContain('Đoạn văn kết thúc đầy đủ sau mốc hai nghìn khối.');
    expect(html).toContain('Mục danh sách cuối cùng 1');
    expect(html).toContain('Mục danh sách cuối cùng 2');
  });
});

describe('T19 public SSR policy pages & true 404/5xx handling', () => {
  it('returns not_found on unknown type or 404 and rethrows 5xx without faking 404/200', async () => {
    await expect(loadPublishedPolicyDetail('content-policy')).resolves.toEqual({ kind: 'not_found' });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ code: 'NOT_FOUND' }), { status: 404 })),
    );
    await expect(loadPublishedPolicyDetail('terms')).resolves.toEqual({ kind: 'not_found' });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ code: 'UPSTREAM_ERROR' }), { status: 503 })),
    );
    await expect(loadPublishedPolicyDetail('terms')).rejects.toBeInstanceOf(ApiError);
    await expect(loadPublishedPoliciesSafe()).resolves.toEqual([]);
  });

  it('renders VI legal content under /vi and /en with VI canonical, no third policy, and no unpublished dead links', async () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://whattocook.example');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/api/public/policies/terms')) {
          return new Response(JSON.stringify(SAMPLE_PUBLISHED_TERMS), { status: 200 });
        }
        if (url.endsWith('/api/public/policies')) {
          return new Response(
            JSON.stringify({
              items: [
                {
                  type: 'terms',
                  title: SAMPLE_PUBLISHED_TERMS.title,
                  versionNumber: 2,
                  effectiveFrom: SAMPLE_PUBLISHED_TERMS.effectiveFrom,
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(null, { status: 404 });
      }),
    );

    const metaEn = await generatePublicPolicyMetadata({
      params: Promise.resolve({ locale: 'en', type: 'terms' }),
    });
    expect(metaEn.alternates?.canonical).toBe('https://whattocook.example/vi/policies/terms');

    const enPageEl = await PublicPolicyPage({
      params: Promise.resolve({ locale: 'en', type: 'terms' }),
    });
    const enHtml = renderToStaticMarkup(enPageEl);
    expect(enHtml).toContain('lang="vi"');
    expect(enHtml).toContain('Điều khoản thử nghiệm');
    expect(enHtml).toContain('Vietnamese only');
    // Privacy is unpublished -> no dead link to privacy; no third policy page
    expect(enHtml).not.toContain('policies/privacy');
    expect(enHtml).not.toMatch(/Content policy|Chính sách nội dung/i);

    await expect(
      PublicPolicyPage({ params: Promise.resolve({ locale: 'vi', type: 'content-policy' }) }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });

  it('omits other-policies card in preview mode and renders only published siblings when both exist', () => {
    const bothHtml = renderToStaticMarkup(
      createElement(PolicyArticle, {
        uiLocale: 'vi',
        type: 'terms',
        title: SAMPLE_PUBLISHED_TERMS.title,
        bodyMarkdown: SAMPLE_PUBLISHED_TERMS.bodyMarkdown,
        versionBadgeText: 'Phiên bản 2',
        effectiveBadgeText: 'Hiệu lực từ 21/12/2026',
        publishedSiblings: [
          {
            type: 'terms',
            title: 'Điều khoản thử nghiệm',
            versionNumber: 2,
            effectiveFrom: '2026-12-21T05:00:00Z',
          },
          {
            type: 'privacy',
            title: 'Quyền riêng tư thử nghiệm',
            versionNumber: 1,
            effectiveFrom: '2026-12-21T05:00:00Z',
          },
        ],
      }),
    );
    expect(bothHtml).toContain('Chính sách khác');
    expect(bothHtml).toContain('href="/vi/policies/privacy"');
    expect(bothHtml).not.toContain('Chính sách nội dung');
  });
});

describe('T19 admin policy UI (VI/EN UI, 2 types only, no restore/scheduled date/EN legal content)', () => {
  it('switches policy admin UI between VI and EN without EN legal content tabs or 3rd policy', () => {
    const listViHtml = renderToStaticMarkup(createElement(AdminPolicyListClient));
    expect(listViHtml).toContain('Chính sách');
    expect(listViHtml).toContain('2 loại chính sách');
    expect(listViHtml).toContain('Đang làm mới…');
    expect(listViHtml).not.toContain('Refreshing…');
    expect(listViHtml).toContain('data-policy-ui-switch="true"');

    setPolicyAdminUiLocale('en');
    expect(readPolicyAdminUiLocale()).toBe('en');
    const listEnHtml = renderToStaticMarkup(
      createElement(AdminPolicyListClient, { initialUiLocale: 'en' }),
    );
    expect(listEnHtml).toContain('Policies');
    expect(listEnHtml).toContain('2 policy types');
    expect(listEnHtml).toContain('Refreshing…');
    expect(listEnHtml).not.toContain('Đang làm mới…');
    expect(listEnHtml).not.toContain('Làm mới');
    expect(listEnHtml).not.toContain('Community guidelines');

    const editorEnHtml = renderToStaticMarkup(
      createElement(AdminPolicyEditorClient, {
        type: 'terms',
        initialDetail: SAMPLE_ADMIN_DETAIL,
        initialUiLocale: 'en',
      }),
    );
    expect(editorEnHtml).toContain('Edit: Terms of Use');
    expect(editorEnHtml).toContain('Title (VI) *');
    expect(editorEnHtml).toContain('Content (VI) *');
    expect(editorEnHtml).toContain('Publish now');
    expect(editorEnHtml).toContain('Save draft');
    expect(editorEnHtml).toContain('Version history');
    expect(editorEnHtml).not.toContain('Title (EN)');
    expect(editorEnHtml).not.toContain('Restore');
    expect(editorEnHtml).not.toContain('Làm mới');
    expect(editorEnHtml).not.toContain('Thử lại');
    expect(editorEnHtml).not.toContain('Hủy');
    expect(editorEnHtml).not.toContain('← Trang trước');
    expect(editorEnHtml).not.toContain('Trang sau →');

    const previewEnHtml = renderToStaticMarkup(
      createElement(AdminPolicyPreviewClient, {
        type: 'terms',
        detail: SAMPLE_ADMIN_DETAIL,
        version: SAMPLE_ADMIN_VERSION_DRAFT,
        initialUiLocale: 'en',
      }),
    );
    expect(previewEnHtml).toContain('Previewing draft');
    expect(previewEnHtml).toContain('Bản nháp điều khoản thử nghiệm');
    expect(previewEnHtml).toContain('href="/admin/policies/terms"');
  });

  it('QA05: provides policy-scoped VI/EN common controls without altering global getAdminMessages()', () => {
    const viPolicy = getPolicyAdminMessages('vi');
    const enPolicy = getPolicyAdminMessages('en');
    const globalAdmin = getAdminMessages();

    expect(viPolicy.common).toEqual({
      refresh: 'Làm mới',
      refreshing: 'Đang làm mới…',
      retry: 'Thử lại',
      cancel: 'Hủy',
      close: 'Đóng',
      closeDialog: 'Đóng hộp thoại',
      prevPage: '← Trang trước',
      nextPage: 'Trang sau →',
      pageSummary: 'Trang {page} / {totalPages} · {total} {unit}',
      sessionExpiredReload: 'Phiên đăng nhập đã hết hạn. Đăng nhập lại rồi bấm Thử lại.',
    });

    expect(enPolicy.common).toEqual({
      refresh: 'Refresh',
      refreshing: 'Refreshing…',
      retry: 'Try again',
      cancel: 'Cancel',
      close: 'Close',
      closeDialog: 'Close dialog',
      prevPage: '← Previous',
      nextPage: 'Next →',
      pageSummary: 'Page {page} / {totalPages} · {total} {unit}',
      sessionExpiredReload: 'Session expired. Sign in again and click Try again.',
    });

    expect(
      formatMessage(viPolicy.common.pageSummary, {
        page: 1,
        totalPages: 2,
        total: 11,
        unit: viPolicy.editor.historyUnit,
      }),
    ).toBe('Trang 1 / 2 · 11 phiên bản');
    expect(
      formatMessage(enPolicy.common.pageSummary, {
        page: 1,
        totalPages: 2,
        total: 11,
        unit: enPolicy.editor.historyUnit,
      }),
    ).toBe('Page 1 / 2 · 11 versions');

    expect(globalAdmin.common.refresh).toBe('Làm mới');
    expect(globalAdmin.common.cancel).toBe('Hủy');
    expect(globalAdmin.common.retry).toBe('Thử lại');
    expect(globalAdmin.common.closeDialog).toBe('Đóng hộp thoại');
  });

  it('enforces auth/type/versionId boundaries on AdminPolicyEditorPage and AdminPolicyPreviewPage', async () => {
    vi.spyOn(serverAuth, 'getServerAdminSession').mockResolvedValue({
      status: 'authenticated',
      user: { username: 'po-owner', roles: ['ROLE_ADMIN'] },
    });

    await expect(
      AdminPolicyEditorPage({ params: Promise.resolve({ type: 'other' }) }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');

    await expect(
      AdminPolicyPreviewPage({
        params: Promise.resolve({ type: 'terms' }),
        searchParams: Promise.resolve({ versionId: 'abc' }),
      }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/api/admin/policies/terms')) {
          return new Response(JSON.stringify(SAMPLE_ADMIN_DETAIL), { status: 200 });
        }
        return new Response(null, { status: 404 });
      }),
    );
    const editorEl = await AdminPolicyEditorPage({
      params: Promise.resolve({ type: 'terms' }),
    });
    const editorHtml = renderToStaticMarkup(editorEl);
    expect(editorHtml).toContain('Soạn: Điều khoản sử dụng');
    expect(editorHtml).toContain('Bản nháp điều khoản thử nghiệm');
  });

  it('QA01: retains persisted basePageVersion instead of upgrading to server pageVersion', () => {
    expect(
      resolvePolicySubmitPageVersion(
        {
          type: 'terms',
          basePageVersion: 2,
          values: {
            title: 'Bản nháp cũ',
            bodyMarkdown: 'Nội dung cũ',
            changeSummary: '',
          },
        },
        3,
      ),
    ).toBe(2);

    expect(
      resolvePolicySubmitPageVersion(
        {
          type: 'terms',
          basePageVersion: 0,
          values: {
            title: 'Bản nháp v0',
            bodyMarkdown: 'Nội dung v0',
            changeSummary: '',
          },
        },
        2,
      ),
    ).toBe(0);

    expect(resolvePolicySubmitPageVersion(null, 5)).toBe(5);
  });

  it('QA03: throws on upstream policy/version errors in AdminPolicyEditorPage and AdminPolicyPreviewPage so error boundary returns 500', async () => {
    vi.spyOn(serverAuth, 'getServerAdminSession').mockResolvedValue({
      status: 'authenticated',
      user: { username: 'po-owner', roles: ['ROLE_ADMIN'] },
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ code: 'INTERNAL_ERROR' }), { status: 500 })),
    );

    await expect(
      AdminPolicyEditorPage({ params: Promise.resolve({ type: 'terms' }) }),
    ).rejects.toThrow('ADMIN_POLICY_UPSTREAM_ERROR');

    await expect(
      AdminPolicyPreviewPage({ params: Promise.resolve({ type: 'terms' }) }),
    ).rejects.toThrow('ADMIN_POLICY_UPSTREAM_ERROR');

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/api/admin/policies/terms')) {
          return new Response(JSON.stringify(SAMPLE_ADMIN_DETAIL), { status: 200 });
        }
        if (url.endsWith('/api/admin/policies/terms/versions/10')) {
          return new Response(JSON.stringify({ code: 'INTERNAL_ERROR' }), { status: 503 });
        }
        return new Response(null, { status: 404 });
      }),
    );

    await expect(
      AdminPolicyPreviewPage({
        params: Promise.resolve({ type: 'terms' }),
        searchParams: Promise.resolve({ versionId: '10' }),
      }),
    ).rejects.toThrow('ADMIN_POLICY_VERSION_UPSTREAM_ERROR');

    await expect(
      AdminPolicyPreviewPage({
        params: Promise.resolve({ type: 'terms' }),
        searchParams: Promise.resolve({ versionId: '999' }),
      }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });
});
