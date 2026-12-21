import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const API_BASE = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}`;
const SCREENSHOT_DIR = path.resolve(process.cwd(), '..', '..', 'specs', 'build', 'screenshots', 'T19');

const VIEWPORTS = [
  { width: 375, height: 812, name: 'mobile-375' },
  { width: 768, height: 1024, name: 'tablet-768' },
  { width: 1280, height: 900, name: 'desktop-1280' },
] as const;

async function resetMockPolicies() {
  const res = await fetch(`${API_BASE}/__e2e/reset-policies`, { method: 'POST' });
  expect(res.ok).toBe(true);
}

async function setFaultMode(
  mode: 'normal' | 'policy-503' | 'policy-503-once' | 'admin-policy-detail-503' | 'admin-policy-version-503',
) {
  const res = await fetch(`${API_BASE}/__e2e/mode`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  expect(res.ok).toBe(true);
}

async function saveScreenshot(page: Page, name: string) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, name), fullPage: false });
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
      document.querySelectorAll('a, button, input, select, textarea, [role="button"]'),
    );
    const bad: Array<{ tag: string; text: string; width: number; height: number }> = [];
    for (const el of els) {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') continue;
      if (el.classList.contains('sr-only')) continue;
      // WCAG 2.5.5/2.5.8 inline exception: links embedded inside running prose paragraphs/lists
      if (el.tagName === 'A' && el.closest('[data-policy-body="true"] p, [data-policy-body="true"] li')) {
        continue;
      }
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
  expect(results.violations, `${label}: axe violations`).toEqual([]);
}

async function loginAsAdmin(page: Page) {
  await page.goto('/admin/login');
  await page.getByLabel('Tài khoản quản trị').fill('e2e-admin');
  await page.getByLabel('Mật khẩu').fill('e2e-test-pass-15ch');
  await page.getByRole('button', { name: 'Đăng nhập quản trị' }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

test.describe('T19 policy pages end-to-end (public + admin VI/EN + DTM)', () => {
  test.beforeEach(async () => {
    await setFaultMode('normal');
    await resetMockPolicies();
  });

  test('enforces unpublished 404, real 500 on upstream failure, draft isolation, safe XSS rejection, publish, footer links, and 375/768/1280 DTM', async ({
    page,
  }) => {
    // 1. Unpublished: footer has no dead policy links, /vi/policies/terms -> 404 MSG-04
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/vi');
    await expect(page.locator('footer')).not.toContainText('Điều khoản sử dụng');
    await expect(page.locator('footer')).not.toContainText('Quyền riêng tư');

    const unpubRes = await page.goto('/vi/policies/terms');
    expect(unpubRes?.status()).toBe(404);
    await expect(page.getByText('Nội dung không còn khả dụng.')).toBeVisible();

    // 2. Backend 503 -> true HTTP 500 + MSG-03 (never fake 404)
    await setFaultMode('policy-503');
    const errRes = await page.goto('/vi/policies/terms');
    expect(errRes?.status()).toBe(500);
    await expect(page.getByText('Chưa tải được dữ liệu. Thử lại.')).toBeVisible();
    await setFaultMode('normal');

    // 3. Login PO -> /admin/policies -> toggle VI/EN UI -> 2 rows only
    await loginAsAdmin(page);
    await page.getByRole('link', { name: 'Chính sách' }).click();
    await expect(page).toHaveURL(/\/admin\/policies$/);
    await expect(page.getByRole('heading', { name: 'Chính sách' })).toBeVisible();
    await expect(page.getByText('2 loại chính sách')).toBeVisible();
    await expect(page.getByText('Quy định cộng đồng')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Xem công khai' })).toHaveCount(0);

    await expect(page.getByRole('button', { name: 'Làm mới' })).toBeVisible();
    await page.locator('[data-policy-ui-switch="true"]').click();
    await expect(page.getByRole('heading', { name: 'Policies' })).toBeVisible();
    await expect(page.getByText('2 policy types')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Làm mới' })).toHaveCount(0);
    await page.locator('[data-policy-ui-switch="true"]').click();
    await expect(page.getByRole('heading', { name: 'Chính sách' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Làm mới' })).toBeVisible();

    // Capture admin list across 1280 / 768 / 375
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await expectZeroOverflow(page, `admin-list-${vp.name}`);
      await expectTargetsAtLeast44(page, `admin-list-${vp.name}`);
      await expectAxeClean(page, `admin-list-${vp.name}`);
      await saveScreenshot(page, `admin-list-${vp.name}.png`);
    }

    // 4. Open editor for terms -> verify FE validation blocks HTML/unsafe URLs -> save draft -> public still 404
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator('a[href="/admin/policies/terms"]').first().click();
    await expect(page).toHaveURL(/\/admin\/policies\/terms$/);

    await page.locator('#policy-title-input').fill('Điều khoản thử nghiệm E2E');
    await page.locator('#policy-body-input').fill('Đoạn <script>alert(1)</script>');
    await page.getByRole('button', { name: 'Lưu nháp' }).click();
    await expect(page.locator('#policy-body-error')).toBeVisible();

    await page
      .locator('#policy-body-input')
      .fill(
        '## 1. Giới thiệu thử nghiệm\nNội dung kiểm thử [liên kết an toàn](https://example.org/help).\n\n- Mục thử nghiệm một\n- Mục thử nghiệm hai',
      );
    await page.locator('#policy-summary-input').fill('Tạo nháp kiểm thử E2E');
    await page.getByRole('button', { name: 'Lưu nháp' }).click();
    await expect(page.getByText('Đã lưu bản nháp.')).toBeVisible();

    // Check editor screenshots at 1280 / 768 / 375
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await expectZeroOverflow(page, `admin-editor-${vp.name}`);
      await expectTargetsAtLeast44(page, `admin-editor-${vp.name}`);
      await expectAxeClean(page, `admin-editor-${vp.name}`);
      await saveScreenshot(page, `admin-editor-${vp.name}.png`);
    }

    // Public still returns 404 when only draft exists
    await page.setViewportSize({ width: 1280, height: 900 });
    const draftOnlyRes = await page.goto('/vi/policies/terms');
    expect(draftOnlyRes?.status()).toBe(404);

    // 5. Open admin preview -> verify draft banner + safe rendered markdown + DTM
    await page.goto('/admin/policies/terms/preview');
    await expect(page.locator('[data-policy-preview-banner="true"]')).toContainText('Đang xem trước bản nháp');
    await expect(page.locator('[data-policy-body="true"] a[href="https://example.org/help"]')).toBeVisible();
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await expectZeroOverflow(page, `admin-preview-${vp.name}`);
      await expectTargetsAtLeast44(page, `admin-preview-${vp.name}`);
      await expectAxeClean(page, `admin-preview-${vp.name}`);
      await saveScreenshot(page, `admin-preview-${vp.name}.png`);
    }

    // 6. Publish terms -> verify public /vi/policies/terms -> 200, Footer only shows terms (not unpublished privacy)
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/admin/policies/terms');
    await page.getByRole('button', { name: 'Công bố ngay' }).click();
    await page.getByRole('button', { name: 'Xác nhận công bố' }).click();
    await expect(page.getByText('Đã công bố phiên bản v1 thành công.')).toBeVisible();

    await page.goto('/vi');
    await expect(page.locator('footer a[href="/vi/policies/terms"]')).toBeVisible();
    await expect(page.locator('footer a[href="/vi/policies/privacy"]')).toHaveCount(0);

    // 7. Publish privacy -> verify switching between terms and privacy + /en/policies/terms VI content
    await page.goto('/admin/policies/privacy');
    await page.locator('#policy-title-input').fill('Quyền riêng tư thử nghiệm E2E');
    await page
      .locator('#policy-body-input')
      .fill('## 1. Dữ liệu thử nghiệm\nKhông thu thập ngoài phạm vi kiểm thử.');
    await page.getByRole('button', { name: 'Công bố ngay' }).click();
    await page.getByRole('button', { name: 'Xác nhận công bố' }).click();
    await expect(page.getByText('Đã công bố phiên bản v1 thành công.')).toBeVisible();

    await page.goto('/vi/policies/terms');
    await expect(page.getByRole('heading', { level: 1, name: 'Điều khoản thử nghiệm E2E' })).toBeVisible();
    await expect(page.locator('a[href="/vi/policies/privacy"]').first()).toBeVisible();

    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await expectZeroOverflow(page, `public-terms-${vp.name}`);
      await expectTargetsAtLeast44(page, `public-terms-${vp.name}`);
      await expectAxeClean(page, `public-terms-${vp.name}`);
      await saveScreenshot(page, `public-terms-${vp.name}.png`);
    }

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator('a[href="/vi/policies/privacy"]').first().click();
    await expect(page).toHaveURL(/\/vi\/policies\/privacy$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Quyền riêng tư thử nghiệm E2E' })).toBeVisible();

    await page.goto('/en/policies/terms');
    await expect(page.getByRole('heading', { level: 1, name: 'Điều khoản thử nghiệm E2E' })).toBeVisible();
    await expect(page.getByText('Vietnamese only')).toBeVisible();
  });

  test('QA01/QA02/QA03 regressions: restored stale draft save+publish 409, >2000 blocks full render, and admin SSR 500', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await loginAsAdmin(page);

    // 1. QA01: Restored stale draft retains original basePageVersion for BOTH save draft and publish
    await page.goto('/admin/policies/terms');
    await page.locator('#policy-title-input').fill('LOCAL_STALE_TITLE_V0');
    await page.locator('#policy-body-input').fill('## 1. Nháp cũ\nNội dung chưa lưu của tab A.');
    await expect(page.getByText(/Đã khôi phục nội dung đang soạn trên trình duyệt\./)).toBeVisible();

    // Simulate another session saving version 1 on server while local draft still has basePageVersion=0
    const csrfRes = await page.request.get('/api/auth/csrf');
    expect(csrfRes.ok()).toBe(true);
    const csrfJson = (await csrfRes.json()) as { token: string };
    const concurrentSaveRes = await page.request.put('/api/admin/policies/terms/draft', {
      headers: {
        'Content-Type': 'application/json',
        'X-XSRF-TOKEN': csrfJson.token,
      },
      data: {
        version: 0,
        title: 'SERVER_NEWER_TITLE_V1',
        bodyMarkdown: '## 1. Bản mới hơn\nNội dung mới trên máy chủ.',
        changeSummary: 'Tab B cập nhật trước',
      },
    });
    expect(concurrentSaveRes.status()).toBe(200);

    // Reload editor: SSR now loads pageVersion=1 while restored sessionStorage draft still has basePageVersion=0
    await page.reload();
    await expect(page.locator('#policy-title-input')).toHaveValue('LOCAL_STALE_TITLE_V0');
    await expect(page.getByText(/đang sửa từ phiên bản trang 0, máy chủ hiện ở 1/)).toBeVisible();

    const draftPutPromise = page.waitForRequest(
      (req) => req.url().endsWith('/api/admin/policies/terms/draft') && req.method() === 'PUT',
    );
    const draftRespPromise = page.waitForResponse(
      (res) => res.url().endsWith('/api/admin/policies/terms/draft') && res.request().method() === 'PUT',
    );
    await page.getByRole('button', { name: 'Lưu nháp' }).click();
    const draftPutReq = await draftPutPromise;
    const draftResp = await draftRespPromise;
    expect(JSON.parse(draftPutReq.postData() || '{}').version).toBe(0);
    expect(draftResp.status()).toBe(409);

    const publishPostPromise = page.waitForRequest(
      (req) => req.url().endsWith('/api/admin/policies/terms/publish') && req.method() === 'POST',
    );
    const publishRespPromise = page.waitForResponse(
      (res) => res.url().endsWith('/api/admin/policies/terms/publish') && res.request().method() === 'POST',
    );
    await page.getByRole('button', { name: 'Công bố ngay' }).click();
    await page.getByRole('button', { name: 'Xác nhận công bố' }).click();
    const publishPostReq = await publishPostPromise;
    const publishResp = await publishRespPromise;
    expect(JSON.parse(publishPostReq.postData() || '{}').version).toBe(0);
    expect(publishResp.status()).toBe(409);

    // Verify server newer draft was NOT overwritten and nothing was published
    const verifyDetailRes = await page.request.get('/api/admin/policies/terms');
    expect(verifyDetailRes.ok()).toBe(true);
    const verifyDetail = (await verifyDetailRes.json()) as {
      pageVersion: number;
      published: unknown;
      draft: { title: string };
    };
    expect(verifyDetail.pageVersion).toBe(1);
    expect(verifyDetail.published).toBeNull();
    expect(verifyDetail.draft.title).toBe('SERVER_NEWER_TITLE_V1');

    // Explicit reload latest -> confirm discard -> loads server version 1
    await page.getByRole('button', { name: 'Tải lại bản mới nhất' }).click();
    await page.getByRole('button', { name: 'Tải bản mới nhất' }).click();
    await expect(page.locator('#policy-title-input')).toHaveValue('SERVER_NEWER_TITLE_V1');

    // 2. QA02: Publish > 2,000 blocks and verify full tail renders on public and admin preview
    const longHeadings = Array.from({ length: 2001 }, (_, idx) => `# Mục ${idx + 1}`).join('\n');
    const longBody = `${longHeadings}\n\nĐoạn kết thúc đầy đủ sau 2001 tiêu đề.\n\n- Mục danh sách cuối E2E`;
    await page.locator('#policy-title-input').fill('Điều khoản 2001 khối E2E');
    await page.locator('#policy-body-input').fill(longBody);
    await page.getByRole('button', { name: 'Công bố ngay' }).click();
    await page.getByRole('button', { name: 'Xác nhận công bố' }).click();
    await expect(page.getByText('Đã công bố phiên bản v1 thành công.')).toBeVisible();

    await page.goto('/admin/policies/terms/preview?versionId=1');
    await expect(page.locator('[data-policy-body="true"]')).toContainText('Mục 2001');
    await expect(page.locator('[data-policy-body="true"]')).toContainText(
      'Đoạn kết thúc đầy đủ sau 2001 tiêu đề.',
    );
    await expect(page.locator('[data-policy-body="true"]')).toContainText('Mục danh sách cuối E2E');

    await page.goto('/vi/policies/terms');
    await expect(page.locator('[data-policy-body="true"]')).toContainText('Mục 2001');
    await expect(page.locator('[data-policy-body="true"]')).toContainText(
      'Đoạn kết thúc đầy đủ sau 2001 tiêu đề.',
    );
    await expect(page.locator('[data-policy-body="true"]')).toContainText('Mục danh sách cuối E2E');

    // 3. QA03: Admin policy SSR returns true HTTP 500 on backend data failure (editor, preview, versionId preview)
    await setFaultMode('admin-policy-detail-503');
    const editor500 = await page.goto('/admin/policies/terms');
    expect(editor500?.status()).toBe(500);
    await expect(page.getByText('Có sự cố tạm thời')).toBeVisible();

    const preview500 = await page.goto('/admin/policies/terms/preview');
    expect(preview500?.status()).toBe(500);
    await expect(page.getByText('Có sự cố tạm thời')).toBeVisible();

    await setFaultMode('admin-policy-version-503');
    const versionPreview500 = await page.goto('/admin/policies/terms/preview?versionId=1');
    expect(versionPreview500?.status()).toBe(500);
    await expect(page.getByText('Có sự cố tạm thời')).toBeVisible();

    await setFaultMode('normal');
    const recovered = await page.goto('/admin/policies/terms/preview?versionId=1');
    expect(recovered?.status()).toBe(200);
  });

  test('QA05 regression: English policy list/editor common controls, modals, pagination, error fallback, and VI toggle draft retention', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await loginAsAdmin(page);

    // 1. Policy list in EN: Refresh, 503 Retry, 401 sessionExpiredReload + Retry
    await page.goto('/admin/policies');
    await expect(page.getByRole('button', { name: 'Làm mới' })).toBeVisible();
    await page.locator('[data-policy-ui-switch="true"]').click();
    await expect(page.getByRole('heading', { name: 'Policies' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refresh' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Làm mới' })).toHaveCount(0);

    let listFault: 'none' | '503' | '401' = '503';
    await page.route('**/api/admin/policies', async (route) => {
      if (route.request().method() === 'GET' && listFault !== 'none') {
        const status = listFault === '401' ? 401 : 503;
        listFault = 'none';
        await route.fulfill({
          status,
          contentType: 'application/problem+json',
          body: JSON.stringify({ status, code: status === 401 ? 'UNAUTHORIZED' : 'UNAVAILABLE' }),
        });
        return;
      }
      await route.continue();
    });

    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.getByText('Could not load policies. Try again.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('button', { name: 'Refresh' })).toBeVisible();

    listFault = '401';
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(page.locator('#admin-session-expired-title')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Session expired. Sign in again and click Try again.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('button', { name: 'Refresh' })).toBeVisible();
    await page.unroute('**/api/admin/policies');

    // 2. Seed 11 versions to exercise history pagination in EN
    const csrfRes = await page.request.get('/api/auth/csrf');
    expect(csrfRes.ok()).toBe(true);
    const csrfJson = (await csrfRes.json()) as { token: string };
    for (let v = 0; v < 11; v++) {
      const pubRes = await page.request.post('/api/admin/policies/terms/publish', {
        headers: {
          'Content-Type': 'application/json',
          'X-XSRF-TOKEN': csrfJson.token,
        },
        data: {
          version: v,
          title: `Điều khoản lịch sử v${v + 1}`,
          bodyMarkdown: `## Mục ${v + 1}\nNội dung kiểm thử phiên bản ${v + 1}.`,
          changeSummary: `Xuất bản v${v + 1}`,
        },
      });
      expect(pubRes.status()).toBe(200);
    }

    // 3. Editor in EN: Cancel & Close dialog in publish confirmation, VI toggle retains draft
    await page.goto('/admin/policies/terms');
    await expect(page.getByRole('heading', { name: 'Edit: Terms of Use' })).toBeVisible();
    await page.locator('#policy-title-input').fill('Draft kept across locale switch');
    await page.locator('#policy-body-input').fill('## 1. Draft\nUnsaved body retained across VI/EN.');

    await page.getByRole('button', { name: 'Publish now' }).click();
    const publishDialog = page.getByRole('dialog');
    await expect(publishDialog).toBeVisible();
    await expect(publishDialog.getByRole('button', { name: 'Cancel' })).toBeVisible();
    await expect(publishDialog.getByRole('button', { name: 'Hủy' })).toHaveCount(0);
    await expect(publishDialog.getByRole('button', { name: 'Close dialog' })).toBeVisible();
    await publishDialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(publishDialog).toHaveCount(0);

    await page.locator('[data-policy-ui-switch="true"]').click();
    await expect(page.getByRole('heading', { name: 'Soạn: Điều khoản sử dụng' })).toBeVisible();
    await expect(page.locator('#policy-title-input')).toHaveValue('Draft kept across locale switch');
    await expect(page.locator('#policy-body-input')).toHaveValue(
      '## 1. Draft\nUnsaved body retained across VI/EN.',
    );
    await expect(page.getByText('Trang 1 / 2 · 11 phiên bản')).toBeVisible();

    await page.locator('[data-policy-ui-switch="true"]').click();
    await expect(page.getByRole('heading', { name: 'Edit: Terms of Use' })).toBeVisible();
    await expect(page.locator('#policy-title-input')).toHaveValue('Draft kept across locale switch');

    // 4. Version history pagination, detail modal Close/Close dialog, and history error Retry in EN
    const historyNav = page.getByRole('navigation', { name: 'Version history pagination' });
    await expect(historyNav.getByText('Page 1 / 2 · 11 versions')).toBeVisible();
    await expect(historyNav.getByRole('button', { name: '← Previous' })).toBeDisabled();
    await expect(historyNav.getByRole('button', { name: 'Next →' })).toBeEnabled();
    await historyNav.getByRole('button', { name: 'Next →' }).click();
    await expect(historyNav.getByText('Page 2 / 2 · 11 versions')).toBeVisible();
    await expect(historyNav.getByRole('button', { name: '← Previous' })).toBeEnabled();
    await expect(historyNav.getByRole('button', { name: 'Next →' })).toBeDisabled();
    await historyNav.getByRole('button', { name: '← Previous' }).click();
    await expect(historyNav.getByText('Page 1 / 2 · 11 versions')).toBeVisible();

    await page.getByRole('button', { name: 'View', exact: true }).first().click();
    const versionDialog = page.getByRole('dialog');
    await expect(versionDialog).toBeVisible();
    await expect(versionDialog.getByRole('button', { name: 'Close dialog' })).toBeVisible();
    await expect(versionDialog.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
    await versionDialog.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(versionDialog).toHaveCount(0);

    let failHistoryOnce = true;
    await page.route('**/api/admin/policies/terms/versions*', async (route) => {
      if (route.request().method() === 'GET' && failHistoryOnce) {
        failHistoryOnce = false;
        await route.fulfill({
          status: 503,
          contentType: 'application/problem+json',
          body: JSON.stringify({ status: 503, code: 'UNAVAILABLE' }),
        });
        return;
      }
      await route.continue();
    });
    await historyNav.getByRole('button', { name: 'Next →' }).click();
    await expect(page.getByText('Could not load version history. Try again.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(
      page.getByRole('navigation', { name: 'Version history pagination' }).getByText('Page 2 / 2 · 11 versions'),
    ).toBeVisible();
    await page.unroute('**/api/admin/policies/terms/versions*');
  });
});
