import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { compare404Responses, normalize404Response } from './post404Parity';

const API_BASE = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}`;
const SCREENSHOT_DIR =
  process.env.T34_SCREENSHOT_DIR ||
  path.resolve(__dirname, '..', '..', '..', 'specs', 'build', 'screenshots', 'T34');

const VIDEO_EMBED_HOSTS = ['youtube-nocookie.com', 'tiktok.com'] as const;

function isHostOrSubdomain(rawUrl: string, domains: readonly string[]): boolean {
  try {
    const hostname = new URL(rawUrl).hostname.toLowerCase();
    return domains.some((d) => hostname === d || hostname.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

const VIEWPORTS = [
  { width: 375, height: 812, name: 'mobile-375' },
  { width: 768, height: 1024, name: 'tablet-768' },
  { width: 1280, height: 900, name: 'desktop-1280' },
] as const;

const AUTHOR_EMAIL = 'author.t34@example.test';
const AUTHOR_NAME = 'Linh Video Chef';
const FRIEND_EMAIL = 'friend.t34@example.test';
const FRIEND_NAME = 'Hoa Bạn Video';
const TEST_PASS = 'com-nha-nong-hoi-15-chars';

async function resetMockData() {
  const res = await fetch(`${API_BASE}/__e2e/reset-members`, { method: 'POST' });
  expect(res.ok).toBe(true);
}

async function seedMember(email: string, displayName: string) {
  const res = await fetch(`${API_BASE}/__e2e/seed-member`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, displayName, password: TEST_PASS }),
  });
  expect(res.ok).toBe(true);
}

async function seedMutualFriends(emailA: string, emailB: string, remove = false) {
  const res = await fetch(`${API_BASE}/__e2e/seed-mutual-friends`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ emailA, emailB, remove }),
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
  return (await res.json()) as { id: number; version: number };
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
      document.querySelectorAll('a, button, input, select, textarea, [role="button"], [role="switch"], [role="radio"]'),
    );
    const bad: Array<{ tag: string; text: string; width: number; height: number }> = [];
    for (const el of els) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (el.classList.contains('sr-only')) continue;
      if (el.tagName.toLowerCase() === 'input' && (el as HTMLInputElement).type === 'checkbox') continue;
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

test.beforeEach(async () => {
  await resetMockData();
});

test.describe('T34 Video link in posts E2E', () => {
  test('isHostOrSubdomain only matches exact host or dot-separated subdomain and handles invalid URLs', () => {
    expect(isHostOrSubdomain('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', VIDEO_EMBED_HOSTS)).toBe(true);
    expect(isHostOrSubdomain('https://youtube-nocookie.com/embed/dQw4w9WgXcQ', VIDEO_EMBED_HOSTS)).toBe(true);
    expect(isHostOrSubdomain('https://www.tiktok.com/embed/v2/123', VIDEO_EMBED_HOSTS)).toBe(true);
    expect(isHostOrSubdomain('https://youtube-nocookie.com.evil.com/embed/x', VIDEO_EMBED_HOSTS)).toBe(false);
    expect(isHostOrSubdomain('https://evilyoutube-nocookie.com/embed/x', VIDEO_EMBED_HOSTS)).toBe(false);
    expect(isHostOrSubdomain('https://not-tiktok.com/embed/v2/123', VIDEO_EMBED_HOSTS)).toBe(false);
    expect(isHostOrSubdomain('https://evil.com/?next=https://tiktok.com', VIDEO_EMBED_HOSTS)).toBe(false);
    expect(isHostOrSubdomain('not-a-valid-url', VIDEO_EMBED_HOSTS)).toBe(false);
  });

  test('AC1-AC5, AC7-AC8: click-to-load YouTube/TikTok, server validation, vm.tiktok.com fallback, unavailable fallback, edit/removeVideo, CSP', async ({
    page,
  }) => {
    await seedMember(AUTHOR_EMAIL, AUTHOR_NAME);
    await loginViaUi(page, AUTHOR_EMAIL, 'vi');
    await page.setViewportSize({ width: 1280, height: 900 });

    // 1. Editor: invalid URL shows video.url error and keeps entered body
    await page.goto('/vi/posts/new');
    await page.locator('#post-body-input').fill('Bài viết có video hướng dẫn');
    await page.locator('#post-video-url').fill('https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ');
    await page.getByTestId('submit-post-btn').click();
    await expect(page.locator('#post-video-url-error')).toBeVisible();
    await expect(page.locator('#post-body-input')).toHaveValue('Bài viết có video hướng dẫn');

    // 2. Backend trust boundary: direct API rejects attack URL even bypassing FE
    const csrfRes = await page.request.get('/api/member/csrf');
    const { token } = (await csrfRes.json()) as { token: string };
    const attackRes = await page.request.post('/api/member/posts', {
      headers: { 'X-MEMBER-XSRF-TOKEN': token },
      data: {
        body: 'Attack probe',
        visibility: 'public',
        video: { url: 'http://www.youtube.com/watch?v=dQw4w9WgXcQ' },
      },
    });
    expect(attackRes.status()).toBe(400);
    const attackJson = (await attackRes.json()) as { errors?: Array<{ field: string }> };
    expect(attackJson.errors?.[0]?.field).toBe('video.url');

    // 3. Valid YouTube URL -> live preview badge -> publish -> detail page
    await page.locator('#post-video-url').fill('https://youtu.be/dQw4w9WgXcQ?si=share1');
    await expect(page.getByTestId('post-video-preview-badge')).toHaveAttribute('data-video-provider', 'youtube');
    await saveScreenshot(page, 'post-editor-video-vi-1280.png');
    await page.getByTestId('submit-post-btn').click();
    await page.waitForURL(/\/vi\/posts\/1$/);

    // 4. Privacy & CSP: before clicking "Xem video", 0 iframes and 0 third-party network requests
    const externalEmbedRequests: string[] = [];
    page.on('request', (req) => {
      if (isHostOrSubdomain(req.url(), VIDEO_EMBED_HOSTS)) {
        externalEmbedRequests.push(req.url());
      }
    });

    const detailRes = await page.goto('/vi/posts/1');
    expect(detailRes?.status()).toBe(200);
    const csp = detailRes!.headers()['content-security-policy-report-only'] ?? '';
    expect(csp).toContain('frame-src https://www.youtube-nocookie.com https://www.tiktok.com');
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("img-src 'self'");

    await expect(page.getByTestId('detail-edit-btn')).toBeVisible();
    await expect(page.getByTestId('post-video-card')).toBeVisible();
    await expect(page.locator('iframe')).toHaveCount(0);
    expect(externalEmbedRequests).toEqual([]);
    await saveScreenshot(page, 'post-detail-video-preview-vi-1280.png');

    // 5. Click "Xem video" -> loads iframe with system embed URL + sandbox + referrerPolicy + loading + title
    await page.route('https://www.youtube-nocookie.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Mock YT</body></html>' }),
    );
    await page.getByTestId('post-video-play-btn').click();
    const iframe = page.getByTestId('post-video-iframe');
    await expect(iframe).toBeVisible();
    await expect(iframe).toHaveAttribute('src', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    await expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
    await expect(iframe).toHaveAttribute('referrerpolicy', 'no-referrer');
    await expect(iframe).toHaveAttribute('loading', 'lazy');
    await expect(iframe).toHaveAttribute('title', /YouTube/);
    await expect.poll(() => externalEmbedRequests).toContain('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');

    // 6. AC5 Unavailable fallback: clicking "Không xem được video?" shows MSG-07 + original link
    const unavailableBtn = page.getByTestId('post-video-unavailable-btn');
    await unavailableBtn.scrollIntoViewIfNeeded();
    await unavailableBtn.click();
    await expect(page.getByTestId('post-video-fallback')).toContainText('Không thể xem video tại đây. Mở video gốc.');
    await expect(page.getByTestId('post-video-open-source')).toHaveAttribute(
      'href',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );
    await expect(page.locator('[data-post-body="true"]')).toHaveText('Bài viết có video hướng dẫn');

    // 7. AC7 Edit without changing video preserves it; clearing video sends removeVideo: true
    await page.goto('/vi/posts/1/edit');
    await expect(page.locator('#post-video-url')).toHaveValue('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    await page.locator('#post-body-input').fill('Bài viết giữ nguyên video');

    const preserveReqPromise = page.waitForRequest(
      (req) => req.url().endsWith('/api/member/posts/1') && req.method() === 'PUT',
    );
    await page.getByTestId('submit-post-btn').click();
    const preserveBody = JSON.parse((await preserveReqPromise).postData() || '{}') as {
      removeVideo?: boolean;
      video?: unknown;
    };
    expect(preserveBody.removeVideo).toBe(false);
    expect(preserveBody.video).toBeNull();
    await page.waitForURL(/\/vi\/posts\/1$/);
    await expect(page.getByTestId('detail-edit-btn')).toBeVisible();
    await expect(page.getByTestId('post-video-card')).toBeVisible();

    await page.goto('/vi/posts/1/edit');
    await page.getByTestId('clear-video-url-btn').click();
    await expect(page.locator('#post-video-url')).toHaveValue('');
    const removeReqPromise = page.waitForRequest(
      (req) => req.url().endsWith('/api/member/posts/1') && req.method() === 'PUT',
    );
    await page.getByTestId('submit-post-btn').click();
    const removeBody = JSON.parse((await removeReqPromise).postData() || '{}') as {
      removeVideo?: boolean;
      video?: unknown;
    };
    expect(removeBody.removeVideo).toBe(true);
    expect(removeBody.video).toBeNull();
    await page.waitForURL(/\/vi\/posts\/1$/);
    await expect(page.getByTestId('post-video-card')).toHaveCount(0);

    // 8. AC4 vm.tiktok.com short link: non-embeddable, 0 iframes, open-source button
    const shortSeed = await seedPost({
      authorEmail: AUTHOR_EMAIL,
      body: 'Video TikTok rút gọn',
      visibility: 'public',
      status: 'published',
      video: { url: 'https://vm.tiktok.com/ZM8abcdef/' },
    });
    await page.goto(`/vi/posts/${shortSeed.id}`);
    await expect(page.getByTestId('post-video-fallback')).toBeVisible();
    await expect(page.locator('iframe')).toHaveCount(0);
    await expect(page.getByTestId('post-video-open-source')).toHaveAttribute('href', 'https://vm.tiktok.com/ZM8abcdef');
  });

  test('AC6 & AC9: non-public video privacy + 404 parity, EN locale, responsive 375/768/1280 + axe clean', async ({
    browser,
    page,
    request,
  }) => {
    await seedMember(AUTHOR_EMAIL, AUTHOR_NAME);
    await seedMember(FRIEND_EMAIL, FRIEND_NAME);
    await seedMutualFriends(AUTHOR_EMAIL, FRIEND_EMAIL);

    const secretVideoPost = await seedPost({
      authorEmail: AUTHOR_EMAIL,
      body: 'Công thức riêng tư kèm video',
      visibility: 'friends',
      status: 'published',
      video: { url: 'https://www.tiktok.com/@chef.linh/video/7123456789012345678' },
    });

    const publicVideoRecipePost = await seedPost({
      authorEmail: AUTHOR_EMAIL,
      body: 'Tomato egg soup with video walkthrough.',
      visibility: 'public',
      status: 'published',
      recipe: {
        title: 'Tomato Egg Soup',
        language: 'en',
        cuisineId: 'viet',
        servings: 2,
        ingredients: [{ ingredientId: 'trung-ga', amountText: '2', unitId: 'qua', role: 'main', optional: false }],
        steps: ['Cook gently for 5 minutes.'],
      },
      video: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
    });

    // AC6: Guest cannot see friends video in SSR/HTML and gets identical 404 to nonexistent post
    const friendsRes = await request.get(`/vi/posts/${secretVideoPost.id}`);
    const missingRes = await request.get('/vi/posts/999999');
    expect(friendsRes.status()).toBe(404);
    expect(missingRes.status()).toBe(404);

    const friendsHtml = await friendsRes.text();
    const missingHtml = await missingRes.text();
    expect(friendsHtml).not.toContain('7123456789012345678');
    expect(friendsHtml).not.toContain('@chef.linh');
    expect(friendsHtml).not.toContain('Công thức riêng tư kèm video');
    const parity = compare404Responses(
      normalize404Response({
        status: friendsRes.status(),
        headers: friendsRes.headers(),
        html: friendsHtml,
        postId: secretVideoPost.id,
      }),
      normalize404Response({
        status: missingRes.status(),
        headers: missingRes.headers(),
        html: missingHtml,
        postId: 999999,
      }),
    );
    expect(parity).toEqual({ equal: true, diffs: [] });

    // Mutual friend sees TikTok video card (no leak in SSR HTML)
    const friendCtx = await browser.newContext();
    const friendPage = await friendCtx.newPage();
    await loginViaUi(friendPage, FRIEND_EMAIL, 'vi');
    const friendSsrRes = await friendPage.request.get(`/vi/posts/${secretVideoPost.id}`);
    expect(friendSsrRes.status()).toBe(200);
    expect(await friendSsrRes.text()).not.toContain('7123456789012345678');

    await friendPage.goto(`/vi/posts/${secretVideoPost.id}`);
    await expect(friendPage.getByTestId('post-video-card')).toHaveAttribute('data-video-provider', 'tiktok');
    await friendCtx.close();

    // AC9: EN locale + responsive 375/768/1280 + axe 0 serious/critical + touch targets >= 44px + 0 overflow
    await loginViaUi(page, AUTHOR_EMAIL, 'en');
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      await page.goto(`/en/posts/${publicVideoRecipePost.id}`);
      await expect(page.getByTestId('post-video-play-btn')).toContainText('Watch YouTube video');
      await expectZeroOverflow(page, `detail-${vp.name}`);
      await expectTargetsAtLeast44(page, `detail-${vp.name}`);
      await expectAxeClean(page, `detail-${vp.name}`);

      await page.goto('/en/posts/new');
      await expect(page.locator('#post-video-url')).toBeVisible();
      await expectZeroOverflow(page, `editor-${vp.name}`);
      await expectTargetsAtLeast44(page, `editor-${vp.name}`);
      await expectAxeClean(page, `editor-${vp.name}`);

      if (vp.width === 375) {
        await page.goto(`/en/posts/${publicVideoRecipePost.id}`);
        await saveScreenshot(page, 'post-detail-video-en-375.png');
      }
    }
  });
});
