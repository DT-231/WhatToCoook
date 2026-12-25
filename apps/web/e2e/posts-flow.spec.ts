import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIResponse, type Page } from '@playwright/test';
import { compare404Responses, normalize404Response } from './post404Parity';

/**
 * T33 Community Posts UI E2E against deterministic in-memory MOCK backend in e2e/test-server.mjs.
 */
const API_BASE = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}`;
const SCREENSHOT_DIR =
  process.env.T33_SCREENSHOT_DIR ||
  path.resolve(__dirname, '..', '..', '..', 'specs', 'build', 'screenshots', 'T33');

const VIEWPORTS = [
  { width: 375, height: 812, name: 'mobile-375' },
  { width: 768, height: 1024, name: 'tablet-768' },
  { width: 1280, height: 900, name: 'desktop-1280' },
] as const;

const AUTHOR_EMAIL = 'author.t33@example.test';
const AUTHOR_NAME = 'Linh Bếp Nhà';
const FRIEND_EMAIL = 'friend.t33@example.test';
const FRIEND_NAME = 'Hoa Bạn Bếp';
const OUTSIDER_EMAIL = 'outsider.t33@example.test';
const OUTSIDER_NAME = 'Minh Người Lạ';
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

async function bumpPost(id: number, body: string, visibility = 'public') {
  const res = await fetch(`${API_BASE}/__e2e/bump-post`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, body, visibility }),
  });
  expect(res.ok).toBe(true);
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

async function readNormalized404(res: APIResponse, postId: number | string) {
  const html = await res.text();
  return {
    html,
    normalized: normalize404Response({
      status: res.status(),
      headers: res.headers(),
      html,
      postId,
    }),
  };
}

async function readHydrated404Dom(page: Page, postId: number | string) {
  const res = await page.goto(`/vi/posts/${postId}`);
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

test.describe('T33 Community Posts UI E2E', () => {
  test('AC1-AC4 & AC7 & AC9: auth redirect, create plain/recipe, field validation, removeRecipe confirm, 409 conflict, mid-edit 401 preservation, XSS plain text', async ({
    page,
  }) => {
    await seedMember(AUTHOR_EMAIL, AUTHOR_NAME);
    await page.setViewportSize({ width: 1280, height: 900 });

    // AC9: Unauthenticated visits /vi/posts/new -> login -> returns to /vi/posts/new
    await page.goto('/vi/posts/new');
    await expect(page).toHaveURL(/\/vi\/login\?next=%2Fvi%2Fposts%2Fnew/);
    await page.locator('#member-login-email').fill(AUTHOR_EMAIL);
    await page.locator('#member-login-password').fill(TEST_PASS);
    await page.getByRole('button', { name: 'Đăng nhập' }).click();
    await page.waitForURL(/\/vi\/posts\/new$/);

    // Screenshot plain share editor
    await expectZeroOverflow(page, 'editor-plain-1280');
    await expectTargetsAtLeast44(page, 'editor-plain-1280');
    await expectAxeClean(page, 'editor-plain-1280');
    await saveScreenshot(page, 'post-editor-plain-vi-1280.png');

    // AC1 & AC7: Create plain post with XSS payload -> renders strictly as plain text
    const xssPayload =
      'Chia sẻ <script>window.__xss=1</script> và <img src=x onerror="window.__xss=2"> và [link](javascript:alert(1))';
    await page.locator('#post-body-input').fill(xssPayload);
    await page.getByTestId('submit-post-btn').click();
    await page.waitForURL(/\/vi\/posts\/1$/);

    await expect(page.getByTestId('post-body').or(page.locator('[data-post-body="true"]'))).toContainText(
      '<script>window.__xss=1</script>',
    );
    expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    expect(await page.locator('[data-post-body="true"] script, [data-post-body="true"] img').count()).toBe(0);

    // AC1 & AC2 & AC3: Create post with recipe -> invalid fields keep data and do NOT downgrade
    await page.goto('/vi/posts/new');
    await page.locator('#post-body-input').fill('Công thức canh cà chua trứng dễ làm!');
    await page.getByTestId('toggle-recipe-switch').click();

    // Try submitting invalid recipe (empty title, servings 0, uncommitted text in ingredient, empty step)
    await page.locator('#post-recipe-servings').fill('0');
    await page.locator('#post-ing-0-combobox').fill('lá mắc mật ngoài danh mục');
    await page.getByTestId('submit-post-btn').click();

    await expect(page.getByTestId('post-submit-error-banner')).toBeVisible();
    await expect(page.locator('#post-recipe-title-error')).toBeVisible();
    await expect(page.locator('#post-recipe-servings-error')).toBeVisible();
    await expect(page.locator('#post-ing-0-combobox-error')).toBeVisible();
    await expect(page.locator('#post-step-0-error')).toBeVisible();
    await expect(page.getByTestId('toggle-recipe-switch')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#post-body-input')).toHaveValue('Công thức canh cà chua trứng dễ làm!');

    // AC3: Toggle off "Thêm công thức" -> confirm modal -> cancel keeps data; confirm clears
    await page.getByTestId('toggle-recipe-switch').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.locator('#disable-recipe-keep-btn').click();
    await expect(page.getByTestId('toggle-recipe-switch')).toHaveAttribute('aria-checked', 'true');
    await expect(page.locator('#post-recipe-servings')).toHaveValue('0');

    // Now fill valid recipe and submit
    await page.locator('#post-recipe-title').fill('Canh cà chua trứng nhà làm');
    await page.locator('#post-recipe-servings').fill('2');
    await page.locator('#post-ing-0-combobox').fill('trứng');
    await page.getByRole('listbox').getByRole('option').first().click();
    await page.locator('#post-ing-0-amount').fill('2');
    await page.locator('#post-ing-0-unit').selectOption('qua');
    await page.locator('#post-step-0-input').fill('Đánh trứng và nấu cùng cà chua.');

    await expectZeroOverflow(page, 'editor-recipe-1280');
    await expectAxeClean(page, 'editor-recipe-1280');
    await saveScreenshot(page, 'post-editor-recipe-vi-1280.png');

    // AC9: Mid-edit 401 session expiry -> preserves all entered data -> reauth modal -> resubmit works!
    await setFaultMode('post-401-once');
    await page.getByTestId('submit-post-btn').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.locator('#member-reauth-password').fill(TEST_PASS);
    await page.getByRole('dialog').getByRole('button', { name: 'Đăng nhập lại' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('#post-recipe-title')).toHaveValue('Canh cà chua trứng nhà làm');

    await page.getByTestId('submit-post-btn').click();
    await page.waitForURL(/\/vi\/posts\/2$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Canh cà chua trứng nhà làm');

    // AC4: Edit post #2 -> bump version externally -> 409 conflict banner -> test "Lưu bản của tôi"
    await page.goto('/vi/posts/2/edit');
    await expect(page.locator('#post-body-input')).toHaveValue('Công thức canh cà chua trứng dễ làm!');

    await bumpPost(2, 'Bản mới từ thiết bị khác lúc 21:14', 'friends');
    await page.locator('#post-body-input').fill('Bản của tôi muốn giữ lại');
    await page.getByTestId('submit-post-btn').click();

    const conflictBanner = page.getByTestId('post-conflict-banner');
    await expect(conflictBanner).toBeVisible();
    await expect(conflictBanner).toContainText('Bản mới từ thiết bị khác lúc 21:14');
    await saveScreenshot(page, 'post-edit-conflict-vi-1280.png');

    // Explicit user action "Lưu bản của tôi" submits with new version and succeeds
    await page.getByTestId('conflict-save-mine-btn').click();
    await page.waitForURL(/\/vi\/posts\/2$/);
    await expect(page.locator('[data-post-body="true"]')).toHaveText('Bản của tôi muốn giữ lại');

    // Also test "Tải bản mới nhất" on conflict + AC3 removeRecipe=true on edit
    await page.goto('/vi/posts/2/edit');
    await expect(page.locator('#post-body-input')).toHaveValue('Bản của tôi muốn giữ lại');
    await expect(page.locator('#post-body-input')).toBeVisible();
    await expect(page.locator('#post-body-input')).toBeEnabled();
    await bumpPost(2, 'Bản mới nhất từ tab B', 'public');
    await page.locator('#post-body-input').fill('Sửa cũ tab A');
    await page.getByTestId('submit-post-btn').click();
    await expect(page.getByTestId('post-conflict-banner')).toBeVisible();

    await page.getByTestId('conflict-load-latest-btn').click();
    await expect(page.locator('#post-body-input')).toHaveValue('Bản mới nhất từ tab B');

    // Now turn off "Thêm công thức" -> confirm -> saves with removeRecipe: true
    await page.getByTestId('toggle-recipe-switch').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByTestId('confirm-disable-recipe-btn').click();

    const putReqPromise = page.waitForRequest(
      (req) => req.url().endsWith('/api/member/posts/2') && req.method() === 'PUT',
    );
    await page.getByTestId('submit-post-btn').click();
    const putReq = await putReqPromise;
    const putJson = JSON.parse(putReq.postData() || '{}') as { removeRecipe?: boolean; recipe?: unknown };
    expect(putJson.removeRecipe).toBe(true);
    expect(putJson.recipe).toBeNull();
    await page.waitForURL(/\/vi\/posts\/2$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Bài chia sẻ');
  });

  test('AC5: My posts cursor pagination, hidden post notice, quick visibility, delete confirm, empty vs error states', async ({
    page,
  }) => {
    await seedMember(AUTHOR_EMAIL, AUTHOR_NAME);
    // Seed 22 posts so cursor pagination ("Tải thêm") triggers cleanly
    for (let i = 1; i <= 21; i++) {
      await seedPost({
        authorEmail: AUTHOR_EMAIL,
        body: `Bài viết số ${i}`,
        visibility: i % 2 === 0 ? 'friends' : 'public',
        status: 'published',
      });
    }
    const hiddenSeed = await seedPost({
      authorEmail: AUTHOR_EMAIL,
      body: 'SECRET_HIDDEN_BODY_MUST_NOT_APPEAR',
      visibility: 'public',
      status: 'hidden',
    });

    await loginViaUi(page, AUTHOR_EMAIL, 'vi');
    await page.goto('/vi/my-posts');

    // Hidden post shows notice, NEVER shows secret body
    await expect(page.getByTestId(`hidden-notice-${hiddenSeed.id}`)).toBeVisible();
    await expect(page.getByText('SECRET_HIDDEN_BODY_MUST_NOT_APPEAR')).toHaveCount(0);

    // First page has 20 items; load more fetches remaining 2 without duplicates
    await expect(page.locator('[data-my-post-id]')).toHaveCount(20);
    await saveScreenshot(page, 'my-posts-vi-1280.png');
    await expectZeroOverflow(page, 'my-posts-1280');
    await expectAxeClean(page, 'my-posts-1280');

    const loadMoreResPromise = page.waitForResponse(
      (res) =>
        res.request().method() === 'GET' &&
        res.url().includes('/api/member/posts?') &&
        res.url().includes('cursor='),
    );
    await page.getByTestId('my-posts-load-more').click();
    const loadMoreRes = await loadMoreResPromise;
    expect(loadMoreRes.status()).toBe(200);
    await expect(page.locator('[data-my-post-id]')).toHaveCount(22);
    await expect(page.getByTestId('my-posts-end')).toBeVisible();

    // QA02-R2 & QA02-R3: Proxy rejects invalid query values & empty separators via raw HTTP before reaching backend
    for (const badQuery of [
      '/api/member/posts?mine=false',
      '/api/member/posts?mine=true&size=007',
      '/api/member/posts?mine=true&size=101',
      '/api/member/posts?mine=true&cursor=%00',
      '/api/member/posts?mine=true&cursor=%252F',
      '/api/member/posts?mine=true&cursor=%23fragment',
      '/api/member/posts?&&',
      '/api/member/posts?&',
      '/api/member/posts?&mine=true',
      '/api/member/posts?mine=true&',
      '/api/member/posts?mine=true&&size=1',
      '/api/member/posts?mine=true&size=1&',
      '/api/member/posts?=',
      '/api/member/posts?mine',
      '/api/member/posts?mine=&size=',
    ]) {
      const badRes = await page.request.get(badQuery);
      expect(badRes.status(), badQuery).toBe(400);
      const badBody = (await badRes.json()) as { code?: string };
      expect(badBody.code, badQuery).toBe('INVALID_QUERY');
    }

    // Raw node:http check (without Playwright client normalization) for production HTTP runtime QA02-R3
    const webUrl = new URL(page.url());
    for (const rawPath of ['/api/member/posts?&&', '/api/member/posts?mine=true&&size=1']) {
      const rawRes = await new Promise<{ status: number; body: string }>((resolve, reject) => {
        const req = http.get(
          {
            host: webUrl.hostname,
            port: Number(webUrl.port),
            path: rawPath,
            headers: { Host: webUrl.host },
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
      });
      expect(rawRes.status, rawPath).toBe(400);
      expect((JSON.parse(rawRes.body) as { code?: string }).code, rawPath).toBe('INVALID_QUERY');
    }

    // QA02-R4-01 (đã bác bỏ): /api/member/posts/?&& được Next 308 về URL sạch (/api/member/posts) và không đẩy query rác lên upstream
    const trailingSlashRes = await new Promise<{ status: number; location: string | undefined }>((resolve, reject) => {
      const req = http.get(
        {
          host: webUrl.hostname,
          port: Number(webUrl.port),
          path: '/api/member/posts/?&&',
          headers: { Host: webUrl.host },
        },
        (res) => {
          res.resume();
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              location: typeof res.headers.location === 'string' ? res.headers.location : undefined,
            }),
          );
        },
      );
      req.on('error', reject);
    });
    expect(trailingSlashRes.status).toBe(308);
    expect(trailingSlashRes.location).toBe('/api/member/posts');

    // Reversed valid order (size=1&mine=true) still succeeds and normalizes cleanly
    const reversedRes = await page.request.get('/api/member/posts?size=1&mine=true');
    expect(reversedRes.status()).toBe(200);
    const reversedJson = (await reversedRes.json()) as { items?: unknown[] };
    expect(Array.isArray(reversedJson.items) && reversedJson.items.length === 1).toBe(true);

    // Quick visibility change on a published post
    const firstPublishedId = 21;
    await page.getByTestId(`visibility-post-btn-${firstPublishedId}`).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.locator('[data-visibility-option="private"]').click();
    await page.getByTestId('save-visibility-btn').click();
    await expect(page.getByTestId(`visibility-post-btn-${firstPublishedId}`)).toContainText('Chỉ mình tôi');

    // Delete with confirmation
    await page.getByTestId(`delete-post-btn-${firstPublishedId}`).click();
    await expect(page.getByRole('dialog')).toContainText('Xóa bài này?');
    await page.getByTestId('confirm-delete-post-btn').click();
    await expect(page.locator(`[data-my-post-id="${firstPublishedId}"]`)).toHaveCount(0);

    // Error state (MSG-03) vs Empty state
    await resetMockData();
    await seedMember(AUTHOR_EMAIL, AUTHOR_NAME);
    await loginViaUi(page, AUTHOR_EMAIL, 'vi');
    await setFaultMode('post-503-once');
    await page.goto('/vi/my-posts');
    await expect(page.getByTestId('my-posts-load-error')).toContainText('Chưa tải được dữ liệu. Thử lại.');
    await page.getByTestId('my-posts-load-error').getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByTestId('my-posts-empty')).toBeVisible();
  });

  test('AC6: Public SSR SEO, non-public noindex + no-store + zero SSR leakage, identical 404 HTML/status for unauthorized vs nonexistent', async ({
    browser,
    page,
    request,
  }) => {
    await seedMember(AUTHOR_EMAIL, AUTHOR_NAME);
    await seedMember(FRIEND_EMAIL, FRIEND_NAME);
    await seedMember(OUTSIDER_EMAIL, OUTSIDER_NAME);
    await seedMutualFriends(AUTHOR_EMAIL, FRIEND_EMAIL);

    const publicPost = await seedPost({
      authorEmail: AUTHOR_EMAIL,
      body: 'PUBLIC_SSR_BODY_VISIBLE',
      visibility: 'public',
      status: 'published',
      recipe: {
        title: 'Món Công Khai E2E',
        language: 'vi',
        cuisineId: 'viet',
        servings: 2,
        ingredients: [{ ingredientId: 'trung-ga', amountText: '2', unitId: 'qua', role: 'main', optional: false }],
        steps: ['Nấu chín đều.'],
      },
    });
    const friendsPost = await seedPost({
      authorEmail: AUTHOR_EMAIL,
      body: 'FRIENDS_ONLY_SECRET_BODY_E2E',
      visibility: 'friends',
      status: 'published',
    });
    const privatePost = await seedPost({
      authorEmail: AUTHOR_EMAIL,
      body: 'PRIVATE_ONLY_SECRET_BODY_E2E',
      visibility: 'private',
      status: 'published',
    });

    // 1. Guest views public post SSR -> 200, canonical, content present
    const pubRes = await request.get(`/vi/posts/${publicPost.id}`);
    expect(pubRes.status()).toBe(200);
    const pubHtml = await pubRes.text();
    expect(pubHtml).toContain('PUBLIC_SSR_BODY_VISIBLE');
    expect(pubHtml).toContain('rel="canonical"');

    // 2. Guest requests friendsPost, privatePost, and nonexistent 999999 -> identical 404 status, allowlisted headers, static HTML, sorted RSC records & hydrated DOM
    const guestFriendsRes = await request.get(`/vi/posts/${friendsPost.id}`);
    const guestPrivateRes = await request.get(`/vi/posts/${privatePost.id}`);
    const guestMissingRes = await request.get('/vi/posts/999999');
    expect(guestFriendsRes.status()).toBe(404);
    expect(guestPrivateRes.status()).toBe(404);
    expect(guestMissingRes.status()).toBe(404);

    const guestFriends = await readNormalized404(guestFriendsRes, friendsPost.id);
    const guestPrivate = await readNormalized404(guestPrivateRes, privatePost.id);
    const guestMissing = await readNormalized404(guestMissingRes, 999999);

    expect(guestFriends.html).not.toContain('FRIENDS_ONLY_SECRET_BODY_E2E');
    expect(guestFriends.html).not.toContain(AUTHOR_NAME);
    expect(guestPrivate.html).not.toContain('PRIVATE_ONLY_SECRET_BODY_E2E');
    expect(guestPrivate.html).not.toContain(AUTHOR_NAME);
    expect(compare404Responses(guestFriends.normalized, guestMissing.normalized)).toEqual({ equal: true, diffs: [] });
    expect(compare404Responses(guestPrivate.normalized, guestMissing.normalized)).toEqual({ equal: true, diffs: [] });

    const guestMissingDom = await readHydrated404Dom(page, 999999);
    expect(await readHydrated404Dom(page, friendsPost.id)).toEqual(guestMissingDom);
    expect(await readHydrated404Dom(page, privatePost.id)).toEqual(guestMissingDom);

    // 3. Outsider (logged in) requests friendsPost vs nonexistent -> identical 404 status, headers, HTML, sorted RSC records & hydrated DOM
    const outsiderCtx = await browser.newContext();
    const outsiderPage = await outsiderCtx.newPage();
    await loginViaUi(outsiderPage, OUTSIDER_EMAIL, 'vi');
    const outFriendsRes = await outsiderPage.request.get(`/vi/posts/${friendsPost.id}`);
    const outMissingRes = await outsiderPage.request.get('/vi/posts/999999');
    expect(outFriendsRes.status()).toBe(404);
    expect(outMissingRes.status()).toBe(404);

    const outFriends = await readNormalized404(outFriendsRes, friendsPost.id);
    const outMissing = await readNormalized404(outMissingRes, 999999);
    expect(outFriends.html).not.toContain('FRIENDS_ONLY_SECRET_BODY_E2E');
    expect(outFriends.html).not.toContain(AUTHOR_NAME);
    expect(compare404Responses(outFriends.normalized, outMissing.normalized)).toEqual({ equal: true, diffs: [] });
    expect(await readHydrated404Dom(outsiderPage, friendsPost.id)).toEqual(
      await readHydrated404Dom(outsiderPage, 999999),
    );
    await outsiderCtx.close();

    // 4. Mutual friend views friendsPost -> SSR HTML has NO secret body + has noindex + no-store, client renders body!
    const friendCtx = await browser.newContext();
    const friendPage = await friendCtx.newPage();
    await loginViaUi(friendPage, FRIEND_EMAIL, 'vi');
    const friendRawRes = await friendPage.request.get(`/vi/posts/${friendsPost.id}`);
    expect(friendRawRes.status()).toBe(200);
    expect(friendRawRes.headers()['cache-control']).toContain('no-store');
    const friendSsrHtml = await friendRawRes.text();
    expect(friendSsrHtml).not.toContain('FRIENDS_ONLY_SECRET_BODY_E2E');
    expect(friendSsrHtml).toMatch(/noindex/i);

    await friendPage.goto(`/vi/posts/${friendsPost.id}`);
    await expect(friendPage.locator('[data-post-body="true"]')).toHaveText('FRIENDS_ONLY_SECRET_BODY_E2E');

    // Break mutual friendship -> reload returns 404
    await seedMutualFriends(AUTHOR_EMAIL, FRIEND_EMAIL, true);
    const brokenRes = await friendPage.goto(`/vi/posts/${friendsPost.id}`);
    expect(brokenRes?.status()).toBe(404);
    await friendCtx.close();

    // 5. Sitemap never includes any non-public post
    const sitemapRes = await request.get('/sitemap.xml');
    expect(sitemapRes.status()).toBe(200);
    const sitemapXml = await sitemapRes.text();
    expect(sitemapXml).not.toContain(`/posts/${friendsPost.id}`);
    expect(sitemapXml).not.toContain(`/posts/${privatePost.id}`);
  });

  test('QA01 & QA03: Private detail network abort shows MSG-03 + Retry and recovers; VisibilitySelector supports radiogroup keyboard in editor and modal', async ({
    page,
  }) => {
    await seedMember(AUTHOR_EMAIL, AUTHOR_NAME);
    const privatePost = await seedPost({
      authorEmail: AUTHOR_EMAIL,
      body: 'PRIVATE_RETRY_RECOVERY_BODY',
      visibility: 'private',
      status: 'published',
    });
    await loginViaUi(page, AUTHOR_EMAIL, 'vi');

    // QA01: Abort first GET /api/member/posts/{id} -> must show MSG-03 + Retry (NOT 404), then retry succeeds
    let abortNext = true;
    await page.route(`**/api/member/posts/${privatePost.id}`, async (route) => {
      if (route.request().method() === 'GET' && abortNext) {
        abortNext = false;
        await route.abort();
        return;
      }
      await route.continue();
    });

    await page.goto(`/vi/posts/${privatePost.id}`);
    const errorCard = page.getByTestId('member-post-load-error');
    await expect(errorCard).toBeVisible();
    await expect(errorCard).toContainText('Chưa tải được dữ liệu. Thử lại.');
    await expect(page.locator('[data-post-not-found="true"]')).toHaveCount(0);

    await errorCard.getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.locator('[data-post-body="true"]')).toHaveText('PRIVATE_RETRY_RECOVERY_BODY');
    await page.unroute(`**/api/member/posts/${privatePost.id}`);

    // QA03: Editor VisibilitySelector roving tabindex + Arrow/Home/End keyboard interaction
    await page.goto('/vi/posts/new');
    const pubRadio = page.locator('[data-visibility-option="public"]');
    const friendsRadio = page.locator('[data-visibility-option="friends"]');
    const privateRadio = page.locator('[data-visibility-option="private"]');

    await expect(pubRadio).toHaveAttribute('tabindex', '0');
    await expect(friendsRadio).toHaveAttribute('tabindex', '-1');
    await expect(privateRadio).toHaveAttribute('tabindex', '-1');

    await pubRadio.focus();
    await page.keyboard.press('ArrowRight');
    await expect(friendsRadio).toBeFocused();
    await expect(friendsRadio).toHaveAttribute('aria-checked', 'true');
    await expect(friendsRadio).toHaveAttribute('tabindex', '0');
    await expect(pubRadio).toHaveAttribute('tabindex', '-1');

    await page.keyboard.press('ArrowDown');
    await expect(privateRadio).toBeFocused();
    await expect(privateRadio).toHaveAttribute('aria-checked', 'true');

    await page.keyboard.press('Home');
    await expect(pubRadio).toBeFocused();
    await expect(pubRadio).toHaveAttribute('aria-checked', 'true');

    await page.keyboard.press('End');
    await expect(privateRadio).toBeFocused();
    await expect(privateRadio).toHaveAttribute('aria-checked', 'true');

    await page.keyboard.press('ArrowUp');
    await expect(friendsRadio).toBeFocused();
    await expect(friendsRadio).toHaveAttribute('aria-checked', 'true');

    await page.keyboard.press('ArrowLeft');
    await expect(pubRadio).toBeFocused();
    await expect(pubRadio).toHaveAttribute('aria-checked', 'true');

    // QA03: ChangeVisibilityModal in /vi/my-posts also supports standard radiogroup keyboard interaction
    await page.goto('/vi/my-posts');
    await page.getByTestId(`visibility-post-btn-${privatePost.id}`).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    const modalPrivate = dialog.locator('[data-visibility-option="private"]');
    const modalPublic = dialog.locator('[data-visibility-option="public"]');
    const modalFriends = dialog.locator('[data-visibility-option="friends"]');
    await expect(modalPrivate).toHaveAttribute('tabindex', '0');
    await expect(modalPublic).toHaveAttribute('tabindex', '-1');
    await expect(modalFriends).toHaveAttribute('tabindex', '-1');

    await modalPrivate.focus();
    await page.keyboard.press('ArrowLeft');
    await expect(modalFriends).toBeFocused();
    await expect(modalFriends).toHaveAttribute('aria-checked', 'true');
    await expect(modalFriends).toHaveAttribute('tabindex', '0');
    await expect(modalPrivate).toHaveAttribute('tabindex', '-1');

    await dialog.getByTestId('save-visibility-btn').click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId(`visibility-post-btn-${privatePost.id}`)).toContainText('Bạn bè');
  });

  test('AC10: Responsive 375/768/1280, VI/EN, zero overflow, >=44px targets, and axe WCAG 2.1 AA clean', async ({
    page,
  }) => {
    await seedMember(AUTHOR_EMAIL, AUTHOR_NAME);
    const post = await seedPost({
      authorEmail: AUTHOR_EMAIL,
      body: 'Bữa tối ngon lành với canh cà chua trứng.',
      visibility: 'public',
      status: 'published',
      recipe: {
        title: 'Canh cà chua trứng',
        language: 'vi',
        cuisineId: 'viet',
        servings: 2,
        ingredients: [{ ingredientId: 'trung-ga', amountText: '2', unitId: 'qua', role: 'main', optional: false }],
        steps: ['Nấu sôi và nêm vừa ăn.'],
      },
    });
    await loginViaUi(page, AUTHOR_EMAIL, 'vi');

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const locale of ['vi', 'en'] as const) {
        for (const route of [`/${locale}/posts/new`, `/${locale}/my-posts`, `/${locale}/posts/${post.id}`]) {
          await page.goto(route);
          await expect(page.locator('#main-content')).toBeVisible();
          // Wait for client lists/controls to finish loading
          await page.waitForTimeout(150);
          await expectZeroOverflow(page, `${vp.name}${route}`);
          await expectTargetsAtLeast44(page, `${vp.name}${route}`);
          await expectAxeClean(page, `${vp.name}${route}`);
        }
      }
      if (vp.width !== 1280) {
        await page.goto('/vi/my-posts');
        await page.waitForTimeout(150);
        await saveScreenshot(page, `my-posts-vi-${vp.name}.png`);
        await page.goto('/vi/posts/new');
        await saveScreenshot(page, `post-editor-vi-${vp.name}.png`);
        await page.goto(`/vi/posts/${post.id}`);
        await saveScreenshot(page, `post-detail-vi-${vp.name}.png`);
      } else {
        await page.goto(`/vi/posts/${post.id}`);
        await saveScreenshot(page, `post-detail-vi-desktop-1280.png`);
      }
    }
  });
});
