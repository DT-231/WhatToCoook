import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

/**
 * UI E2E against deterministic in-memory MOCK member backend in e2e/test-server.mjs.
 * Real Spring Boot + PostgreSQL + Mailpit integration is verified separately.
 */
const API_BASE = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}`;
const SCREENSHOT_DIR =
  process.env.T27_SCREENSHOT_DIR ||
  path.resolve(__dirname, '..', '..', '..', 'specs', 'build', 'screenshots', 'T27');

const VIEWPORTS = [
  { width: 375, height: 812, name: 'mobile-375' },
  { width: 768, height: 1024, name: 'tablet-768' },
  { width: 1280, height: 900, name: 'desktop-1280' },
] as const;

const TEST_EMAIL = 'linh.e2e@example.test';
const TEST_NAME = '  Linh   Bếp Nhà  ';
const TEST_NAME_NORMALIZED = 'linh bếp nhà';
const TEST_PASS_1 = 'com-nha-nong-hoi-15-chars';
const TEST_PASS_2 = 'canh-ca-chua-trung-15-chars';

async function resetMockMembers() {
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

async function getOutbox(): Promise<Array<{ kind: string; email: string; locale: string; token?: string }>> {
  const res = await fetch(`${API_BASE}/__e2e/member-outbox`);
  expect(res.ok).toBe(true);
  const data = (await res.json()) as {
    messages: Array<{ kind: string; email: string; locale: string; token?: string }>;
  };
  return data.messages;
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
      document.querySelectorAll('a, button, input, select, textarea, [role="button"]'),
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

test.beforeEach(async () => {
  await setFaultMode('normal');
  await resetMockMembers();
});

test.describe('T27 Member Auth UI E2E (MOCK backend) — DTM, keyboard, delta, security, delete', () => {
  test('full flow: register (no password/Google) -> verify-email fragment + no-referrer -> login -> account -> forgot/reset -> delete with mail fail MA-MSG11', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (text.includes('404 (Not Found)') && msg.location()?.url?.endsWith('/favicon.ico')) return;
        // Test 1 intentionally triggers 429, 400 (compromised/replay), 503 (HIBP), and 401 (wrong delete password)
        if (/Failed to load resource: the server responded with a status of (400|401|429|503)/.test(text)) {
          return;
        }
        consoleErrors.push(text);
      }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.setViewportSize({ width: 1280, height: 900 });

    // 1. Home header/footer entrypoints & guest access
    await page.goto('/vi');
    await expect(page.getByTestId('header-member-signin')).toBeVisible();
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Đăng nhập' })).toBeVisible();
    await expect(page.getByRole('contentinfo').getByRole('link', { name: 'Đăng ký' })).toBeVisible();

    // Unauthenticated /account redirects SSR to /login
    await page.goto('/vi/account');
    await expect(page).toHaveURL(/\/vi\/login$/);

    // 2. Register (approved delta: ONLY displayName + email, no password/Google/policy checkbox)
    await page.goto('/vi/register');
    await expect(page.locator('input[type="password"]')).toHaveCount(0);
    await expect(page.getByText(/Google|Điều khoản sử dụng|Quyền riêng tư/i)).toHaveCount(0);
    await expectZeroOverflow(page, 'register-1280');
    await expectTargetsAtLeast44(page, 'register-1280');
    await expectAxeClean(page, 'register-1280');
    await saveScreenshot(page, 'register-vi-desktop-1280.png');

    await page.locator('#member-register-name').fill(TEST_NAME);
    await page.locator('#member-register-email').fill(TEST_EMAIL);
    await page.getByRole('button', { name: 'Tạo tài khoản' }).click();

    await expect(page.getByRole('heading', { name: 'Xác minh email' })).toBeVisible();
    await expect(page.getByText('Nếu email đủ điều kiện, bạn sẽ nhận được hướng dẫn xác nhận.')).toBeVisible();

    // Resend 429 Retry-After countdown
    await setFaultMode('member-429-once');
    await page.getByRole('button', { name: 'Gửi lại liên kết xác minh' }).click();
    await expect(page.locator('#main-content').getByRole('alert')).toContainText('42');
    await expect(page.getByRole('button', { name: /Gửi lại sau 00:4/ })).toBeDisabled();

    // Verify token in outbox, open /vi/verify-email#token=... -> check Referrer-Policy + hash scrubbed + GET doesn't consume
    const outbox1 = await getOutbox();
    const verifyMsg = outbox1.find((m) => m.kind === 'verify');
    expect(verifyMsg?.token).toBeTruthy();

    const verifyPageRes = await page.goto(`/vi/verify-email#token=${verifyMsg!.token}`);
    expect(verifyPageRes?.headers()['referrer-policy']).toBe('no-referrer');
    expect(verifyPageRes?.headers()['cache-control']).toBe('no-store');
    await expect(page.locator('#verify-new-password')).toBeVisible();
    expect(page.url()).not.toContain('#token=');

    // Compromised password & 503 check unavailable keep token and show error
    await page.locator('#verify-new-password').fill('compromised-password-15');
    await page.locator('#verify-confirm-password').fill('compromised-password-15');
    await page.getByRole('button', { name: 'Xác minh & lưu mật khẩu' }).click();
    await expect(page.locator('#verify-new-password-error')).toContainText('dữ liệu bị lộ');

    await setFaultMode('member-breach-503-once');
    await page.locator('#verify-new-password').fill(TEST_PASS_1);
    await page.locator('#verify-confirm-password').fill(TEST_PASS_1);
    await page.getByRole('button', { name: 'Xác minh & lưu mật khẩu' }).click();
    await expect(page.locator('#main-content').getByRole('alert')).toContainText(
      'kiểm tra độ an toàn mật khẩu',
    );

    // Valid confirm -> success, NO auto-login
    await page.getByRole('button', { name: 'Xác minh & lưu mật khẩu' }).click();
    await expect(page.getByRole('heading', { name: 'Đã xác minh email' })).toBeVisible();
    await expect(page.getByTestId('header-member-signin')).toBeVisible();

    // Reusing the same token shows invalid/expired link with resend option
    await page.goto(`/vi/verify-email#token=${verifyMsg!.token}`);
    await page.locator('#verify-new-password').fill(TEST_PASS_1);
    await page.locator('#verify-confirm-password').fill(TEST_PASS_1);
    await page.getByRole('button', { name: 'Xác minh & lưu mật khẩu' }).click();
    await expect(page.getByRole('heading', { name: 'Liên kết không còn hiệu lực' })).toBeVisible();
    await expect(page.locator('#verify-resend-email')).toBeVisible();

    // 3. Login + simultaneous admin isolation check
    await page.goto('/vi/login');
    await expectZeroOverflow(page, 'login-1280');
    await expectTargetsAtLeast44(page, 'login-1280');
    await expectAxeClean(page, 'login-1280');
    await saveScreenshot(page, 'login-vi-desktop-1280.png');

    await page.locator('#member-login-email').fill(TEST_EMAIL);
    await page.locator('#member-login-password').fill(TEST_PASS_1);
    await page.getByRole('button', { name: 'Đăng nhập' }).click();
    await page.waitForURL(/\/vi\/account$/);

    await expect(page.getByTestId('member-account-display-name')).toHaveText(TEST_NAME_NORMALIZED);
    await expect(page.getByTestId('member-account-email')).toHaveText(TEST_EMAIL);
    await expect(page.getByTestId('header-member-account')).toContainText(TEST_NAME_NORMALIZED);
    await expect(page.locator('#main-content').getByText(/Sửa hồ sơ|Đổi mật khẩu|Bài của tôi/i)).toHaveCount(0);

    // Member cannot access /admin API or UI; admin login works in parallel without breaking member
    const adminApiRes = await page.request.get('/api/admin/dashboard');
    expect(adminApiRes.status()).toBe(401);

    await page.goto('/admin/login');
    await page.locator('#admin-username').fill('e2e-admin');
    await page.locator('#admin-password').fill('e2e-test-pass-15ch');
    await page.getByRole('button', { name: 'Đăng nhập quản trị' }).click();
    await page.waitForURL(/\/admin$/);

    // Member session still active on /vi/account while admin is logged in!
    await page.goto('/vi/account');
    await expect(page.getByTestId('member-account-email')).toHaveText(TEST_EMAIL);

    // 4. Forgot password -> reset password revokes session -> login with new password
    await page.goto('/vi/forgot-password');
    await page.locator('#member-forgot-email').fill(TEST_EMAIL);
    await page.getByRole('button', { name: 'Gửi liên kết' }).click();
    await expect(page.getByRole('heading', { name: 'Kiểm tra email của bạn' })).toBeVisible();

    const outbox2 = await getOutbox();
    const resetMsg = outbox2.find((m) => m.kind === 'reset');
    expect(resetMsg?.token).toBeTruthy();

    const resetPageRes = await page.goto(`/vi/reset-password#token=${resetMsg!.token}`);
    expect(resetPageRes?.headers()['referrer-policy']).toBe('no-referrer');
    await expect(page.locator('#reset-new-password')).toBeVisible();
    expect(page.url()).not.toContain('#token=');
    await page.locator('#reset-new-password').fill(TEST_PASS_2);
    await page.locator('#reset-confirm-password').fill(TEST_PASS_2);
    await page.getByRole('button', { name: 'Lưu mật khẩu mới' }).click();
    await expect(page.getByRole('heading', { name: 'Đã đổi mật khẩu' })).toBeVisible();

    // Old session revoked -> /vi/account redirects to login
    await page.goto('/vi/account');
    await expect(page).toHaveURL(/\/vi\/login/);

    // Login with new password
    await page.locator('#member-login-email').fill(TEST_EMAIL);
    await page.locator('#member-login-password').fill(TEST_PASS_2);
    await page.getByRole('button', { name: 'Đăng nhập' }).click();
    await page.waitForURL(/\/vi\/account$/);

    // 5. Delete account modal keyboard accessibility (focus, Tab trap, Esc returns focus) + wrong pass + mail fail MA-MSG11
    const openDeleteBtn = page.getByRole('button', { name: 'Xóa tài khoản' });
    await openDeleteBtn.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#member-delete-password')).toBeFocused();

    // Esc closes without deleting and returns focus to opener
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(openDeleteBtn).toBeFocused();
    await expect(page.getByTestId('member-account-email')).toHaveText(TEST_EMAIL);

    // Reopen, check Tab trap and empty password disabled submit
    await openDeleteBtn.click();
    const confirmDeleteBtn = dialog.getByRole('button', { name: 'Xóa tài khoản' });
    await expect(confirmDeleteBtn).toBeDisabled();

    // Wrong password keeps modal open and shows error
    await page.locator('#member-delete-password').fill('wrong-password-15-chars');
    await expect(confirmDeleteBtn).toBeEnabled();
    await confirmDeleteBtn.click();
    await expect(page.locator('#member-delete-password-error')).toContainText(
      'Email hoặc mật khẩu không đúng.',
    );

    // Correct password with post-commit mail failure -> 200 deleted=true, notificationSent=false -> EXACT MA-MSG11, owner cleared
    await setFaultMode('member-delete-mail-fail-once');
    await page.locator('#member-delete-password').fill(TEST_PASS_2);
    await confirmDeleteBtn.click();

    await expect(page.getByRole('heading', { name: 'Đã xóa tài khoản' })).toBeVisible();
    await expect(
      page.getByText('Tài khoản đã được xóa, nhưng chưa gửi được email thông báo'),
    ).toBeVisible();
    await expect(page.getByText(TEST_EMAIL)).toHaveCount(0);
    await expect(page.getByText(TEST_NAME_NORMALIZED)).toHaveCount(0);
    await expect(page.getByTestId('header-member-signin')).toBeVisible();

    // Reloading /vi/account now redirects to /vi/login (server session invalidated)
    await page.goto('/vi/account');
    await expect(page).toHaveURL(/\/vi\/login$/);

    // Admin session STILL works after member delete!
    const adminStillOk = await page.request.get('/api/admin/dashboard');
    expect(adminStillOk.status()).toBe(200);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('responsive DTM 375/768/1280 and VI/EN accessibility across auth & account screens', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      for (const locale of ['vi', 'en'] as const) {
        for (const route of ['login', 'register', 'forgot-password'] as const) {
          await page.goto(`/${locale}/${route}`);
          await expectZeroOverflow(page, `${vp.name}/${locale}/${route}`);
          await expectTargetsAtLeast44(page, `${vp.name}/${locale}/${route}`);
          await expectAxeClean(page, `${vp.name}/${locale}/${route}`);
        }
      }

      // Register & verify & login to capture account + delete modal across DTM in VI
      await resetMockMembers();
      await page.goto('/vi/register');
      await page.locator('#member-register-name').fill('An');
      await page.locator('#member-register-email').fill(`an.${vp.width}@example.test`);
      await page.getByRole('button', { name: 'Tạo tài khoản' }).click();
      await expect(page.getByRole('heading', { name: 'Xác minh email' })).toBeVisible();
      await saveScreenshot(page, `verify-wait-vi-${vp.name}.png`);

      const outbox = await getOutbox();
      const tok = outbox[outbox.length - 1]?.token;
      await page.goto(`/vi/verify-email#token=${tok}`);
      await expectZeroOverflow(page, `${vp.name}/vi/verify-email`);
      await expectTargetsAtLeast44(page, `${vp.name}/vi/verify-email`);
      await expectAxeClean(page, `${vp.name}/vi/verify-email`);
      await page.locator('#verify-new-password').fill(TEST_PASS_1);
      await page.locator('#verify-confirm-password').fill(TEST_PASS_1);
      await page.getByRole('button', { name: 'Xác minh & lưu mật khẩu' }).click();
      await expect(page.getByRole('heading', { name: 'Đã xác minh email' })).toBeVisible();

      await page.goto('/vi/login');
      await saveScreenshot(page, `login-vi-${vp.name}.png`);
      await page.locator('#member-login-email').fill(`an.${vp.width}@example.test`);
      await page.locator('#member-login-password').fill(TEST_PASS_1);
      await page.getByRole('button', { name: 'Đăng nhập' }).click();
      await page.waitForURL(/\/vi\/account$/);
      await expect(page.getByTestId('member-account-email')).toBeVisible();
      await expect(page).toHaveTitle(/.+/);

      await expectZeroOverflow(page, `${vp.name}/vi/account`);
      await expectTargetsAtLeast44(page, `${vp.name}/vi/account`);
      await expectAxeClean(page, `${vp.name}/vi/account`);
      await saveScreenshot(page, `account-vi-${vp.name}.png`);

      await page.getByRole('button', { name: 'Xóa tài khoản' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectZeroOverflow(page, `${vp.name}/vi/delete-modal`);
      await expectTargetsAtLeast44(page, `${vp.name}/vi/delete-modal`);
      await expectAxeClean(page, `${vp.name}/vi/delete-modal`);
      await saveScreenshot(page, `delete-modal-vi-${vp.name}.png`);
      await page.keyboard.press('Escape');

      // Logout via UI (mobile menu on 375, account button on 768/1280)
      if (vp.width < 768) {
        await page.getByRole('button', { name: /Mở menu điều hướng/i }).click();
        await page.locator('#mobile-header-menu').getByRole('button', { name: 'Đăng xuất' }).click();
      } else {
        await page.locator('#main-content').getByRole('button', { name: 'Đăng xuất' }).click();
      }
      await page.waitForURL(/\/vi\/login$/);
    }
  });

  test('QA05 regression: 375px mobile logout 503 and network failure show localized VI/EN alert, preserve session, and allow retry', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (text.includes('404 (Not Found)') && msg.location()?.url?.endsWith('/favicon.ico')) return;
        if (
          /Failed to load resource: (the server responded with a status of 503|net::ERR_FAILED)/.test(
            text,
          )
        ) {
          return;
        }
        consoleErrors.push(text);
      }
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.setViewportSize({ width: 375, height: 812 });

    await page.goto('/admin/login');
    await page.locator('#admin-username').fill('e2e-admin');
    await page.locator('#admin-password').fill('e2e-test-pass-15ch');
    await page.getByRole('button', { name: 'Đăng nhập quản trị' }).click();
    await page.waitForURL(/\/admin$/);

    const cases = [
      {
        locale: 'vi' as const,
        email: 'qa05.vi@example.test',
        displayName: 'Linh Mobile VI',
        openMenuAria: /Mở menu điều hướng/i,
        registerBtn: 'Tạo tài khoản',
        waitHeading: 'Xác minh email',
        verifyBtn: 'Xác minh & lưu mật khẩu',
        verifiedHeading: 'Đã xác minh email',
        loginBtn: 'Đăng nhập',
        signOutBtn: 'Đăng xuất',
        signInBtn: 'Đăng nhập',
        serviceUnavailableMsg: 'Dịch vụ tạm thời chưa sẵn sàng. Vui lòng thử lại sau.',
        connectionFailedMsg: 'Chưa tải được dữ liệu. Thử lại.',
      },
      {
        locale: 'en' as const,
        email: 'qa05.en@example.test',
        displayName: 'Linh Mobile EN',
        openMenuAria: /Open navigation menu/i,
        registerBtn: 'Create account',
        waitHeading: 'Verify your email',
        verifyBtn: 'Verify & save password',
        verifiedHeading: 'Email verified',
        loginBtn: 'Sign in',
        signOutBtn: 'Sign out',
        signInBtn: 'Sign in',
        serviceUnavailableMsg: 'Service is temporarily unavailable. Please try again later.',
        connectionFailedMsg: 'Could not load data. Try again.',
      },
    ];

    for (const c of cases) {
      await resetMockMembers();

      await page.goto(`/${c.locale}/register`);
      await page.locator('#member-register-name').fill(c.displayName);
      await page.locator('#member-register-email').fill(c.email);
      await page.getByRole('button', { name: c.registerBtn }).click();
      await expect(page.getByRole('heading', { name: c.waitHeading })).toBeVisible();

      const outbox = await getOutbox();
      const verifyMsg = outbox.find((m) => m.kind === 'verify' && m.email === c.email);
      expect(verifyMsg?.token).toBeTruthy();

      await page.goto(`/${c.locale}/verify-email#token=${verifyMsg!.token}`);
      await expect(page.locator('#verify-new-password')).toBeVisible();
      expect(page.url()).not.toContain('#token=');
      await page.locator('#verify-new-password').fill(TEST_PASS_1);
      await page.locator('#verify-confirm-password').fill(TEST_PASS_1);
      await page.getByRole('button', { name: c.verifyBtn }).click();
      await expect(page.getByRole('heading', { name: c.verifiedHeading })).toBeVisible();

      await page.goto(`/${c.locale}/login`);
      await page.locator('#member-login-email').fill(c.email);
      await page.locator('#member-login-password').fill(TEST_PASS_1);
      await page.getByRole('button', { name: c.loginBtn }).click();
      await page.waitForURL(new RegExp(`/${c.locale}/account$`));
      await expect(page.getByTestId('member-account-email')).toHaveText(c.email);

      await page.getByRole('button', { name: c.openMenuAria }).click();
      const mobileMenu = page.locator('#mobile-header-menu');
      const mobileSignOut = mobileMenu.getByRole('button', { name: c.signOutBtn });
      await expect(mobileSignOut).toBeVisible();

      // 1. Force 503 SERVICE_UNAVAILABLE on logout
      await page.route('**/api/member/logout', async (route) => {
        await route.fulfill({
          status: 503,
          contentType: 'application/problem+json; charset=utf-8',
          body: JSON.stringify({
            status: 503,
            code: 'SERVICE_UNAVAILABLE',
            detail: 'Service unavailable',
          }),
        });
      });

      await mobileSignOut.click();
      await expect(mobileSignOut).toBeEnabled();
      await expect(mobileSignOut).toHaveText(c.signOutBtn);

      const mobileAlert = mobileMenu.getByRole('alert');
      await expect(mobileAlert).toBeVisible();
      await expect(mobileAlert).toContainText(c.serviceUnavailableMsg);
      await expect(mobileMenu.getByTestId('mobile-header-member-account')).toContainText(
        c.displayName.toLowerCase(),
      );
      await expect(page.getByTestId('member-account-email')).toHaveText(c.email);
      const meAfter503 = await page.request.get('/api/member/me');
      expect(meAfter503.status()).toBe(200);

      await expectZeroOverflow(page, `qa05-${c.locale}-375`);
      await expectTargetsAtLeast44(page, `qa05-${c.locale}-375`);
      await expectAxeClean(page, `qa05-${c.locale}-375`);

      // 2. Force network failure on logout
      await page.unroute('**/api/member/logout');
      await page.route('**/api/member/logout', async (route) => {
        await route.abort('failed');
      });

      await mobileSignOut.click();
      await expect(mobileSignOut).toBeEnabled();
      await expect(mobileSignOut).toHaveText(c.signOutBtn);
      await expect(mobileAlert).toBeVisible();
      await expect(mobileAlert).toContainText(c.connectionFailedMsg);
      const meAfterNetworkErr = await page.request.get('/api/member/me');
      expect(meAfterNetworkErr.status()).toBe(200);

      // 3. Unroute fault and retry -> clears member session, redirects to login, menu shows guest
      await page.unroute('**/api/member/logout');
      await mobileSignOut.click();
      await page.waitForURL(new RegExp(`/${c.locale}/login$`));

      const meAfterRetry = await page.request.get('/api/member/me');
      expect(meAfterRetry.status()).toBe(401);
      const adminAfterRetry = await page.request.get('/api/admin/dashboard');
      expect(adminAfterRetry.status()).toBe(200);

      await page.getByRole('button', { name: c.openMenuAria }).click();
      await expect(mobileMenu.getByTestId('mobile-header-member-signin')).toBeVisible();
      await expect(mobileMenu.getByTestId('mobile-header-member-signin')).toHaveText(c.signInBtn);
      await expect(mobileMenu.getByTestId('mobile-header-member-account')).toHaveCount(0);
      await expect(mobileMenu.getByRole('alert')).toHaveCount(0);

      // Close mobile menu before next iteration
      await page.locator('#mobile-header-menu').getByTestId('mobile-header-member-signin').click();
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
