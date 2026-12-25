import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { compare404Responses, normalize404Response } from './post404Parity';

/**
 * T35b Explore, Following, Cook Profile & Follow Button E2E against deterministic mock backend.
 */
const API_BASE = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}`;
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3100);
const SCREENSHOT_DIR =
  process.env.T35B_SCREENSHOT_DIR ||
  path.resolve(__dirname, '..', '..', '..', 'specs', 'build', 'screenshots', 'T35b');

const VIEWPORTS = [
  { width: 375, height: 812, name: 'mobile-375' },
  { width: 768, height: 1024, name: 'tablet-768' },
  { width: 1280, height: 900, name: 'desktop-1280' },
] as const;

const CHEF_EMAIL = 'chef.t35b@example.test';
const CHEF_NAME = 'Linh Bếp T35b';
const OTHER_CHEF_EMAIL = 'other.t35b@example.test';
const OTHER_CHEF_NAME = 'Minh Bếp T35b';
const VIEWER_EMAIL = 'viewer.t35b@example.test';
const VIEWER_NAME = 'Hoa Người Xem';
const PRIVATE_ONLY_EMAIL = 'priv.t35b@example.test';
const PRIVATE_ONLY_NAME = 'Ẩn Danh T35b';
const UNVERIFIED_EMAIL = 'unverified.t35b@example.test';
const UNVERIFIED_NAME = 'Chưa Xác Minh';
const TEST_PASS = 'com-nha-nong-hoi-15-chars';

async function resetMockData() {
  const res = await fetch(`${API_BASE}/__e2e/reset-members`, { method: 'POST' });
  expect(res.ok).toBe(true);
}

async function setFaultMode(mode: string) {
  const res = await fetch(`${API_BASE}/__e2e/mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  expect(res.ok).toBe(true);
}

async function setFeedPageSize(size: number) {
  const res = await fetch(`${API_BASE}/__e2e/feed-page-size`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ size }),
  });
  expect(res.ok).toBe(true);
}

async function seedMember(email: string, displayName: string, verified = true) {
  const res = await fetch(`${API_BASE}/__e2e/seed-member`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, displayName, password: TEST_PASS, verified }),
  });
  expect(res.ok).toBe(true);
  return (await res.json()) as { id: number; email: string; displayName: string };
}

async function seedFollow(followerEmail: string, followeeEmail: string, remove = false) {
  const res = await fetch(`${API_BASE}/__e2e/seed-follow`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ followerEmail, followeeEmail, remove }),
  });
  expect(res.ok).toBe(true);
}

async function seedPost(payload: Record<string, unknown>) {
  const res = await fetch(`${API_BASE}/__e2e/seed-post`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  expect(res.ok).toBe(true);
  return (await res.json()) as { id: number; authorId: number; version: number };
}

async function loginViaUi(page: Page, email: string, locale: 'vi' | 'en' = 'vi') {
  await page.goto(`/${locale}/login`);
  await page.locator('#member-login-email').fill(email);
  await page.locator('#member-login-password').fill(TEST_PASS);
  await page.getByRole('button', { name: locale === 'vi' ? 'Đăng nhập' : 'Sign in' }).click();
  await page.waitForURL(new RegExp(`/${locale}/account$`));
}

async function saveScreenshot(page: Page, filename: string) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, filename), fullPage: false });
}

async function expectZeroOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(metrics.scrollWidth, `${label}: horizontal overflow`).toBeLessThanOrEqual(metrics.innerWidth);
}

async function expectTargetsAtLeast44(page: Page, label: string) {
  const small = await page.evaluate(() => {
    const els = Array.from(
      document.querySelectorAll('a, button, input, select, textarea, [role="button"], [role="tab"]'),
    );
    const bad: Array<{ tag: string; text: string; width: number; height: number }> = [];
    for (const el of els) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (el.classList.contains('sr-only')) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) continue;
      if (rect.height < 43.5 || rect.width < 43.5) {
        bad.push({
          tag: el.tagName.toLowerCase(),
          text: (el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 40),
          width: Math.round(rect.width * 10) / 10,
          height: Math.round(rect.height * 10) / 10,
        });
      }
    }
    return bad;
  });
  expect(small, `${label}: interactive targets < 44px`).toEqual([]);
}

async function expectAxeClean(page: Page, label: string) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  const severe = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(severe, `${label}: severe axe violations`).toEqual([]);
}

function sendRawHttpGet(rawPath: string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: WEB_PORT,
        method: 'GET',
        path: rawPath,
        headers: { Host: `127.0.0.1:${WEB_PORT}`, ...headers },
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => {
          data += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

async function readNormalizedMember404(res: APIResponse, memberId: number | string) {
  const html = await res.text();
  return {
    html,
    normalized: normalize404Response({
      status: res.status(),
      headers: res.headers(),
      html,
      postId: memberId,
      segment: 'members',
    }),
  };
}

async function readHydratedMember404Dom(page: Page, memberId: number | string) {
  const res = await page.goto(`/vi/members/${memberId}`);
  expect(res?.status()).toBe(404);
  await expect(page.locator('main')).toBeVisible();
  return page.evaluate(() => ({
    title: document.title,
    metas: Array.from(document.querySelectorAll('meta[name="robots"], meta[name="description"]'))
      .map((el) => el.outerHTML)
      .sort(),
    mainOuterHtml: document.querySelector('main')?.outerHTML ?? null,
  }));
}

test.beforeEach(async () => {
  await setFaultMode('normal');
  await resetMockData();
});

test.describe('T35b Explore, Following, Cook Profile & Follow UI E2E', () => {
  test('AC1 & AC6 & AC9: Explore SSR, load-more dedupe/error/end, empty & retry states, canonical SEO, XSS plain text, no non-public leaks', async ({
    page,
    request,
  }) => {
    const chef = await seedMember(CHEF_EMAIL, 'Linh <script>alert(1)</script>');
    await setFeedPageSize(2);

    // Seed 3 public posts + 3 non-public posts (friends/private/hidden)
    const p1 = await seedPost({
      authorEmail: CHEF_EMAIL,
      body: 'Bài công khai 1: <img src=x onerror="window.__xss=1"> [tap](javascript:alert(2)) \u202ERTL text',
      visibility: 'public',
      status: 'published',
      video: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    });
    const p2 = await seedPost({
      authorEmail: CHEF_EMAIL,
      body: 'Bài công khai 2 kèm công thức',
      visibility: 'public',
      status: 'published',
      recipe: {
        title: 'Canh cà chua trứng',
        language: 'vi',
        cuisineId: 'viet',
        servings: 2,
        ingredients: [{ ingredientId: 'trung-ga', amountText: '2', unitId: 'qua', role: 'main', optional: false }],
        steps: ['Nấu sôi.'],
      },
    });
    const p3 = await seedPost({
      authorEmail: CHEF_EMAIL,
      body: 'Bài công khai 3 mới nhất',
      visibility: 'public',
      status: 'published',
    });
    await seedPost({
      authorEmail: CHEF_EMAIL,
      body: 'SECRET_FRIENDS_NOT_IN_EXPLORE',
      visibility: 'friends',
      status: 'published',
    });
    await seedPost({
      authorEmail: CHEF_EMAIL,
      body: 'SECRET_PRIVATE_NOT_IN_EXPLORE',
      visibility: 'private',
      status: 'published',
    });
    await seedPost({
      authorEmail: CHEF_EMAIL,
      body: 'SECRET_HIDDEN_NOT_IN_EXPLORE',
      visibility: 'public',
      status: 'hidden',
    });

    // 1. SSR HTML check: public page 1 present, non-public secrets absent, canonical present, no third-party images
    const ssrRes = await request.get('/vi/community');
    expect(ssrRes.status()).toBe(200);
    const ssrHtml = await ssrRes.text();
    expect(ssrHtml).toContain('Bài công khai 3 mới nhất');
    expect(ssrHtml).toContain('Bài công khai 2 kèm công thức');
    expect(ssrHtml).not.toContain('SECRET_FRIENDS_NOT_IN_EXPLORE');
    expect(ssrHtml).not.toContain('SECRET_PRIVATE_NOT_IN_EXPLORE');
    expect(ssrHtml).not.toContain('SECRET_HIDDEN_NOT_IN_EXPLORE');
    expect(ssrHtml).toContain('rel="canonical"');
    expect(ssrHtml).toContain('/vi/community');

    // Sitemap unchanged (no community posts or profiles)
    const sitemapRes = await request.get('/sitemap.xml');
    expect(sitemapRes.status()).toBe(200);
    const sitemapXml = await sitemapRes.text();
    expect(sitemapXml).not.toContain(`/members/${chef.id}`);
    expect(sitemapXml).not.toContain(`/posts/${p1.id}`);

    // 2. Navigate on Desktop, verify Feed Cards, load-more error preserves items, then retry loads page 2 + end-of-list
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/vi/community');
    await expect(page.getByTestId('explore-feed-list').locator('article')).toHaveCount(2);
    await expect(page.getByTestId(`feed-video-badge-${p1.id}`)).toHaveCount(0); // p1 is on page 2
    await saveScreenshot(page, 'community-explore-guest-vi-1280.png');

    // Guest load-more failure keeps existing 2 items intact
    await setFaultMode('feed-503-once');
    await page.getByTestId('explore-load-more').click();
    await expect(page.getByTestId('explore-load-more-error')).toBeVisible();
    await expect(page.getByTestId('explore-feed-list').locator('article')).toHaveCount(2);

    // Retry load-more loads p1 cleanly without duplicates + reaches end-of-list
    await page.getByTestId('explore-load-more').click();
    await expect(page.getByTestId('explore-feed-list').locator('article')).toHaveCount(3);
    await expect(page.getByTestId(`feed-video-badge-${p1.id}`)).toBeVisible();
    await expect(page.getByTestId('explore-end')).toBeVisible();

    // AC9: Verify XSS payload rendered literally as text, zero execution, zero <img> injected
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    const p1Card = page.locator(`[data-feed-post-id="${p1.id}"]`);
    await expect(p1Card.locator('[data-feed-excerpt="true"]')).toContainText('<img src=x onerror="window.__xss=1">');
    await expect(p1Card.locator('[data-feed-author-link]')).toContainText('Linh <script>alert(1)</script>');
    expect(await p1Card.locator('script, img').count()).toBe(0);

    // Clicking author link on Post Detail goes to cook profile
    await page.goto(`/vi/posts/${p2.id}`);
    await expect(page.getByTestId('post-author-link')).toHaveAttribute('href', `/vi/members/${chef.id}`);
    await expect(page.getByTestId(`follow-btn-${chef.id}`)).toHaveAttribute('data-follow-state', 'guest');

    // 3. Explore SSR error -> MSG-03 + Retry recovers; empty state -> MSG-02
    await setFaultMode('feed-503-once');
    await page.goto('/vi/community');
    await expect(page.getByTestId('explore-load-error')).toContainText('Chưa tải được dữ liệu. Thử lại.');
    await page.getByTestId('explore-retry-btn').click();
    await expect(page.getByTestId('explore-feed-list').locator('article')).toHaveCount(2);

    await resetMockData();
    await page.goto('/vi/community');
    await expect(page.getByTestId('explore-empty')).toContainText('Chưa có bài viết công khai nào');
  });

  test('AC2 & AC3 & AC4: Following tab, guest invite, Follow 3 states, no false optimism, 429/401, profile friends visibility & uniform 404', async ({
    browser,
    page,
    request,
  }) => {
    const chef = await seedMember(CHEF_EMAIL, CHEF_NAME);
    const otherChef = await seedMember(OTHER_CHEF_EMAIL, OTHER_CHEF_NAME);
    const viewer = await seedMember(VIEWER_EMAIL, VIEWER_NAME);
    const privOnly = await seedMember(PRIVATE_ONLY_EMAIL, PRIVATE_ONLY_NAME);
    const unverified = await seedMember(UNVERIFIED_EMAIL, UNVERIFIED_NAME, false);

    const chefPub1 = await seedPost({
      authorEmail: CHEF_EMAIL,
      body: 'Công thức công khai của Linh',
      visibility: 'public',
      status: 'published',
    });
    const chefFriends = await seedPost({
      authorEmail: CHEF_EMAIL,
      body: 'Bí kíp Bạn bè của Linh',
      visibility: 'friends',
      status: 'published',
    });
    await seedPost({
      authorEmail: CHEF_EMAIL,
      body: 'Ghi chú riêng tư của Linh',
      visibility: 'private',
      status: 'published',
    });
    await seedPost({
      authorEmail: OTHER_CHEF_EMAIL,
      body: 'Món công khai của Minh',
      visibility: 'public',
      status: 'published',
    });
    await seedPost({
      authorEmail: PRIVATE_ONLY_EMAIL,
      body: 'Chỉ riêng tư thôi',
      visibility: 'private',
      status: 'published',
    });

    // AC3: Uniform 404 on /vi/members/[id] for nonexistent, private-only, and unverified members
    const missingRes = await request.get('/vi/members/999999');
    const privOnlyRes = await request.get(`/vi/members/${privOnly.id}`);
    const unverifiedRes = await request.get(`/vi/members/${unverified.id}`);
    const missingNorm = await readNormalizedMember404(missingRes, 999999);
    const privNorm = await readNormalizedMember404(privOnlyRes, privOnly.id);
    const unverNorm = await readNormalizedMember404(unverifiedRes, unverified.id);
    expect(missingNorm.normalized.status).toBe(404);
    expect(compare404Responses(privNorm.normalized, missingNorm.normalized)).toEqual({ equal: true, diffs: [] });
    expect(compare404Responses(unverNorm.normalized, missingNorm.normalized)).toEqual({ equal: true, diffs: [] });

    const missingDom = await readHydratedMember404Dom(page, 999999);
    const privDom = await readHydratedMember404Dom(page, privOnly.id);
    expect(privDom).toEqual(missingDom);

    // AC3: Valid profile has noindex header + meta robots noindex and guest sees ONLY public posts
    const profileRes = await request.get(`/vi/members/${chef.id}`);
    expect(profileRes.status()).toBe(200);
    expect(profileRes.headers()['x-robots-tag']).toContain('noindex');
    const profileHtml = await profileRes.text();
    expect(profileHtml).toContain('noindex');
    expect(profileHtml).not.toContain('Bí kíp Bạn bè của Linh');
    expect(profileHtml).not.toContain('Ghi chú riêng tư của Linh');

    // AC2: Guest clicks Following tab -> invited to sign in -> returns to /vi/community?tab=following
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/vi/community');
    await page.getByTestId('community-tab-following').click();
    await expect(page.getByTestId('following-guest-prompt')).toBeVisible();
    await page.getByTestId('following-signin-link').click();
    await expect(page).toHaveURL(/\/vi\/login\?next=%2Fvi%2Fcommunity%3Ftab%3Dfollowing/);

    await page.locator('#member-login-email').fill(VIEWER_EMAIL);
    await page.locator('#member-login-password').fill(TEST_PASS);
    await page.getByRole('button', { name: 'Đăng nhập' }).click();
    await page.waitForURL(/\/vi\/community\?tab=following$/);

    // Empty Following state -> CTA switches to Explore
    await expect(page.getByTestId('following-empty')).toBeVisible();
    await saveScreenshot(page, 'community-following-empty-vi-1280.png');
    await page.getByTestId('following-go-explore-btn').click();
    await expect(page.getByTestId('explore-feed-list')).toBeVisible();

    // AC4: Navigate to Chef profile -> Follow error 429 keeps state at "none" (no false optimism!)
    await page.goto(`/vi/members/${chef.id}`);
    await expect(page.getByTestId('profile-posts-list').locator('article')).toHaveCount(1);
    const followBtn = page.getByTestId(`follow-btn-${chef.id}`);
    await expect(followBtn).toHaveAttribute('data-follow-state', 'none');

    await setFaultMode('follow-429-once');
    await followBtn.click();
    await expect(page.getByTestId(`follow-error-${chef.id}`)).toContainText('30');
    await expect(followBtn).toHaveAttribute('data-follow-state', 'none');

    // Double-click follow -> sends only 1 PUT request and transitions to 'following'
    let putCount = 0;
    page.on('request', (req) => {
      if (req.url().includes(`/api/member/members/${chef.id}/follow`) && req.method() === 'PUT') {
        putCount += 1;
      }
    });
    await followBtn.dblclick();
    await expect(followBtn).toHaveAttribute('data-follow-state', 'following');
    expect(putCount).toBe(1);
    await expect(page.getByTestId('profile-posts-list').locator('article')).toHaveCount(1); // still 1-way

    // Chef follows Viewer back -> Viewer reloads or opens profile -> mutual Friends! Sees Bạn bè post!
    await seedFollow(CHEF_EMAIL, VIEWER_EMAIL);
    await page.reload();
    await expect(page.getByTestId(`follow-btn-${chef.id}`)).toHaveAttribute('data-follow-state', 'friends');
    await expect(page.getByTestId('profile-friends-badge')).toBeVisible();
    await expect(page.getByTestId('profile-posts-list').locator('article')).toHaveCount(2);
    await expect(page.locator(`[data-feed-post-id="${chefFriends.id}"]`)).toBeVisible();
    await saveScreenshot(page, 'member-profile-friends-vi-1280.png');

    // Following feed shows both public and friends post of Chef
    await page.goto('/vi/community?tab=following');
    await expect(page.getByTestId('following-feed-list').locator('article')).toHaveCount(2);
    await saveScreenshot(page, 'community-following-posts-vi-1280.png');

    // Unfollow Chef on post detail -> Following feed no longer includes Chef's posts
    await page.goto(`/vi/posts/${chefPub1.id}`);
    await page.getByTestId(`follow-btn-${chef.id}`).click();
    await expect(page.getByTestId(`follow-btn-${chef.id}`)).toHaveAttribute('data-follow-state', 'none');
    await page.goto('/vi/community?tab=following');
    await expect(page.getByTestId('following-empty')).toBeVisible();

    // 401 on Follow click -> redirects to login preserving context
    await page.goto(`/vi/members/${otherChef.id}`);
    await expect(page.getByTestId(`follow-btn-${otherChef.id}`)).toHaveAttribute('data-follow-state', 'none');
    await setFaultMode('follow-401-once');
    await page.getByTestId(`follow-btn-${otherChef.id}`).click();
    await expect(page).toHaveURL(new RegExp(`/vi/login\\?next=%2Fvi%2Fmembers%2F${otherChef.id}&expired=1`));

    // Own profile and own post hide Follow button
    const chefCtx = await browser.newContext();
    const chefPage = await chefCtx.newPage();
    await loginViaUi(chefPage, CHEF_EMAIL, 'vi');
    await chefPage.goto(`/vi/members/${chef.id}`);
    await expect(chefPage.getByTestId('profile-posts-list').locator('article')).toHaveCount(3);
    await expect(chefPage.getByTestId(`follow-btn-${chef.id}`)).toHaveCount(0);
    await chefPage.goto(`/vi/posts/${chefPub1.id}`);
    await expect(chefPage.getByTestId(`follow-btn-${chef.id}`)).toHaveCount(0);
    await chefCtx.close();

    // Sanity: viewer variable used to silence unused check if needed
    expect(viewer.id).toBeGreaterThan(0);
  });

  test('AC5 & AC7 & AC8: Proxy query edges, stale response protection on rapid switch, ARIA tabs keyboard, VI/EN 375/768/1280 axe & layout', async ({
    page,
  }) => {
    const chef = await seedMember(CHEF_EMAIL, CHEF_NAME);
    const other = await seedMember(OTHER_CHEF_EMAIL, OTHER_CHEF_NAME);
    await seedMember(VIEWER_EMAIL, VIEWER_NAME);
    await seedFollow(VIEWER_EMAIL, CHEF_EMAIL);

    await seedPost({
      authorEmail: CHEF_EMAIL,
      body: 'Bài của Linh cho kiểm thử phản hồi muộn',
      visibility: 'public',
      status: 'published',
    });
    await seedPost({
      authorEmail: OTHER_CHEF_EMAIL,
      body: 'Bài của Minh cho kiểm thử đổi hồ sơ',
      visibility: 'public',
      status: 'published',
    });

    // AC5: Proxy raw query rejections against running Next production server
    for (const badPath of [
      '/api/public/feed?cursor=',
      '/api/public/feed?size=',
      '/api/public/feed?&&',
      `/api/public/members/${chef.id}/posts?cursor=`,
      '/api/member/feed?cursor=',
      '/api/member/feed?size=101',
      `/api/member/members/${chef.id}/posts?unknown=1`,
      `/api/member/members/${chef.id}/relation?foo=1`,
    ]) {
      const res = await sendRawHttpGet(badPath);
      expect(res.status, badPath).toBe(400);
      expect((JSON.parse(res.body) as { code?: string }).code).toBe('INVALID_QUERY');
    }

    // AC7: Rapid tab switch ignores delayed Following response when user switches back to Explore
    await loginViaUi(page, VIEWER_EMAIL, 'vi');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/vi/community');

    await page.route('**/api/member/feed*', async (route) => {
      await new Promise((r) => setTimeout(r, 350));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              postId: 99901,
              author: { id: chef.id, displayName: CHEF_NAME },
              excerpt: 'STALE_FOLLOWING_SHOULD_NOT_APPEAR',
              visibility: 'public',
              status: 'published',
              hiddenNotice: null,
              createdAt: '2026-12-24T08:00:00Z',
              hasRecipe: false,
              recipe: null,
              video: null,
            },
          ],
          nextCursor: null,
          hasMore: false,
        }),
      });
    });

    // Click Following then immediately switch back to Explore before 350ms
    await page.getByTestId('community-tab-following').click();
    await page.getByTestId('community-tab-explore').click();
    await page.waitForTimeout(450);
    await expect(page.getByTestId('explore-feed-list')).toBeVisible();
    await expect(page.locator('body')).not.toContainText('STALE_FOLLOWING_SHOULD_NOT_APPEAR');
    await page.unroute('**/api/member/feed*');

    // AC7: Rapid profile switch (other -> chef) ignores delayed response from first profile
    await page.route(`**/api/member/members/${other.id}/posts*`, async (route) => {
      await new Promise((r) => setTimeout(r, 350));
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            {
              postId: 99902,
              author: { id: other.id, displayName: OTHER_CHEF_NAME },
              excerpt: 'STALE_PROFILE_POST_SHOULD_NOT_APPEAR',
              visibility: 'public',
              status: 'published',
              hiddenNotice: null,
              createdAt: '2026-12-24T08:00:00Z',
              hasRecipe: false,
              recipe: null,
              video: null,
            },
          ],
          nextCursor: null,
          hasMore: false,
        }),
      });
    });
    await page.goto(`/vi/members/${other.id}`);
    await page.goto(`/vi/members/${chef.id}`);
    await page.waitForTimeout(450);
    await expect(page.getByTestId('profile-posts-list')).not.toContainText('STALE_PROFILE_POST_SHOULD_NOT_APPEAR');
    await page.unroute(`**/api/member/members/${other.id}/posts*`);

    // AC8: ARIA tabs keyboard navigation (ArrowRight, ArrowLeft, Home, End)
    await page.goto('/vi/community');
    const tabExplore = page.getByTestId('community-tab-explore');
    const tabFollowing = page.getByTestId('community-tab-following');
    await tabExplore.focus();
    await page.keyboard.press('ArrowRight');
    await expect(tabFollowing).toBeFocused();
    await expect(tabFollowing).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('Home');
    await expect(tabExplore).toBeFocused();
    await expect(tabExplore).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('End');
    await expect(tabFollowing).toBeFocused();
    await expect(tabFollowing).toHaveAttribute('aria-selected', 'true');
    await page.keyboard.press('ArrowLeft');
    await expect(tabExplore).toBeFocused();

    // AC8: Responsive 375/768/1280 + VI/EN + axe + touch targets + 0 horizontal overflow + Header/Footer Community link
    for (const locale of ['vi', 'en'] as const) {
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });

        await page.goto(`/${locale}/community`);
        await expect(page.getByTestId('footer-community')).toBeVisible();
        await expectZeroOverflow(page, `community-${locale}-${vp.name}`);
        await expectTargetsAtLeast44(page, `community-${locale}-${vp.name}`);
        await expectAxeClean(page, `community-${locale}-${vp.name}`);

        await page.goto(`/${locale}/members/${chef.id}`);
        await expectZeroOverflow(page, `profile-${locale}-${vp.name}`);
        await expectTargetsAtLeast44(page, `profile-${locale}-${vp.name}`);
        await expectAxeClean(page, `profile-${locale}-${vp.name}`);

        if (locale === 'en' && vp.width === 375) {
          await page.goto('/en/community');
          await saveScreenshot(page, 'community-explore-en-375.png');
          await page.goto(`/en/members/${chef.id}`);
          await saveScreenshot(page, 'member-profile-en-375.png');
        }
        if (locale === 'vi' && vp.width === 768) {
          await page.goto('/vi/community');
          await saveScreenshot(page, 'community-explore-vi-768.png');
        }
      }
    }
  });
});

for (const locale of ['vi', 'en'] as const) {
for (const kind of ['members', 'posts'] as const) {
  for (const { status, upgrade } of [
    ...[401, 429, 404, 503].map(status => ({ status, upgrade: false })),
    ...(kind === 'members' ? [{ status: 401, upgrade: true }] : []),
  ]) {
    test(`initial relation ${status} on ${kind} ${locale}${upgrade ? ' posts upgrade' : ''} preserves context or offers retry`, async ({ page }) => {
      await resetMockData();
      const chef = await seedMember(CHEF_EMAIL, CHEF_NAME);
      await seedMember(VIEWER_EMAIL, VIEWER_NAME);
      const post = await seedPost({
        authorEmail: CHEF_EMAIL,
        body: 'Relation error regression',
        visibility: 'public',
        status: 'published',
      });
      await loginViaUi(page, VIEWER_EMAIL);
      let calls = 0;
      let failing = true;
      await page.route(`**/api/member/members/${chef.id}/${upgrade ? 'posts*' : 'relation'}`, async (route) => {
        calls++;
        if (failing) {
          await route.fulfill({ status, contentType: 'application/problem+json', body: JSON.stringify({ status }) });
        } else {
          await route.continue();
        }
      });
      const target = `/${locale}/${kind}/${kind === 'members' ? chef.id : post.id}?context=relation`;
      await page.goto(target);
      if (status === 401) {
        const alert = kind === 'members'
          ? page.getByTestId('profile-member-upgrade-error')
          : page.getByTestId(`follow-error-${chef.id}`);
        await expect(alert).toBeVisible();
        await expect(alert).not.toHaveText('');
        await page.waitForTimeout(1600); // Stability window catches the former redirect loop.
        await expect(page).toHaveURL(target);
        expect(calls).toBeGreaterThan(0);
        expect(calls).toBeLessThanOrEqual(2);
        if (kind === 'members') {
          await expect(page.getByTestId('profile-posts-list')).toContainText('Relation error regression');
        }
        const login = alert.getByRole('link', { name: locale === 'vi' ? 'Đăng nhập' : 'Sign in', exact: true });
        const loginPath = `/${locale}/login?next=${encodeURIComponent(target)}&expired=1`;
        await expect(login).toHaveAttribute('href', loginPath);
        await expect(alert.getByRole('button', { name: locale === 'vi' ? 'Thử lại' : 'Try again', exact: true })).toBeVisible();
        // The valid session may send login back to next; verify the user initiated navigation reaches login.
        const loginRequest = page.waitForRequest(req => req.isNavigationRequest() && new URL(req.url()).pathname === `/${locale}/login`);
        await login.click();
        const request = await loginRequest;
        expect(new URL(request.url()).searchParams.get('next')).toBe(target);
        expect(new URL(request.url()).searchParams.get('expired')).toBe('1');
        await expect(page).toHaveURL(target);
        await expect(alert).toBeVisible();
        failing = false;
        await alert.getByRole('button', { name: locale === 'vi' ? 'Thử lại' : 'Try again', exact: true }).click();
        await expect(page.getByTestId(`follow-btn-${chef.id}`)).toBeVisible();
        await expect(alert).toHaveCount(0);
      } else {
        const alert = kind === 'members'
          ? page.getByTestId('profile-member-upgrade-error')
          : page.getByTestId(`follow-error-${chef.id}`);
        await expect(alert).toBeVisible();
        await expect(alert).not.toHaveText('');
        if (status === 429) {
          await expect(alert).toContainText(locale === 'vi' ? 'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau.' : 'Too many attempts. Please try again later.');
        }
        failing = false;
        const failedCalls = calls;
        await alert.getByRole('button', { name: locale === 'vi' ? 'Thử lại' : 'Try again', exact: true }).click();
        await expect(page.getByTestId(`follow-btn-${chef.id}`)).toBeVisible();
        await expect(alert).toHaveCount(0);
        expect(calls).toBe(failedCalls + 1);
      }
    });
  }
}
}
