import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemberSessionProvider } from '@/components/member/MemberSessionProvider';
import {
  classifyMemberPostFetchError,
  MemberPostDetailView,
} from '@/components/posts/MemberPostDetailClient';
import { PostDetailView } from '@/components/posts/PostDetailView';
import { PostVideoBlock } from '@/components/posts/PostVideoBlock';
import { resolveEditPostLoadDecision } from '@/components/posts/PostEditorClient';
import { resolveVisibilityRadioMove, VisibilitySelector } from '@/components/posts/PostUiParts';
import { getMessages } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { MemberApiError } from '@/lib/member/client';
import { createMemberPost, extractConflictLatestPost, getMemberPost, listMyPosts, updateMemberPost } from './client';
import type { MemberPostDto } from './types';
import {
  buildPostRecipeInput,
  buildPostVideoEmbedUrl,
  createEmptyPostEditorFields,
  hasEnteredRecipeContent,
  isPositivePostId,
  isValidMemberPostDto,
  isValidPostVideoDto,
  isValidPublicPostDto,
  parsePostVideoUrlPreview,
  postEditorFieldsFromMemberPost,
  validatePostEditorFields,
} from './validation';

let mockCookieMap = new Map<string, string>();

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_HTTP_ERROR_FALLBACK;404');
  },
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT;${url}`);
  },
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => '/vi/posts/1',
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const v = mockCookieMap.get(name);
      return v !== undefined ? { name, value: v } : undefined;
    },
  }),
}));

import PostDetailPage, { generateMetadata as generatePostMetadata } from '@/app/[locale]/posts/[id]/page';

const TEST_CATALOG: PublicCatalog = {
  ingredients: [
    { id: 'trung-ga', name: { vi: 'Trứng gà', en: 'Chicken eggs' }, aliases: ['egg'], defaultAvailable: false },
    { id: 'ca-chua', name: { vi: 'Cà chua', en: 'Tomato' }, aliases: ['tomato'], defaultAvailable: false },
  ],
  units: [
    { id: 'qua', name: { vi: 'quả', en: 'pcs' } },
  ],
  cuisines: [
    { id: 'viet', name: { vi: 'Món Việt', en: 'Vietnamese' } },
  ],
};

afterEach(() => {
  mockCookieMap = new Map();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('posts validation and helpers', () => {
  it('validates positive post IDs strictly', () => {
    expect(isPositivePostId('1')).toBe(true);
    expect(isPositivePostId('9223372036854775807')).toBe(true);
    expect(isPositivePostId('0')).toBe(false);
    expect(isPositivePostId('-1')).toBe(false);
    expect(isPositivePostId('01')).toBe(false);
    expect(isPositivePostId('abc')).toBe(false);
    expect(isPositivePostId('9223372036854775808')).toBe(false);
    expect(isPositivePostId('../1')).toBe(false);
  });

  it('validates plain and recipe posts, catches uncommitted ingredient text and invalid servings without downgrading recipe', () => {
    const empty = createEmptyPostEditorFields('vi', 'viet');
    expect(hasEnteredRecipeContent(empty)).toBe(false);

    const plainErrors = validatePostEditorFields(empty, 'vi', TEST_CATALOG);
    expect(plainErrors.map((e) => e.field)).toEqual(['body']);

    const validPlain = { ...empty, body: 'Hôm nay nấu canh cà chua!' };
    expect(validatePostEditorFields(validPlain, 'vi', TEST_CATALOG)).toEqual([]);
    expect(buildPostRecipeInput(validPlain)).toBeNull();

    const invalidRecipe = {
      ...validPlain,
      recipeEnabled: true,
      recipeTitle: '   ',
      servings: '0',
      ingredients: [
        {
          rowKey: 'r1',
          ingredientId: '',
          ingredientName: '',
          uncommittedText: true,
          amountText: '',
          unitId: 'unknown-unit',
          role: 'main' as const,
          optional: false,
        },
      ],
      steps: [{ rowKey: 's1', content: '' }],
    };
    expect(hasEnteredRecipeContent(invalidRecipe)).toBe(true);
    const recipeErrors = validatePostEditorFields(invalidRecipe, 'vi', TEST_CATALOG);
    expect(recipeErrors.map((e) => e.field)).toEqual([
      'recipe.title',
      'recipe.servings',
      'recipe.ingredients[0].ingredientId',
      'recipe.ingredients[0].amountText',
      'recipe.ingredients[0].unitId',
      'recipe.steps[0]',
    ]);
  });

  it('hydrates edit fields cleanly from MemberPostDto', () => {
    const post: MemberPostDto = {
      id: 7,
      isAuthor: true,
      authorId: 101,
      authorDisplayName: 'Linh',
      body: 'Bữa tối nhanh gọn',
      visibility: 'friends',
      status: 'published',
      hiddenNotice: null,
      recipe: {
        id: 'canh-trung-abc123',
        title: 'Canh trứng',
        language: 'vi',
        servings: 2,
        cuisine: { id: 'viet', name: { vi: 'Món Việt', en: 'Vietnamese' } },
        ingredients: [
          {
            position: 0,
            ingredient: { id: 'trung-ga', name: { vi: 'Trứng gà', en: 'Chicken eggs' } },
            amountText: '2',
            unit: { id: 'qua', name: { vi: 'quả', en: 'pcs' } },
            role: 'main',
            optional: false,
          },
        ],
        steps: [{ position: 0, content: 'Đánh trứng rồi nấu sôi.' }],
        source: null,
        updatedAt: '2026-12-23T08:00:00Z',
      },
      video: {
        provider: 'youtube',
        videoId: 'dQw4w9WgXcQ',
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        embeddable: true,
      },
      version: 3,
      createdAt: '2026-12-23T07:00:00Z',
      updatedAt: '2026-12-23T08:00:00Z',
    };
    const fields = postEditorFieldsFromMemberPost(post, 'vi', 'viet');
    expect(fields.recipeEnabled).toBe(true);
    expect(fields.visibility).toBe('friends');
    expect(fields.videoUrl).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(fields.ingredients[0]?.ingredientId).toBe('trung-ga');
    expect(fields.steps[0]?.content).toBe('Đánh trứng rồi nấu sôi.');
  });
});

describe('PostDetailView plain-text XSS safety', () => {
  it('renders scripts, img onerror, markdown, and javascript: URLs strictly as literal plain text', () => {
    const m = getMessages('vi');
    const maliciousBody =
      'Thử <script>alert("xss")</script> và <img src=x onerror=alert(1)> cùng **markdown** và [bấm](javascript:alert(2))';

    const html = renderToStaticMarkup(
      createElement(
        MemberSessionProvider,
        { initialMember: null },
        createElement(PostDetailView, {
          locale: 'vi',
          m,
          postId: 10,
          authorId: 101,
          authorDisplayName: 'Linh <script>x</script>',
          body: maliciousBody,
          visibility: 'public',
          createdAt: '2026-12-23T09:00:00Z',
          recipe: null,
          backHref: '/vi',
          backLabel: m.posts.detail.backToHome,
        }),
      ),
    );

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('javascript:alert(2)');
  });
});

describe('PostDetailPage SSR privacy, noindex, and uniform 404', () => {
  it('returns SEO metadata for public posts and never leaks non-public posts in metadata or SSR HTML', async () => {
    vi.stubEnv('API_BASE_URL', 'http://127.0.0.1:18080');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://whattocook.example');

    const privateSecret = 'SECRET_PRIVATE_BODY_DO_NOT_LEAK_IN_SSR';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/api/public/posts/1')) {
          return new Response(
            JSON.stringify({
              id: 1,
              authorId: 101,
              authorDisplayName: 'Linh',
              body: 'Công khai mọi người xem',
              visibility: 'public',
              recipe: null,
              video: null,
              createdAt: '2026-12-23T09:00:00Z',
              updatedAt: '2026-12-23T09:00:00Z',
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/public/posts/2') || url.endsWith('/api/public/posts/999')) {
          return new Response(JSON.stringify({ status: 404, code: 'NOT_FOUND' }), { status: 404 });
        }
        if (url.endsWith('/api/member/posts/2')) {
          return new Response(
            JSON.stringify({
              id: 2,
              isAuthor: true,
              authorId: 101,
              authorDisplayName: 'Linh',
              body: privateSecret,
              visibility: 'private',
              status: 'published',
              hiddenNotice: null,
              recipe: null,
              video: {
                provider: 'youtube',
                videoId: 'SECRETVID11',
                sourceUrl: 'https://www.youtube.com/watch?v=SECRETVID11',
                embeddable: true,
              },
              version: 0,
              createdAt: '2026-12-23T09:00:00Z',
              updatedAt: '2026-12-23T09:00:00Z',
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ status: 404, code: 'NOT_FOUND' }), { status: 404 });
      }),
    );

    // 1. Public post -> canonical + indexable + SSR content
    const publicMeta = await generatePostMetadata({
      params: Promise.resolve({ locale: 'vi', id: '1' }),
    });
    expect(publicMeta.alternates?.canonical).toBe('https://whattocook.example/vi/posts/1');
    expect(publicMeta.robots).toBeUndefined();

    // 2. Non-public post even with member cookie -> metadata is noindex and has zero secret or video
    mockCookieMap.set('WTC_MEMBER_SESSION', 'valid-member-cookie');
    const privateMeta = await generatePostMetadata({
      params: Promise.resolve({ locale: 'vi', id: '2' }),
    });
    expect(privateMeta.robots).toEqual({ index: false, follow: false });
    expect(JSON.stringify(privateMeta)).not.toContain(privateSecret);
    expect(JSON.stringify(privateMeta)).not.toContain('SECRETVID11');

    // 3. Authorized member SSR renders client shell WITHOUT leaking private body or video in SSR HTML
    const privateElement = await PostDetailPage({
      params: Promise.resolve({ locale: 'vi', id: '2' }),
    });
    const privateSsrHtml = renderToStaticMarkup(privateElement);
    expect(privateSsrHtml).not.toContain(privateSecret);
    expect(privateSsrHtml).not.toContain('SECRETVID11');

    // 4. Unauthorized / guest or nonexistent ID -> both throw identical 404 notFound()
    mockCookieMap.clear();
    await expect(
      PostDetailPage({ params: Promise.resolve({ locale: 'vi', id: '2' }) }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
    await expect(
      PostDetailPage({ params: Promise.resolve({ locale: 'vi', id: '999' }) }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });
});

describe('posts client CSRF and 409 latest extraction', () => {
  it('sends X-MEMBER-XSRF-TOKEN on create and extracts latest DTO on 409 STALE_VERSION', async () => {
    const calls: Array<{ url: string; method: string; csrf: string | null }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        calls.push({ url, method: init?.method ?? 'GET', csrf: headers.get('x-member-xsrf-token') });
        if (url === '/api/member/csrf') {
          return new Response(
            JSON.stringify({ headerName: 'X-MEMBER-XSRF-TOKEN', token: 'csrf-tok-1' }),
            { status: 200 },
          );
        }
        if (url === '/api/member/posts' && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              id: 55,
              isAuthor: true,
              authorId: 101,
              authorDisplayName: 'Linh',
              body: 'Bài mới',
              visibility: 'public',
              status: 'published',
              hiddenNotice: null,
              recipe: null,
              video: null,
              version: 0,
              createdAt: '2026-12-23T09:00:00Z',
              updatedAt: '2026-12-23T09:00:00Z',
            }),
            { status: 201 },
          );
        }
        if (url === '/api/member/posts/55' && init?.method === 'PUT') {
          return new Response(
            JSON.stringify({
              status: 409,
              code: 'STALE_VERSION',
              detail: 'Dữ liệu đã thay đổi.',
              latest: {
                id: 55,
                isAuthor: true,
                authorId: 101,
                authorDisplayName: 'Linh',
                body: 'Bản mới từ tab khác',
                visibility: 'friends',
                status: 'published',
                hiddenNotice: null,
                recipe: null,
                video: null,
                version: 2,
                createdAt: '2026-12-23T09:00:00Z',
                updatedAt: '2026-12-23T09:05:00Z',
              },
            }),
            { status: 409 },
          );
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const created = await createMemberPost(
      { body: 'Bài mới', visibility: 'public', recipe: null },
      'vi',
    );
    expect(created.id).toBe(55);
    expect(calls.some((c) => c.url === '/api/member/posts' && c.csrf === 'csrf-tok-1')).toBe(true);

    try {
      await updateMemberPost(
        55,
        { body: 'Sửa cũ', visibility: 'public', recipe: null, removeRecipe: false, version: 0 },
        'vi',
      );
      expect.unreachable('Should throw 409');
    } catch (err) {
      expect(err).toBeInstanceOf(MemberApiError);
      const latest = extractConflictLatestPost(err);
      expect(latest?.version).toBe(2);
      expect(latest?.body).toBe('Bản mới từ tab khác');
    }
  });
});

describe('QA01 MemberPostDetailView error vs 404 separation', () => {
  it('renders temporary MSG-03 + Retry on network/5xx error and 404 only on real 404', () => {
    const m = getMessages('vi');

    const netOutcome = classifyMemberPostFetchError(new TypeError('Failed to fetch'), 'vi');
    expect(netOutcome.kind).toBe('error');
    const netHtml = renderToStaticMarkup(
      createElement(MemberPostDetailView, {
        locale: 'vi',
        m,
        state: netOutcome.kind === 'error' ? { kind: 'error', message: netOutcome.message } : { kind: 'not_found' },
        onRetry: () => {},
        onOwnerUpdated: () => {},
      }),
    );
    expect(netHtml).toContain('data-error-kind="temporary"');
    expect(netHtml).toContain(m.msg.m03);
    expect(netHtml).toContain(m.common.retry);
    expect(netHtml).not.toContain('data-post-not-found="true"');
    expect(netHtml).not.toContain(m.msg.m04);

    const serverOutcome = classifyMemberPostFetchError(
      new MemberApiError(503, 'SERVICE_UNAVAILABLE', 'Upstream down'),
      'vi',
    );
    expect(serverOutcome.kind).toBe('error');

    const unauthOutcome = classifyMemberPostFetchError(
      new MemberApiError(401, 'UNAUTHORIZED', 'Expired'),
      'vi',
    );
    expect(unauthOutcome.kind).toBe('unauthorized');

    const notFoundOutcome = classifyMemberPostFetchError(
      new MemberApiError(404, 'NOT_FOUND', 'Missing'),
      'vi',
    );
    expect(notFoundOutcome.kind).toBe('not_found');
    const notFoundHtml = renderToStaticMarkup(
      createElement(MemberPostDetailView, {
        locale: 'vi',
        m,
        state: { kind: 'not_found' },
        onRetry: () => {},
        onOwnerUpdated: () => {},
      }),
    );
    expect(notFoundHtml).toContain('data-error-kind="404"');
    expect(notFoundHtml).toContain('data-post-not-found="true"');
    expect(notFoundHtml).toContain(m.msg.m04);
  });
});

describe('QA03 VisibilitySelector radiogroup roving tabindex and keyboard move', () => {
  it('sets tabIndex=0 only on active radio and handles Arrow/Home/End keys', () => {
    const m = getMessages('vi');
    const html = renderToStaticMarkup(
      createElement(VisibilitySelector, {
        value: 'friends',
        onChange: () => {},
        m,
      }),
    );
    expect(html).toContain('data-visibility-option="public"');
    expect(html).toMatch(/tabIndex="-1"[^>]*data-visibility-option="public"/i);
    expect(html).toMatch(/aria-checked="true"[^>]*tabIndex="0"[^>]*data-visibility-option="friends"/i);
    expect(html).toMatch(/tabIndex="-1"[^>]*data-visibility-option="private"/i);

    expect(resolveVisibilityRadioMove('ArrowRight', 0, 3)).toBe(1);
    expect(resolveVisibilityRadioMove('ArrowDown', 1, 3)).toBe(2);
    expect(resolveVisibilityRadioMove('ArrowRight', 2, 3)).toBe(0);
    expect(resolveVisibilityRadioMove('ArrowLeft', 0, 3)).toBe(2);
    expect(resolveVisibilityRadioMove('ArrowUp', 2, 3)).toBe(1);
    expect(resolveVisibilityRadioMove('Home', 2, 3)).toBe(0);
    expect(resolveVisibilityRadioMove('End', 0, 3)).toBe(2);
    expect(resolveVisibilityRadioMove('Tab', 0, 3)).toBeNull();
  });
});

describe('Trust boundary malformed post DTO rejection', () => {
  const validMemberBase: MemberPostDto = {
    id: 12,
    isAuthor: true,
    authorId: 101,
    authorDisplayName: 'Linh',
    body: 'Nội dung hợp lệ',
    visibility: 'public',
    status: 'published',
    hiddenNotice: null,
    recipe: null,
    video: null,
    version: 0,
    createdAt: '2026-12-23T09:00:00Z',
    updatedAt: '2026-12-23T09:00:00Z',
  };

  it('rejects editable posts missing version, invalid status, or malformed recipe instead of falling back to 0', async () => {
    expect(isValidMemberPostDto(validMemberBase)).toBe(true);
    expect(isValidMemberPostDto({ ...validMemberBase, isAuthor: false, version: null })).toBe(true);

    // Editable post missing version or non-integer/negative version -> rejected
    expect(isValidMemberPostDto({ ...validMemberBase, version: null })).toBe(false);
    expect(isValidMemberPostDto({ ...validMemberBase, version: undefined })).toBe(false);
    expect(isValidMemberPostDto({ ...validMemberBase, version: -1 })).toBe(false);
    expect(isValidMemberPostDto({ ...validMemberBase, version: 1.5 })).toBe(false);
    expect(isValidMemberPostDto({ ...validMemberBase, version: '0' })).toBe(false);
    expect(isValidMemberPostDto({ ...validMemberBase, isAuthor: false, version: undefined })).toBe(false);

    // Invalid status or recipe shape -> rejected
    expect(isValidMemberPostDto({ ...validMemberBase, status: 'archived' })).toBe(false);
    expect(isValidMemberPostDto({ ...validMemberBase, status: 123 })).toBe(false);
    expect(isValidMemberPostDto({ ...validMemberBase, recipe: undefined })).toBe(false);
    expect(isValidMemberPostDto({ ...validMemberBase, recipe: 'bad-recipe' })).toBe(false);
    expect(isValidMemberPostDto({ ...validMemberBase, recipe: { title: 'Missing fields' } })).toBe(false);
    expect(isValidMemberPostDto({ ...validMemberBase, video: undefined })).toBe(false);
    expect(
      isValidMemberPostDto({
        ...validMemberBase,
        video: { provider: 'evil', videoId: '1', sourceUrl: 'https://evil.com', embeddable: true },
      }),
    ).toBe(false);

    expect(
      isValidPublicPostDto({
        id: 1,
        authorId: 101,
        authorDisplayName: 'Linh',
        body: 'Công khai',
        visibility: 'public',
        recipe: 'bad-recipe',
        video: null,
        createdAt: '2026-12-23T09:00:00Z',
        updatedAt: '2026-12-23T09:00:00Z',
      }),
    ).toBe(false);
    expect(
      isValidPublicPostDto({
        id: 1,
        authorDisplayName: 'Linh',
        body: 'Công khai',
        visibility: 'public',
        recipe: null,
        video: null,
        createdAt: '2026-12-23T09:00:00Z',
        updatedAt: '2026-12-23T09:00:00Z',
      }),
    ).toBe(false);
    expect(isValidMemberPostDto({ ...validMemberBase, authorId: 0 })).toBe(false);
    expect(
      isValidPublicPostDto({
        id: 1,
        authorId: 101,
        authorDisplayName: 'Linh',
        body: 'Công khai',
        visibility: 'public',
        recipe: undefined,
        video: null,
        createdAt: '2026-12-23T09:00:00Z',
        updatedAt: '2026-12-23T09:00:00Z',
      }),
    ).toBe(false);

    // Editor load decision never falls back to 0 if version is null/missing
    expect(resolveEditPostLoadDecision({ ...validMemberBase, version: null })).toEqual({ kind: 'error' });
    expect(resolveEditPostLoadDecision({ ...validMemberBase, version: 3 })).toEqual({
      kind: 'ready',
      version: 3,
    });

    // Client fetchers throw 502 INVALID_RESPONSE on malformed payloads
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url === '/api/member/posts/12') {
          return new Response(JSON.stringify({ ...validMemberBase, version: null }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            items: [{ ...validMemberBase, status: 'bogus-status' }],
            nextCursor: null,
            hasMore: false,
          }),
          { status: 200 },
        );
      }),
    );

    await expect(getMemberPost(12, 'vi')).rejects.toMatchObject({
      status: 502,
      code: 'INVALID_RESPONSE',
    });
    await expect(listMyPosts({ locale: 'vi' })).rejects.toMatchObject({
      status: 502,
      code: 'INVALID_RESPONSE',
    });

    const malformedConflict = new MemberApiError(409, 'STALE_VERSION', 'Conflict', undefined, [], {
      latest: { ...validMemberBase, version: null },
    });
    expect(extractConflictLatestPost(malformedConflict)).toBeNull();
  });
});

describe('T34 video URL preview, embed builder, and click-to-load render', () => {
  it('parses YouTube/TikTok/vm.tiktok.com and rejects attack URLs without regex tag filters', () => {
    expect(parsePostVideoUrlPreview('https://youtu.be/dQw4w9WgXcQ?si=abc')).toEqual({
      ok: true,
      provider: 'youtube',
      videoId: 'dQw4w9WgXcQ',
      sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      embeddable: true,
    });
    expect(parsePostVideoUrlPreview('https://www.tiktok.com/@chef.linh/video/7123456789012345678')).toEqual({
      ok: true,
      provider: 'tiktok',
      videoId: '7123456789012345678',
      sourceUrl: 'https://www.tiktok.com/@chef.linh/video/7123456789012345678',
      embeddable: true,
    });
    expect(parsePostVideoUrlPreview('https://vm.tiktok.com/ZM8abcdef/')).toEqual({
      ok: true,
      provider: 'tiktok',
      videoId: null,
      sourceUrl: 'https://vm.tiktok.com/ZM8abcdef',
      embeddable: false,
    });

    for (const bad of [
      'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
      'https://xn--yutube-9za.com/watch?v=dQw4w9WgXcQ',
      'https://www.xn--yutube-9za.com/watch?v=dQw4w9WgXcQ',
      'https://user@youtube.com/watch?v=dQw4w9WgXcQ',
      'https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ',
      'javascript:alert(1)',
      'https://www.youtube.com/watch?v=short',
      `https://www.youtube.com/watch?v=dQw4w9WgXcQ&pad=${'a'.repeat(460)}`,
    ]) {
      expect(parsePostVideoUrlPreview(bad).ok, bad).toBe(false);
    }

    expect(
      buildPostVideoEmbedUrl({ provider: 'youtube', videoId: 'dQw4w9WgXcQ', embeddable: true }),
    ).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(
      buildPostVideoEmbedUrl({ provider: 'tiktok', videoId: '7123456789012345678', embeddable: true }),
    ).toBe('https://www.tiktok.com/embed/v2/7123456789012345678');
    expect(
      buildPostVideoEmbedUrl({ provider: 'tiktok', videoId: null, embeddable: false }),
    ).toBeNull();
    expect(
      buildPostVideoEmbedUrl({ provider: 'youtube', videoId: '../evil', embeddable: true }),
    ).toBeNull();
    expect(
      isValidPostVideoDto({
        provider: 'youtube',
        videoId: 'dQw4w9WgXcQ',
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        embeddable: true,
      }),
    ).toBe(true);
  });

  it('does not render iframe before click (privacy) and renders non-embeddable fallback for vm.tiktok.com', () => {
    const m = getMessages('vi');
    const ytHtml = renderToStaticMarkup(
      createElement(PostVideoBlock, {
        video: {
          provider: 'youtube',
          videoId: 'dQw4w9WgXcQ',
          sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          embeddable: true,
        },
        m,
      }),
    );
    expect(ytHtml).not.toContain('<iframe');
    expect(ytHtml).toContain('data-testid="post-video-play-btn"');
    expect(ytHtml).toContain(m.posts.detail.videoPlayButton);

    const shortHtml = renderToStaticMarkup(
      createElement(PostVideoBlock, {
        video: {
          provider: 'tiktok',
          videoId: null,
          sourceUrl: 'https://vm.tiktok.com/ZM8abcdef',
          embeddable: false,
        },
        m,
      }),
    );
    expect(shortHtml).not.toContain('<iframe');
    expect(shortHtml).toContain('data-testid="post-video-fallback"');
    expect(shortHtml).toContain('href="https://vm.tiktok.com/ZM8abcdef"');
    expect(shortHtml).toContain('rel="noopener noreferrer nofollow"');
    expect(shortHtml).toContain('referrerPolicy="no-referrer"');
  });
});
