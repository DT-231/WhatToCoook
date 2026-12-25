import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommunityFeedClient, resolveCommunityTabMove } from '@/components/community/CommunityFeedClient';
import { FeedPostCard } from '@/components/community/FeedPostCard';
import { FollowButton } from '@/components/community/FollowButton';
import { MemberSessionProvider } from '@/components/member/MemberSessionProvider';
import { getMessages } from '@/lib/i18n';
import type { PublicFeedItemDto } from './types';
import {
  formatFeedTimestamp,
  isValidMemberRelationDto,
  isValidPublicFeedItemDto,
  isValidPublicMemberProfileDto,
  mergeDeduplicatedFeedItems,
} from './validation';

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_HTTP_ERROR_FALLBACK;404');
  },
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => '/vi/community',
}));

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
  }),
}));

import CommunityPage, { generateMetadata as generateCommunityMetadata } from '@/app/[locale]/community/page';
import MemberProfilePage, { generateMetadata as generateMemberMetadata } from '@/app/[locale]/members/[id]/page';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('community DTO validation, deduplication, and deterministic timestamp', () => {
  it('validates FeedItem, PublicMemberProfile, and MemberRelation strictly', () => {
    const validItem: PublicFeedItemDto = {
      postId: 11,
      author: { id: 5, displayName: 'Linh' },
      excerpt: 'Nấu canh cà chua trứng',
      createdAt: '2026-12-24T08:00:00Z',
      hasRecipe: true,
      recipe: {
        id: 'canh-ca-chua',
        title: 'Canh cà chua',
        cuisine: { id: 'viet', name: { vi: 'Việt', en: 'Vietnamese' } },
      },
      video: { provider: 'youtube' },
    };
    expect(isValidPublicFeedItemDto(validItem)).toBe(true);
    expect(isValidPublicFeedItemDto({ ...validItem, postId: 0 })).toBe(false);
    expect(isValidPublicFeedItemDto({ ...validItem, author: { id: 0, displayName: 'Linh' } })).toBe(false);
    expect(isValidPublicFeedItemDto({ ...validItem, video: { provider: 'vimeo' } })).toBe(false);

    expect(isValidPublicMemberProfileDto({ id: 5, displayName: 'Linh', publicPostCount: 2 })).toBe(true);
    expect(isValidPublicMemberProfileDto({ id: 5, displayName: '', publicPostCount: 2 })).toBe(false);

    expect(isValidMemberRelationDto({ following: true, followedBy: false, mutual: false, self: false })).toBe(true);
    expect(isValidMemberRelationDto({ following: false, followedBy: false, mutual: false })).toBe(false);
  });

  it('deduplicates feed items by postId preserving order', () => {
    const first = [
      { postId: 10, val: 'a' },
      { postId: 9, val: 'b' },
    ];
    const second = [
      { postId: 9, val: 'dup' },
      { postId: 8, val: 'c' },
    ];
    expect(mergeDeduplicatedFeedItems(first, second)).toEqual([
      { postId: 10, val: 'a' },
      { postId: 9, val: 'b' },
      { postId: 8, val: 'c' },
    ]);
  });

  it('formats feed timestamp deterministically in Asia/Ho_Chi_Minh without falling back to raw ISO on valid dates', () => {
    const formattedVi = formatFeedTimestamp('2026-12-24T08:00:00Z', 'vi');
    const formattedEn = formatFeedTimestamp('2026-12-24T08:00:00Z', 'en');
    expect(formattedVi).toContain('15:00');
    expect(formattedEn).toContain('3:00');
    expect(formatFeedTimestamp('not-a-date', 'vi')).toBe('not-a-date');
  });
});

describe('FeedPostCard XSS safety and FollowButton self-hiding', () => {
  it('renders excerpt and author displayName as literal plain text with no third-party img', () => {
    const m = getMessages('vi');
    const html = renderToStaticMarkup(
      createElement(FeedPostCard, {
        locale: 'vi',
        m,
        item: {
          postId: 21,
          author: { id: 7, displayName: 'Linh <img src=x onerror=alert(1)>' },
          excerpt: '<script>alert(1)</script> [click](javascript:alert(2))',
          createdAt: '2026-12-24T08:00:00Z',
          hasRecipe: false,
          recipe: null,
          video: null,
        },
      }),
    );
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('href="javascript:');
    expect(html).toContain('href="/vi/members/7"');
    expect(html).toContain('href="/vi/posts/21"');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('hides FollowButton when knownSelf=true or relation.self=true, and shows 3 distinct states', () => {
    const m = getMessages('vi');
    const member = { email: 'a@example.test', displayName: 'A' };

    const selfHtml = renderToStaticMarkup(
      createElement(
        MemberSessionProvider,
        { initialMember: member },
        createElement(FollowButton, {
          locale: 'vi',
          m,
          targetMemberId: 1,
          targetDisplayName: 'A',
          knownSelf: true,
        }),
      ),
    );
    expect(selfHtml).toBe('');

    const relSelfHtml = renderToStaticMarkup(
      createElement(
        MemberSessionProvider,
        { initialMember: member },
        createElement(FollowButton, {
          locale: 'vi',
          m,
          targetMemberId: 1,
          targetDisplayName: 'A',
          initialRelation: { following: false, followedBy: false, mutual: false, self: true },
        }),
      ),
    );
    expect(relSelfHtml).toBe('');

    const friendsHtml = renderToStaticMarkup(
      createElement(
        MemberSessionProvider,
        { initialMember: member },
        createElement(FollowButton, {
          locale: 'vi',
          m,
          targetMemberId: 2,
          targetDisplayName: 'B',
          initialRelation: { following: true, followedBy: true, mutual: true, self: false },
        }),
      ),
    );
    expect(friendsHtml).toContain('data-follow-state="friends"');
    expect(friendsHtml).toContain('aria-pressed="true"');
    expect(friendsHtml).toContain('B');
  });
});

describe('CommunityPage & MemberProfilePage SSR SEO, noindex, error vs 404, and ARIA tabs', () => {
  it('supports ARIA tab keyboard navigation move logic', () => {
    expect(resolveCommunityTabMove('ArrowRight', 0, 2)).toBe(1);
    expect(resolveCommunityTabMove('ArrowRight', 1, 2)).toBe(0);
    expect(resolveCommunityTabMove('ArrowLeft', 0, 2)).toBe(1);
    expect(resolveCommunityTabMove('Home', 1, 2)).toBe(0);
    expect(resolveCommunityTabMove('End', 0, 2)).toBe(1);
    expect(resolveCommunityTabMove('Tab', 0, 2)).toBeNull();
  });

  it('sets canonical for /community Explore, noindex for ?tab=following, and renders MSG-03 on Explore SSR failure', async () => {
    vi.stubEnv('API_BASE_URL', 'http://127.0.0.1:18080');
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://whattocook.example');

    const exploreMeta = await generateCommunityMetadata({
      params: Promise.resolve({ locale: 'vi' }),
      searchParams: Promise.resolve({}),
    });
    expect(exploreMeta.alternates?.canonical).toBe('https://whattocook.example/vi/community');
    expect(exploreMeta.robots).toBeUndefined();

    const followingMeta = await generateCommunityMetadata({
      params: Promise.resolve({ locale: 'vi' }),
      searchParams: Promise.resolve({ tab: 'following' }),
    });
    expect(followingMeta.robots).toEqual({ index: false, follow: false });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('Down', { status: 503 })),
    );
    const el = await CommunityPage({
      params: Promise.resolve({ locale: 'vi' }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(
      createElement(MemberSessionProvider, { initialMember: null }, el),
    );
    expect(html).toContain('data-testid="explore-load-error"');
    expect(html).toContain(getMessages('vi').msg.m03);
    expect(html).toContain(getMessages('vi').common.retry);

    const emptyHtml = renderToStaticMarkup(
      createElement(
        MemberSessionProvider,
        { initialMember: null },
        createElement(CommunityFeedClient, {
          locale: 'vi',
          m: getMessages('vi'),
          initialTab: 'explore',
          initialExplore: { items: [], nextCursor: null, hasMore: false },
          initialExploreError: false,
        }),
      ),
    );
    expect(emptyHtml).toContain('data-testid="explore-empty"');
    expect(emptyHtml).toContain(getMessages('vi').msg.m02);
  });

  it('sets noindex on member profile and throws uniform notFound() when profile is missing/no-public', async () => {
    vi.stubEnv('API_BASE_URL', 'http://127.0.0.1:18080');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.endsWith('/api/public/members/5')) {
          return new Response(
            JSON.stringify({ id: 5, displayName: 'Linh', publicPostCount: 1 }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/public/members/5/posts')) {
          return new Response(
            JSON.stringify({ items: [], nextCursor: null, hasMore: false }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ status: 404, code: 'NOT_FOUND' }), { status: 404 });
      }),
    );

    const okMeta = await generateMemberMetadata({
      params: Promise.resolve({ locale: 'vi', id: '5' }),
    });
    expect(okMeta.robots).toEqual({ index: false, follow: false });

    const missingMeta = await generateMemberMetadata({
      params: Promise.resolve({ locale: 'vi', id: '999' }),
    });
    expect(missingMeta.robots).toEqual({ index: false, follow: false });
    expect(missingMeta.title).toContain(getMessages('vi').msg.m04);

    await expect(
      MemberProfilePage({ params: Promise.resolve({ locale: 'vi', id: '999' }) }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');

    await expect(
      MemberProfilePage({ params: Promise.resolve({ locale: 'vi', id: 'not-a-num' }) }),
    ).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404');
  });
});

describe('initial relation HTTP errors', () => {
  it.each([401, 429, 404, 503])('preserves HTTP %i and provides nonempty localized feedback', async (status) => {
    const { getMemberRelation } = await import('./client');
    const { MemberApiError, formatMemberErrorMessage } = await import('@/lib/member/client');
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ status }), { status }),
    );
    for (const locale of ['vi', 'en'] as const) {
      const error = await getMemberRelation(5, locale, fetchImpl).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(MemberApiError);
      expect((error as InstanceType<typeof MemberApiError>).status).toBe(status);
      expect(formatMemberErrorMessage(error, locale).trim()).not.toBe('');
      if (status === 429) {
        expect(formatMemberErrorMessage(error, locale)).toContain(getMessages(locale).member.common.http429);
      }
    }
  });
});
