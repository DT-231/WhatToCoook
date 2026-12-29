import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const API_BASE = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}`;
const password = 'suggest-test-passphrase-123';

async function e2ePost(path: string, data: object = {}) {
  const res = await fetch(`${API_BASE}/__e2e/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
  expect(res.ok).toBe(true);
  return res.json();
}

async function setupMembers() {
  await e2ePost('reset-members');
  await e2ePost('reset-suggestions');
  await e2ePost('seed-member', {
    email: 'linh@example.test',
    displayName: 'Linh',
    password,
    verified: true,
  });
  await e2ePost('seed-member', {
    email: 'other@example.test',
    displayName: 'Minh Secret Identity',
    password,
    verified: true,
  });
}

async function signInMember(page: Page, next = '/vi/suggestions', email = 'linh@example.test') {
  await page.goto(`/vi/login?next=${encodeURIComponent(next)}`);
  await page.locator('#member-login-email').fill(email);
  await page.locator('#member-login-password').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await page.waitForURL((url) => new URL(url).pathname === new URL(next, 'http://127.0.0.1').pathname);
}

async function signInAdmin(page: Page) {
  const csrf = await (await page.request.get('/api/auth/csrf')).json();
  const res = await page.request.post('/api/auth/login', {
    headers: { 'X-XSRF-TOKEN': csrf.token },
    data: { username: 'e2e-admin', password: 'e2e-test-pass-15ch' },
  });
  expect(res.status()).toBe(200);
}

async function auditLayout(page: Page, checkTargetsSelector?: string) {
  const axe = await new AxeBuilder({ page }).analyze();
  expect(
    axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (checkTargetsSelector) {
    const rects = await page
      .locator(checkTargetsSelector)
      .evaluateAll((els) =>
        els
          .filter((el) => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0)
          .map((el) => ({
            w: el.getBoundingClientRect().width,
            h: el.getBoundingClientRect().height,
          })),
      );
    for (const r of rects) {
      expect(r.w).toBeGreaterThanOrEqual(44);
      expect(r.h).toBeGreaterThanOrEqual(44);
    }
  }
}

test('guest Q06, picker & account entrypoints, client validation, and 401/404/429/500/ALREADY_EXISTS error contracts', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await setupMembers();

  // Guest Q06: zero /api/member/suggestions calls, no auto-redirect, prefill via ?ingredient=
  let memberSuggestionCalls = 0;
  page.on('request', (req) => {
    if (new URL(req.url()).pathname.startsWith('/api/member/suggestions')) {
      memberSuggestionCalls++;
    }
  });

  await page.goto('/vi');
  const combobox = page.getByRole('combobox');
  await combobox.fill('Rau ngổ');
  const suggestLink = page.getByRole('link', { name: 'Không thấy nguyên liệu? Đề xuất' });
  await expect(suggestLink).toHaveAttribute(
    'href',
    '/vi/suggestions?ingredient=Rau%20ng%E1%BB%95',
  );
  await suggestLink.click();
  await page.waitForURL((u) => new URL(u).pathname === '/vi/suggestions');
  await expect(page.getByTestId('suggestions-guest-card')).toBeVisible();
  await expect(page.getByTestId('suggestions-guest-login')).toHaveAttribute(
    'href',
    '/vi/login?next=%2Fvi%2Fsuggestions%3Fingredient%3DRau%2520ng%25E1%25BB%2595',
  );
  expect(memberSuggestionCalls).toBe(0);

  // Sign in via guest link, return to /vi/suggestions with prefilled nameVi
  await page.getByTestId('suggestions-guest-login').click();
  await page.locator('#member-login-email').fill('linh@example.test');
  await page.locator('#member-login-password').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await page.waitForURL((u) => new URL(u).pathname === '/vi/suggestions');

  const nameViInput = page.locator('input[name="nameVi"]');
  const nameEnInput = page.locator('input[name="nameEn"]');
  await expect(nameViInput).toHaveValue('Rau ngổ');

  // Account entrypoint from /vi/account and Header account menu (mouse + full ARIA keyboard at 768 and 1280)
  await page.goto('/vi/account');
  await expect(page.getByTestId('member-account-suggestions')).toHaveAttribute(
    'href',
    '/vi/suggestions',
  );
  for (const width of [768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const toggle = page.getByTestId('header-account-menu-toggle');
    const menu = page.getByRole('menu');
    const accountItem = page.getByTestId('header-menu-account');
    const suggestionsItem = page.getByTestId('header-member-suggestions');
    const incomingItem = page.getByTestId('header-member-incoming-suggestions');

    await toggle.focus();
    await toggle.press('Enter');
    await expect(menu).toBeVisible();
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'header-menu-account',
    );
    for (const el of [toggle, accountItem, suggestionsItem, incomingItem]) {
      const box = await el.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.width).toBeGreaterThanOrEqual(44);
      expect(box!.height).toBeGreaterThanOrEqual(44);
    }

    await accountItem.press('ArrowDown');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'header-member-suggestions',
    );
    await suggestionsItem.press('ArrowDown');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'header-member-incoming-suggestions',
    );
    await incomingItem.press('ArrowDown');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'header-menu-account',
    );
    await accountItem.press('ArrowUp');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'header-member-incoming-suggestions',
    );
    await incomingItem.press('Home');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'header-menu-account',
    );
    await accountItem.press('End');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'header-member-incoming-suggestions',
    );

    await incomingItem.press('Escape');
    await expect(menu).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'header-account-menu-toggle',
    );

    await toggle.press('Space');
    await expect(menu).toBeVisible();
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'header-menu-account',
    );
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'header-account-menu-toggle',
    );

    await toggle.press('ArrowDown');
    await expect(menu).toBeVisible();
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'header-menu-account',
    );
    await page.keyboard.press('Tab');
    await expect(menu).toHaveCount(0);
    expect(
      await page.evaluate(() => document.activeElement?.getAttribute('data-locale-switch')),
    ).toBe('en');

    // Mouse click open + ArrowDown focuses first item; click outside closes
    await toggle.click();
    await expect(menu).toBeVisible();
    await toggle.press('ArrowDown');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'header-menu-account',
    );
    await page.locator('h1').click();
    await expect(menu).toHaveCount(0);
  }

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByTestId('header-account-menu-toggle').click();
  await expect(page.getByTestId('header-member-suggestions')).toHaveAttribute(
    'href',
    '/vi/suggestions',
  );
  await page.getByTestId('header-member-suggestions').click();
  await page.waitForURL((u) => new URL(u).pathname === '/vi/suggestions');

  // Client validation: empty & 151 code points block submit without calling server
  let postCount = 0;
  await page.route('**/api/member/suggestions/ingredients', async (route) => {
    postCount++;
    await route.continue();
  });
  await nameViInput.fill('   ');
  await nameEnInput.fill('😀'.repeat(151));
  await expect(page.getByText('151/150', { exact: true })).toBeVisible();
  await page.getByTestId('new-ingredient-submit').click();
  expect(postCount).toBe(0);
  await expect(page.getByText('Vui lòng nhập đầy đủ giá trị (ít nhất 1 ký tự).')).toBeVisible();
  await expect(page.getByText('Giá trị không được vượt quá 150 ký tự.')).toBeVisible();
  await page.unroute('**/api/member/suggestions/ingredients');

  // ALREADY_EXISTS + existingId link + keep inputs
  await nameViInput.fill('Cà chua');
  await nameEnInput.fill('Tomato');
  await page.getByTestId('new-ingredient-submit').click();
  const newForm = page.getByTestId('new-ingredient-suggestion-form');
  await expect(newForm.getByRole('alert')).toContainText('Nguyên liệu này đã tồn tại trong danh mục.');
  await expect(newForm.getByRole('link', { name: /Cà chua/ })).toHaveAttribute(
    'href',
    '/vi/results?i=ca-chua',
  );
  await expect(nameViInput).toHaveValue('Cà chua');
  await expect(nameEnInput).toHaveValue('Tomato');

  // Specific assertions for 400 EMPTY_VALUE, NO_CHANGE, VALIDATION_FAILED (TOO_LONG & field error), 429 seconds/HTTP-date, 401 no-redirect, 500, network
  const errorCases = [
    { status: 400, code: 'EMPTY_VALUE', expected: 'Vui lòng nhập đầy đủ giá trị' },
    { status: 400, code: 'NO_CHANGE', expected: 'Giá trị mới trùng với giá trị hiện tại.' },
    {
      status: 400,
      code: 'VALIDATION_FAILED',
      errors: [{ field: 'nameVi', code: 'TOO_LONG', message: 'Raw server too long' }],
      expected: 'Giá trị không được vượt quá 150 ký tự.',
    },
    {
      status: 400,
      code: 'VALIDATION_FAILED',
      errors: [{ field: 'nameVi', code: 'INVALID_PARAMETER', message: 'Tên tiếng Việt không hợp lệ từ server' }],
      expected: 'Tên tiếng Việt không hợp lệ từ server',
    },
    {
      status: 429,
      code: 'TOO_MANY_OPEN_SUGGESTIONS',
      retryAfter: '73',
      expected: 'Bạn đang có quá nhiều đề xuất chờ duyệt. Thử lại sau 73 giây.',
    },
    {
      status: 429,
      code: 'TOO_MANY_REQUESTS',
      retryAfter: new Date(Date.now() + 73_000).toUTCString(),
      expected: 'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau. Thử lại sau 7',
    },
    { status: 401, code: 'UNAUTHORIZED', expected: 'Phiên đăng nhập đã hết hạn.' },
    { status: 500, code: 'INTERNAL', expected: 'Không thể gửi yêu cầu. Vui lòng thử lại.' },
    { status: 0, code: 'NETWORK', expected: 'Không thể gửi yêu cầu. Vui lòng thử lại.' },
  ];
  for (const c of errorCases) {
    await page.route('**/api/member/suggestions/ingredients', (route) =>
      c.status === 0
        ? route.abort()
        : route.fulfill({
            status: c.status,
            headers: c.retryAfter ? { 'Retry-After': c.retryAfter } : undefined,
            contentType: 'application/problem+json',
            body: JSON.stringify({ code: c.code, ...(c.errors ? { errors: c.errors } : {}) }),
          }),
    );
    await page.getByTestId('new-ingredient-submit').click();
    await expect(newForm.getByRole('alert')).toContainText(c.expected);
    await expect(nameViInput).toHaveValue('Cà chua');
    await expect(nameEnInput).toHaveValue('Tomato');
    expect(new URL(page.url()).pathname).toBe('/vi/suggestions');
    if (c.status === 401) {
      await expect(newForm.getByRole('link', { name: 'Đăng nhập để tiếp tục' })).toHaveAttribute(
        'href',
        '/vi/login?next=%2Fvi%2Fsuggestions',
      );
    }
    await page.unroute('**/api/member/suggestions/ingredients');
  }

  // Rename form: combobox search, 150 vs 100 emoji code-point limits, client & server NO_CHANGE, server 400 TOO_LONG, 404 target removal
  const renameForm = page.getByTestId('rename-suggestion-form');
  await renameForm.getByRole('combobox').fill('Cà chua');
  await renameForm.getByRole('option').first().click();
  await expect(page.getByTestId('rename-selected-target')).toContainText('Cà chua');
  await expect(page.getByTestId('rename-current-value')).toContainText('Cà chua');

  // Ingredient rename boundary: 151 emoji blocked at client, 150/150 allowed
  await renameForm.locator('input[name="value"]').fill('😀'.repeat(151));
  await expect(renameForm.getByText('151/150', { exact: true })).toBeVisible();
  await page.getByTestId('rename-suggestion-submit').click();
  await expect(renameForm).toContainText('Giá trị không được vượt quá 150 ký tự.');

  await renameForm.locator('input[name="value"]').fill('  Cà chua  ');
  await page.getByTestId('rename-suggestion-submit').click();
  await expect(renameForm).toContainText('Giá trị mới trùng với giá trị hiện tại.');

  // Switch to Unit ('Đơn vị') -> 100 code-point limit for both VI and EN
  await renameForm.getByRole('button', { name: 'Đơn vị' }).click();
  await renameForm.locator('input[name="value"]').fill('');
  await expect(renameForm.getByText('0/100', { exact: true })).toBeVisible();
  await renameForm.getByRole('combobox').fill('quả');
  await renameForm.getByRole('option').first().click();
  await expect(page.getByTestId('rename-selected-target')).toContainText('quả');

  let unitPostCount = 0;
  await page.route('**/api/member/suggestions/units/qua/rename', async (route) => {
    unitPostCount++;
    await route.continue();
  });
  await renameForm.locator('input[name="value"]').fill('😀'.repeat(101));
  await expect(renameForm.getByText('101/100', { exact: true })).toBeVisible();
  await page.getByTestId('rename-suggestion-submit').click();
  expect(unitPostCount).toBe(0);
  await expect(renameForm).toContainText('Giá trị không được vượt quá 100 ký tự.');
  await page.unroute('**/api/member/suggestions/units/qua/rename');

  // Server 400 TOO_LONG & server NO_CHANGE on unit rename preserve input and show 100 max
  await renameForm.locator('input[name="value"]').fill('trái hợp lệ');
  await page.route('**/api/member/suggestions/units/qua/rename', (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/problem+json',
      body: JSON.stringify({
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'value', code: 'TOO_LONG', message: 'Raw server too long' }],
      }),
    }),
  );
  await page.getByTestId('rename-suggestion-submit').click();
  await expect(renameForm.getByRole('alert')).toContainText('Giá trị không được vượt quá 100 ký tự.');
  await expect(renameForm.locator('input[name="value"]')).toHaveValue('trái hợp lệ');
  await page.unroute('**/api/member/suggestions/units/qua/rename');

  await page.route('**/api/member/suggestions/units/qua/rename', (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/problem+json',
      body: JSON.stringify({ code: 'NO_CHANGE', detail: 'No change' }),
    }),
  );
  await page.getByTestId('rename-suggestion-submit').click();
  await expect(renameForm.getByRole('alert')).toContainText('Giá trị mới trùng với giá trị hiện tại.');
  await expect(renameForm.locator('input[name="value"]')).toHaveValue('trái hợp lệ');
  await page.unroute('**/api/member/suggestions/units/qua/rename');

  // 100 emoji code points (200 UTF-16 units) on EN unit rename passes client and succeeds on fixture
  await renameForm.getByLabel('Tiếng Anh (EN)').check();
  await renameForm.locator('input[name="value"]').fill('😀'.repeat(100));
  await expect(renameForm.getByText('100/100', { exact: true })).toBeVisible();
  await page.getByTestId('rename-suggestion-submit').click();
  await expect(page.getByTestId('suggestion-receipt-status')).toContainText('Đã nhận yêu cầu của bạn.');

  // 404 target removal on ingredient rename
  await renameForm.getByRole('button', { name: 'Nguyên liệu' }).click();
  await renameForm.getByRole('combobox').fill('Cà chua');
  await renameForm.getByRole('option').first().click();
  await renameForm.locator('input[name="value"]').fill('Cà chua bi');
  await page.route('**/api/member/suggestions/ingredients/ca-chua/rename', (route) =>
    route.fulfill({ status: 404, contentType: 'application/problem+json', body: '{"code":"NOT_FOUND"}' }),
  );
  await page.getByTestId('rename-suggestion-submit').click();
  await expect(renameForm.getByRole('alert')).toContainText('Mục này không còn trong danh mục.');
  await expect(page.getByTestId('rename-selected-target')).toHaveCount(0);
  await page.unroute('**/api/member/suggestions/ingredients/ca-chua/rename');
});

test('pending guard, no premature receipt, 201 vs 200 duplicate, keyset Load More dedupe, obsolete resubmit, and VI/EN screenshots', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await setupMembers();
  const obsoleteSeed = await e2ePost('seed-suggestion', {
    authorEmail: 'linh@example.test',
    kind: 'new_ingredient',
    proposedValue: 'Lá mắc mật',
    proposedValueEn: 'Clausena indica',
    status: 'obsolete',
  });
  await e2ePost('seed-suggestion', {
    authorEmail: 'linh@example.test',
    kind: 'rename_unit',
    targetId: 'qua',
    lang: 'vi',
    proposedValue: 'trái',
    baseValue: 'quả',
    baseVersion: 0,
    status: 'accepted',
    approvedValue: 'trái',
  });
  await e2ePost('seed-suggestion', {
    authorEmail: 'linh@example.test',
    kind: 'rename_ingredient',
    targetId: 'ca-chua',
    lang: 'en',
    proposedValue: 'Cherry tomato',
    baseValue: 'Tomato',
    baseVersion: 0,
    status: 'rejected',
    decisionNote: 'Giữ tên chung <script>alert(1)</script> https://example.test',
  });
  // Seed suggestion by another member whose identity MUST NOT appear on member page
  await e2ePost('seed-suggestion', {
    authorEmail: 'other@example.test',
    kind: 'new_ingredient',
    proposedValue: 'Ngò gai',
    proposedValueEn: 'Sawtooth coriander',
    status: 'open',
  });

  await signInMember(page, '/vi/suggestions');

  // Identity isolation & plain-text decisionNote check: wait for own seeded rows first, then assert no identity
  await expect(page.getByTestId('my-suggestions-list').locator('li')).toHaveCount(3);
  await expect(page.getByText('Lá mắc mật')).toBeVisible();
  await expect(page.getByText('Minh Secret Identity')).toHaveCount(0);
  await expect(page.getByText('Ngò gai')).toHaveCount(0);
  await expect(page.getByTestId('my-suggestions-list').locator('script, p a')).toHaveCount(0);
  await expect(page.getByText('Giữ tên chung <script>alert(1)</script> https://example.test')).toBeVisible();

  // Inject submitter into member list JSON to prove renderer never leaks submitter identity
  await page.route('**/api/member/suggestions?*', async (route) => {
    const res = await route.fetch();
    const payload = await res.json();
    return route.fulfill({
      json: {
        ...payload,
        items: payload.items.map((item: Record<string, unknown>) => ({
          ...item,
          submitter: { id: 99, displayName: 'Minh Secret Identity' },
        })),
      },
    });
  });
  await page.reload();
  await expect(page.getByTestId('my-suggestions-list').locator('li')).toHaveCount(3);
  await expect(page.getByText('Lá mắc mật')).toBeVisible();
  await expect(page.getByText('Minh Secret Identity')).toHaveCount(0);
  await page.unroute('**/api/member/suggestions?*');

  // Obsolete item explanation & Resubmit prefill without auto-submit
  await expect(page.getByText('Đề xuất không còn áp dụng vì mục tiêu trong danh mục đã thay đổi')).toBeVisible();
  let prefillPostCalls = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/member/suggestions/ingredients') {
      prefillPostCalls++;
    }
  });
  await page.getByRole('button', { name: 'Gửi lại', exact: true }).click();
  await expect(page.locator('input[name="nameVi"]')).toHaveValue('Lá mắc mật');
  await expect(page.locator('input[name="nameEn"]')).toHaveValue('Clausena indica');
  await page.waitForTimeout(150);
  expect(prefillPostCalls).toBe(0);

  // Mutant check: no premature receipt & pending guard on dblclick + Enter
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { sugReceipts: seen });
    const watch = () => {
      for (const el of document.querySelectorAll('[data-testid="suggestion-receipt-status"]')) {
        const t = el.textContent?.trim();
        if (t) seen.push(t);
      }
    };
    new MutationObserver(watch).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  });

  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  let hitCount = 0;
  await page.route('**/api/member/suggestions/ingredients', async (route) => {
    hitCount++;
    await gate;
    await route.continue();
  });

  await page.locator('input[name="nameVi"]').fill('Rau ngổ');
  await page.locator('input[name="nameEn"]').fill('Rice paddy herb');
  const submitBtn = page.getByTestId('new-ingredient-submit');
  await submitBtn.dblclick();
  await expect.poll(() => hitCount).toBe(1);
  await submitBtn.press('Enter');
  await submitBtn.press('Space');
  await page.waitForTimeout(150);
  expect(hitCount).toBe(1);
  expect(
    await page.evaluate(() => (window as unknown as { sugReceipts: string[] }).sugReceipts),
  ).toEqual([]);

  release();
  await expect(page.getByTestId('suggestion-receipt-status')).toContainText('Đã nhận yêu cầu của bạn.');
  await expect(page.getByTestId('suggestion-receipt-status')).toBeFocused();
  await expect(page.locator('input[name="nameVi"]')).toHaveValue('');
  await page.unroute('**/api/member/suggestions/ingredients');

  // 200 duplicate receipt
  await page.locator('input[name="nameVi"]').fill('Rau ngổ');
  await page.locator('input[name="nameEn"]').fill('Rice paddy herb');
  await page.getByTestId('new-ingredient-submit').click();
  await expect(page.getByTestId('suggestion-receipt-status')).toContainText(
    'Bạn đã gửi đề xuất này; chúng tôi đã tiếp nhận',
  );
  await expect(page.getByTestId('suggestion-receipt-status')).toBeFocused();

  // Consecutive 201 receipts with identical message at 375/768/1280 must focus receipt AND re-trigger live region each time
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.locator('input[name="nameVi"]').fill(`Rau tiến vua ${width} A`);
    await page.locator('input[name="nameEn"]').fill(`King veg ${width} A`);
    await page.getByTestId('new-ingredient-submit').click();
    await expect(page.getByText(`Rau tiến vua ${width} A`)).toBeVisible();
    await expect(page.getByTestId('suggestion-receipt-status')).toContainText('Đã nhận yêu cầu của bạn.');
    await expect(page.getByTestId('suggestion-receipt-status')).toBeFocused();
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'suggestion-receipt-status',
    );

    await page.evaluate(() => {
      const container = document.querySelector('[data-testid="suggestion-receipt-status"]');
      Object.assign(window, {
        prevReceiptBanner: container?.firstElementChild ?? null,
        liveMutations: 0,
      });
      if (container) {
        new MutationObserver(() => {
          const w = window as unknown as { liveMutations: number };
          w.liveMutations++;
        }).observe(container, { childList: true, subtree: true });
      }
    });

    await page.locator('input[name="nameVi"]').fill(`Rau tiến vua ${width} B`);
    await page.locator('input[name="nameEn"]').fill(`King veg ${width} B`);
    await page.getByTestId('new-ingredient-submit').click();
    await expect(page.getByText(`Rau tiến vua ${width} B`)).toBeVisible();
    await expect(page.getByTestId('suggestion-receipt-status')).toContainText('Đã nhận yêu cầu của bạn.');
    await expect(page.getByTestId('suggestion-receipt-status')).toBeFocused();
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'suggestion-receipt-status',
    );
    expect(
      await page.evaluate(() => {
        const w = window as unknown as { prevReceiptBanner: Element | null; liveMutations: number };
        const cur = document.querySelector('[data-testid="suggestion-receipt-status"]')?.firstElementChild ?? null;
        return cur !== null && cur !== w.prevReceiptBanner && w.liveMutations > 0;
      }),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // Keyset Load More with duplicate ID dedupe + error retry retaining existing rows
  let failLoadMore = true;
  await page.route('**/api/member/suggestions?*', async (route) => {
    const u = new URL(route.request().url());
    if (!u.searchParams.has('cursor')) {
      return route.fulfill({
        json: {
          items: [
            {
              id: 501,
              kind: 'new_ingredient',
              targetId: null,
              lang: null,
              proposedValue: 'Mùi tàu',
              proposedValueEn: 'Culantro',
              status: 'open',
              decisionNote: null,
              resolvedAt: null,
              createdAt: '2026-12-28T09:00:00Z',
              approvedValue: null,
            },
          ],
          nextCursor: 'c1',
          hasMore: true,
        },
      });
    }
    if (failLoadMore) {
      failLoadMore = false;
      return route.fulfill({ status: 500, json: { code: 'FAILED' } });
    }
    return route.fulfill({
      json: {
        items: [
          {
            id: 501,
            kind: 'new_ingredient',
            targetId: null,
            lang: null,
            proposedValue: 'Mùi tàu',
            proposedValueEn: 'Culantro',
            status: 'open',
            decisionNote: null,
            resolvedAt: null,
            createdAt: '2026-12-28T09:00:00Z',
            approvedValue: null,
          },
          obsoleteSeed,
        ],
        nextCursor: null,
        hasMore: false,
      },
    });
  });
  await page.reload();
  await expect(page.getByTestId('my-suggestions-list').locator('li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Tải thêm', exact: true }).click();
  await expect(page.getByText('Chưa tải được danh sách yêu cầu. Thử lại.')).toBeVisible();
  await expect(page.getByTestId('my-suggestions-list').locator('li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Thử lại', exact: true }).click();
  await expect(page.getByTestId('my-suggestions-list').locator('li')).toHaveCount(2);
  await page.unroute('**/api/member/suggestions?*');

  // Visual + Axe + Target size screenshots at 375/768/1280 for VI and EN
  for (const locale of ['vi', 'en'] as const) {
    for (const width of [375, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/${locale}/suggestions`);
      await expect(page.getByTestId('my-suggestions-list')).toBeVisible();
      await auditLayout(page, 'main button, main input, main a, main select');
      await page.screenshot({
        path: `../../specs/build/screenshots/T40b/member-${locale}-${width}.png`,
        fullPage: true,
      });
    }
  }
});

test('admin queue tabs keyboard/race, keyset, detail stale & side-by-side, 409 STALE/ALREADY_EXISTS/ALREADY_DECIDED, XSS/100k safety, and screenshots', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await setupMembers();

  const renameSug = await e2ePost('seed-suggestion', {
    authorEmail: 'linh@example.test',
    kind: 'rename_ingredient',
    targetId: 'ca-chua',
    lang: 'vi',
    proposedValue: 'Cà chua chín',
    baseValue: 'Cà chua',
    baseVersion: 0,
    status: 'open',
  });
  const dupNew = await e2ePost('seed-suggestion', {
    authorEmail: 'other@example.test',
    kind: 'new_ingredient',
    proposedValue: 'Ngò gai',
    proposedValueEn: 'Sawtooth coriander',
    status: 'open',
  });
  const collideNew = await e2ePost('seed-suggestion', {
    authorEmail: 'linh@example.test',
    kind: 'new_ingredient',
    proposedValue: 'Cà chua',
    proposedValueEn: 'Tomato',
    status: 'open',
  });

  await signInAdmin(page);

  // Admin list screenshots 375/768/1280 + axe
  await page.goto('/admin/suggestions');
  await expect(page.getByText('Minh Secret Identity')).toBeVisible();
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await auditLayout(page, 'main button, main select, main a');
    await page.screenshot({
      path: `../../specs/build/screenshots/T40b/admin-list-${width}.png`,
      fullPage: true,
    });
  }

  // Tab keyboard navigation + race condition: slow 'accepted' tab response must not overwrite 'rejected'
  let releaseAccepted!: () => void;
  const acceptedGate = new Promise<void>((r) => {
    releaseAccepted = r;
  });
  let acceptedStarted = false;
  await page.route('**/api/admin/suggestions?*', async (route) => {
    const st = new URL(route.request().url()).searchParams.get('status');
    if (st === 'accepted') {
      acceptedStarted = true;
      await acceptedGate;
      return route.fulfill({
        json: {
          items: [
            {
              ...dupNew,
              id: 9999,
              proposedValue: 'STALE ACCEPTED OVERWRITE',
              status: 'accepted',
            },
          ],
          nextCursor: null,
          hasMore: false,
        },
      });
    }
    return route.fulfill({ json: { items: [], nextCursor: null, hasMore: false } });
  });

  const tabs = page.getByRole('tab');
  await tabs.nth(0).press('End');
  await expect(tabs.nth(3)).toBeFocused();
  await expect(tabs.nth(3)).toHaveAttribute('aria-selected', 'true');
  await tabs.nth(3).press('Home');
  await expect(tabs.nth(0)).toBeFocused();
  await tabs.nth(0).press('ArrowRight');
  await expect(tabs.nth(1)).toBeFocused();
  await expect.poll(() => acceptedStarted).toBe(true);
  await tabs.nth(1).press('ArrowRight');
  await expect(tabs.nth(2)).toBeFocused();
  await expect(page.getByText('Chưa có đề xuất nào trong mục này.')).toBeVisible();
  releaseAccepted();
  await page.waitForTimeout(200);
  await expect(page.getByText('STALE ACCEPTED OVERWRITE')).toHaveCount(0);
  await page.unroute('**/api/admin/suggestions?*');

  // Bump target in backend so renameSug becomes STALE -> verify warning, side-by-side & 409 STALE reload
  await e2ePost('mutate-catalog', { kind: 'ingredient', id: 'ca-chua', nameVi: 'Cà chua đỏ' });
  await page.goto(`/admin/suggestions/${renameSug.id}`);
  await expect(page.getByTestId('suggestion-stale-banner')).toBeVisible();
  await expect(page.getByText('Lúc gửi (v0)')).toBeVisible();
  await expect(page.getByText('Hiện tại (v1)')).toBeVisible();

  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await auditLayout(page, 'main button, main input, main textarea, main a');
    await page.screenshot({
      path: `../../specs/build/screenshots/T40b/admin-detail-${width}.png`,
      fullPage: true,
    });
  }

  // Trigger 409 STALE on accept -> must NOT show "Đã chấp nhận", must show "Dữ liệu đã đổi, chưa áp dụng" & reload
  await page.getByRole('button', { name: 'Lưu quyết định', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('dialog').press('Escape');
  await expect(page.getByRole('button', { name: 'Lưu quyết định', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Lưu quyết định', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText('Dữ liệu đã đổi, chưa áp dụng');
  await expect(page.getByText('Đã chấp nhận — áp dụng cho')).toHaveCount(0);

  // 409 ALREADY_EXISTS on collideNew -> shows current target & stays open & mark obsolete works
  await page.goto(`/admin/suggestions/${collideNew.id}`);
  await page.getByRole('button', { name: 'Lưu quyết định', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText('Tên đã tồn tại trong danh mục');
  await expect(page.getByTestId('already-exists-current-card')).toContainText('Cà chua đỏ');
  await page.getByTestId('mark-obsolete-button').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(page.getByText('Đã đánh dấu không còn áp dụng', { exact: true })).toBeVisible();

  // Reject note validation (empty blocked) + 409 ALREADY_DECIDED reload
  await page.goto(`/admin/suggestions/${dupNew.id}`);
  await page.getByRole('radio', { name: 'Từ chối', exact: true }).check();
  await page.getByRole('button', { name: 'Lưu quyết định', exact: true }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText('Lý do bắt buộc khi từ chối');
  await page.getByRole('textbox').fill('Lý do hợp lệ');
  await page.route(`**/api/admin/suggestions/${dupNew.id}/decision`, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/problem+json',
      body: JSON.stringify({ code: 'ALREADY_DECIDED' }),
    }),
  );
  await page.getByRole('button', { name: 'Lưu quyết định', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText('Đã được xử lý bởi người khác');
  await page.unroute(`**/api/admin/suggestions/${dupNew.id}/decision`);

  // Accept dupNew cleanly
  await page.getByRole('radio', { name: 'Chấp nhận', exact: true }).check();
  await page.getByRole('button', { name: 'Lưu quyết định', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận', exact: true }).click();
  await expect(page.getByText('Đã chấp nhận — áp dụng cho')).toBeVisible();

  // XSS + 100k non-breaking payload at 360px: no script, no link, no horizontal overflow
  await page.route(`**/api/admin/suggestions/${dupNew.id}`, async (route) => {
    const res = await route.fetch();
    const detail = await res.json();
    return route.fulfill({
      json: {
        ...detail,
        proposedValue: `<script>alert(1)</script> javascript:alert(1) https://example.test ${'x'.repeat(100_000)}`,
        decisionNote: `<script>alert(2)</script> https://example.test ${'y'.repeat(10_000)}`,
      },
    });
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.reload();
  await expect(page.locator('main').getByText('x'.repeat(500), { exact: false })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.locator('main').locator('script, p a')).toHaveCount(0);
});
