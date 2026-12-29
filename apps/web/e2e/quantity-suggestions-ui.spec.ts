import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Request } from '@playwright/test';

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

async function setupBase() {
  await e2ePost('reset-members');
  await e2ePost('reset-quantity-suggestions');
  await e2ePost('seed-member', {
    email: 'linh@example.test',
    displayName: 'Linh Author',
    password,
    verified: true,
  });
  await e2ePost('seed-member', {
    email: 'minh@example.test',
    displayName: 'Minh Reader',
    password,
    verified: true,
  });
  await e2ePost('seed-mutual-friends', {
    emailA: 'linh@example.test',
    emailB: 'minh@example.test',
  });

  const publicPost = await e2ePost('seed-post', {
    authorEmail: 'linh@example.test',
    body: 'Canh cà chua trứng dễ làm tại nhà.',
    visibility: 'public',
    status: 'published',
    recipe: {
      title: 'Canh cà chua trứng',
      language: 'vi',
      cuisineId: 'viet',
      servings: 2,
      ingredients: [
        { ingredientId: 'ca-chua', amountText: '2  ', unitId: 'qua', role: 'main', optional: false },
        { ingredientId: 'ca-chua', amountText: '1', unitId: null, role: 'secondary', optional: true },
        { ingredientId: 'trung-ga', amountText: '2', unitId: 'qua', role: 'main', optional: false },
      ],
      steps: ['Đun sôi và khuấy trứng.'],
    },
  });

  const friendsPost = await e2ePost('seed-post', {
    authorEmail: 'linh@example.test',
    body: 'Bài chỉ bạn bè xem.',
    visibility: 'friends',
    status: 'published',
    recipe: {
      title: 'Món bạn bè',
      language: 'vi',
      cuisineId: 'viet',
      servings: 2,
      ingredients: [
        { ingredientId: 'muoi', amountText: '1', unitId: 'thia', role: 'secondary', optional: false },
      ],
      steps: ['Trộn đều.'],
    },
  });

  return { publicPost, friendsPost };
}

async function signInMember(page: Page, email: string, next: string) {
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

async function auditLayout(page: Page, targetSelector?: string) {
  const axe = await new AxeBuilder({ page }).analyze();
  expect(
    axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
  ).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  if (targetSelector) {
    const rects = await page
      .locator(targetSelector)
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

test('AC1-AC3 & SSR non-leakage: /recipes untouched, guest Q06 + admin-only treated as guest, author never sees button, 7-key verbatim + position + STALE + errors + pending guard', async ({
  page,
  context,
  playwright,
}) => {
  test.setTimeout(120_000);
  const { publicPost, friendsPost } = await setupBase();
  const webBaseUrl = `http://127.0.0.1:${process.env.E2E_WEB_PORT ?? 3100}`;
  const verifierReq = await playwright.request.newContext({ baseURL: webBaseUrl });

  try {
    const csrfRes = await verifierReq.get('/api/member/csrf');
    expect(csrfRes.status()).toBe(200);
    const csrfJson = (await csrfRes.json()) as { headerName: string; token: string };
    expect(csrfJson.headerName).toBeTruthy();
    expect(csrfJson.token).toBeTruthy();
    const loginRes = await verifierReq.post('/api/member/login', {
      headers: { [csrfJson.headerName]: csrfJson.token },
      data: { email: 'linh@example.test', password },
    });
    expect(loginRes.status()).toBe(200);

    const assertSuggestionExistsOnServer = async (sugId: number, marker: string) => {
      const listRes = await verifierReq.get('/api/member/quantity-suggestions/incoming?status=open');
      expect(listRes.status()).toBe(200);
      const listJson = (await listRes.json()) as {
        items: Array<{ id: number; proposed: { amountText: string } }>;
      };
      expect(
        listJson.items.some((item) => item.id === sugId && item.proposed.amountText === marker),
      ).toBe(true);
    };

    // Seed a quantity suggestion to verify SSR HTML of public post NEVER leaks suggestion data or submitter identity
    const ssrSug = await e2ePost('seed-quantity-suggestion', {
      authorEmail: 'minh@example.test',
      postId: publicPost.id,
      linePosition: 0,
      proposedAmountText: '99-SSR-LEAK-MARKER',
      proposedUnitId: 'qua',
      status: 'open',
    });

    // /recipes/* DOM unchanged: zero suggest buttons
    await page.goto('/vi/recipes/canh-ca-chua-trung');
    await expect(page.locator('[data-testid^="suggest-quantity-line-"]')).toHaveCount(0);

    // Guest Q06: zero /api/member/quantity-suggestions* or POST submit calls, focus return on Esc & backdrop
    let guestApiHits = 0;
    const onGuestQtyReq = (req: Request) => {
      const p = new URL(req.url()).pathname;
      if (p.includes('quantity-suggestions')) guestApiHits++;
    };
    page.on('request', onGuestQtyReq);

    await assertSuggestionExistsOnServer(ssrSug.id, '99-SSR-LEAK-MARKER');
    const guestRes = await page.request.get(`/vi/posts/${publicPost.id}`);
    const guestHtml = await guestRes.text();
    expect(guestHtml).not.toContain('99-SSR-LEAK-MARKER');
    expect(guestHtml).not.toContain('Minh Reader');

    await page.goto(`/vi/posts/${publicPost.id}`);
    const line0Btn = page.getByTestId('suggest-quantity-line-0');
    const line1Btn = page.getByTestId('suggest-quantity-line-1');
    await expect(line0Btn).toHaveAttribute('aria-label', 'Góp ý định lượng cho Cà chua');
    await expect(line1Btn).toHaveAttribute('aria-label', 'Góp ý định lượng cho Cà chua');

    await line1Btn.click();
    await expect(page.getByTestId('quantity-suggestion-guest')).toBeVisible();
    await expect(page.getByTestId('quantity-suggestion-guest-login')).toHaveAttribute(
      'href',
      `/vi/login?next=${encodeURIComponent(`/vi/posts/${publicPost.id}`)}`,
    );
    expect(guestApiHits).toBe(0);

    await page.getByRole('dialog').press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(line1Btn).toBeFocused();

    // Backdrop click closes & returns focus
    await line0Btn.click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const backdropBox = await page.getByTestId('modal-backdrop').boundingBox();
    expect(backdropBox).not.toBeNull();
    await page.mouse.click(backdropBox!.x + 4, backdropBox!.y + 4);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(line0Btn).toBeFocused();

    // Admin-only session (separate from member) -> still treated as guest, SSR does not leak suggestions
    await signInAdmin(page);
    await assertSuggestionExistsOnServer(ssrSug.id, '99-SSR-LEAK-MARKER');
    const adminPublicHtml = await (await page.request.get(`/vi/posts/${publicPost.id}`)).text();
    expect(adminPublicHtml).not.toContain('99-SSR-LEAK-MARKER');
    expect(adminPublicHtml).not.toContain('Minh Reader');
    await page.reload();
    await line0Btn.click();
    await expect(page.getByTestId('quantity-suggestion-guest')).toBeVisible();
    await page.getByRole('dialog').press('Escape');
    expect(guestApiHits).toBe(0);
    page.off('request', onGuestQtyReq);
    await context.clearCookies();

    // Author NEVER sees suggest button even for a single frame (MutationObserver before navigation)
    await signInMember(page, 'linh@example.test', `/vi/posts/${publicPost.id}`);
    await assertSuggestionExistsOnServer(ssrSug.id, '99-SSR-LEAK-MARKER');
    const authorPublicHtml = await (await page.request.get(`/vi/posts/${publicPost.id}`)).text();
    expect(authorPublicHtml).not.toContain('99-SSR-LEAK-MARKER');
    expect(authorPublicHtml).not.toContain('Minh Reader');

    const authorPage = await context.newPage();
    try {
      await authorPage.addInitScript(() => {
        Object.assign(window, { sawSuggestButtonAsAuthor: false });
        new MutationObserver(() => {
          if (document.querySelector('[data-testid^="suggest-quantity-line-"]')) {
            Object.assign(window, { sawSuggestButtonAsAuthor: true });
          }
        }).observe(document, { childList: true, subtree: true });
      });
      await authorPage.goto(`/vi/posts/${publicPost.id}`);
      await expect(authorPage.getByTestId('detail-edit-btn')).toBeVisible();
      await authorPage.waitForTimeout(150);
      expect(
        await authorPage.evaluate(() => (window as unknown as { sawSuggestButtonAsAuthor: boolean }).sawSuggestButtonAsAuthor),
      ).toBe(false);
      await expect(authorPage.locator('[data-testid^="suggest-quantity-line-"]')).toHaveCount(0);
    } finally {
      await authorPage.close();
    }
    await expect(page.getByTestId('detail-edit-btn')).toBeVisible();

    // PM-03: Pre-existing modal (ChangeVisibilityModal) must NOT close when clicking backdrop
    await page.getByTestId('detail-visibility-btn').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    const visBackdropBox = await page.getByTestId('modal-backdrop').boundingBox();
    expect(visBackdropBox).not.toBeNull();
    await page.mouse.click(visBackdropBox!.x + 4, visBackdropBox!.y + 4);
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('dialog').press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // PM-06: Backdrop click preserves focus inside dialog so keyboard Esc closes; clicking title focuses dialog (no outline) and Tab/Shift+Tab stay inside
    const visBtn = page.getByTestId('detail-visibility-btn');
    await visBtn.click();
    const visDialog = page.getByRole('dialog');
    await expect(visDialog).toBeVisible();
    const visBox2 = await page.getByTestId('modal-backdrop').boundingBox();
    expect(visBox2).not.toBeNull();
    await page.mouse.click(visBox2!.x + 4, visBox2!.y + 4);
    expect(
      await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]');
        return Boolean(dlg && document.activeElement && dlg.contains(document.activeElement));
      }),
    ).toBe(true);
    await page.keyboard.press('Escape');
    await expect(visDialog).toHaveCount(0);
    await expect(visBtn).toBeFocused();

    await visBtn.click();
    await expect(visDialog).toBeVisible();
    await page.locator('#change-visibility-modal-title').click();
    const titleClickState = await page.evaluate(() => {
      const dlg = document.querySelector('[role="dialog"]');
      return {
        isDialogFocused: Boolean(dlg && document.activeElement === dlg),
        outlineStyle: dlg ? getComputedStyle(dlg).outlineStyle : null,
      };
    });
    expect(titleClickState.isDialogFocused).toBe(true);
    expect(titleClickState.outlineStyle).toBe('none');

    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]');
        const active = document.activeElement;
        return Boolean(dlg && active && dlg.contains(active) && active.getAttribute('aria-label') === 'Đóng hộp thoại');
      }),
    ).toBe(true);

    await page.locator('#change-visibility-modal-title').click();
    await page.keyboard.press('Shift+Tab');
    expect(
      await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]');
        const active = document.activeElement;
        return Boolean(dlg && active && dlg.contains(active) && active.textContent?.trim() === 'Hủy');
      }),
    ).toBe(true);

    await page.keyboard.press('Escape');
    await expect(visDialog).toHaveCount(0);
    await expect(visBtn).toBeFocused();

    // PM-04: Changing visibility on public post updates PostOwnerActionsBar version/visibility BEFORE router.refresh() resolves
    let holdRscRefresh = true;
    let releaseRscRefresh!: () => void;
    const rscRefreshGate = new Promise<void>((resolve) => {
      releaseRscRefresh = resolve;
    });
    const pendingRscRoutes: Array<Promise<void>> = [];
    await page.route(`**/vi/posts/${publicPost.id}*`, async (route) => {
      if (holdRscRefresh && route.request().headers().rsc) {
        const continued = rscRefreshGate.then(() => route.continue());
        pendingRscRoutes.push(continued);
        await continued;
        return;
      }
      await route.continue();
    });
    const putPayloads: Array<{ visibility?: string; version?: number }> = [];
    const putStatuses: number[] = [];
    await page.route(`**/api/member/posts/${publicPost.id}`, async (route) => {
      if (route.request().method() === 'PUT') {
        putPayloads.push(route.request().postDataJSON() as { visibility?: string; version?: number });
        const response = await route.fetch();
        putStatuses.push(response.status());
        return route.fulfill({ response });
      }
      return route.continue();
    });

    await page.getByTestId('detail-visibility-btn').click();
    await page.locator('[data-visibility-option="friends"]').click();
    await page.getByTestId('save-visibility-btn').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('detail-visibility-btn')).toContainText('Bạn bè');

    // Second update while router.refresh() is still pending MUST use new version (1), not stale version (0)
    await page.getByTestId('detail-visibility-btn').click();
    await page.locator('[data-visibility-option="public"]').click();
    await page.getByTestId('save-visibility-btn').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('detail-visibility-btn')).toContainText('Công khai');

    expect(putPayloads).toHaveLength(2);
    expect(putPayloads[0]).toMatchObject({ visibility: 'friends', version: 0 });
    expect(putPayloads[1]).toMatchObject({ visibility: 'public', version: 1 });
    expect(putStatuses).toEqual([200, 200]);

    holdRscRefresh = false;
    releaseRscRefresh();
    await Promise.all(pendingRscRoutes);
    await page.unroute(`**/api/member/posts/${publicPost.id}`);
    await page.unroute(`**/vi/posts/${publicPost.id}*`);

    // Sign in as reader (Minh): non-public friends post must NOT show suggest button
    await context.clearCookies();
    await e2ePost('reset-quantity-suggestions');
    await signInMember(page, 'minh@example.test', `/vi/posts/${friendsPost.id}`);
    await expect(page.locator('[data-post-body="true"]')).toBeVisible();
    await page.waitForTimeout(150);
    await expect(page.locator('[data-testid^="suggest-quantity-line-"]')).toHaveCount(0);

    // PM-05: Re-seed a suggestion before measuring Submitter's SSR HTML, verify existence on server,
    // and check submitter name only inside <main> (where header account menu is excluded)
    const readerSsrSug = await e2ePost('seed-quantity-suggestion', {
      authorEmail: 'minh@example.test',
      postId: publicPost.id,
      linePosition: 2,
      proposedAmountText: '99-SSR-LEAK-MARKER',
      proposedUnitId: 'qua',
      status: 'open',
    });
    await assertSuggestionExistsOnServer(readerSsrSug.id, '99-SSR-LEAK-MARKER');
    const readerPublicHtml = await (await page.request.get(`/vi/posts/${publicPost.id}`)).text();
    expect(readerPublicHtml).not.toContain('99-SSR-LEAK-MARKER');
    const mainStart = readerPublicHtml.indexOf('<main');
    const mainEnd = readerPublicHtml.indexOf('</main>');
    expect(mainStart).toBeGreaterThanOrEqual(0);
    expect(mainEnd).toBeGreaterThan(mainStart);
    expect(readerPublicHtml.slice(mainStart, mainEnd)).not.toContain('Minh Reader');
    await e2ePost('reset-quantity-suggestions');

    await page.goto(`/vi/posts/${publicPost.id}`);
    await expect(line0Btn).toBeVisible();
    await expect(line1Btn).toBeVisible();

    // Open row 1 (second Cà chua row, position 1, amountText '1', unit null)
    await line1Btn.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(page.getByTestId('quantity-suggestion-context')).toContainText('Canh cà chua trứng');
    await expect(page.getByTestId('quantity-suggestion-context')).toContainText('2 phần');
    await expect(page.getByTestId('quantity-suggestion-context')).toContainText('Cà chua');
    await expect(page.getByTestId('quantity-suggestion-context')).toContainText('1 (Không đơn vị)');

    const amountInput = dialog.locator('input[name="amountText"]');
    const unitSelect = dialog.locator('select[name="unitId"]');
    await expect(amountInput).toHaveValue('1');
    await expect(unitSelect).toHaveValue('');

    // Client blocks empty, >100 code points, no-change without calling server
    let submitHits = 0;
    await page.route(`**/api/member/posts/${publicPost.id}/quantity-suggestions`, async (route) => {
      submitHits++;
      await route.continue();
    });

    await amountInput.fill('   ');
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(amountInput).toHaveAttribute('aria-invalid', 'true');
    await expect(dialog).toContainText('Vui lòng nhập lượng đề xuất.');

    await amountInput.fill('😀'.repeat(101));
    await expect(dialog.getByText('101/100', { exact: true })).toBeVisible();
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(dialog).toContainText('Định lượng không được vượt quá 100 ký tự.');

    await amountInput.fill('1');
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(dialog).toContainText('Lượng và đơn vị đề xuất trùng với hiện tại.');
    expect(submitHits).toBe(0);
    await page.unroute(`**/api/member/posts/${publicPost.id}/quantity-suggestions`);

    // Numeric '0' passes client and displays server VALIDATION_FAILED field error with aria-invalid + aria-describedby
    await amountInput.fill('0');
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(amountInput).toHaveAttribute('aria-invalid', 'true');
    const describedBy = await amountInput.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    await expect(dialog).toContainText('Định lượng dạng số phải lớn hơn 0');
    await expect(amountInput).toHaveValue('0');

    // Distinct error codes preserve input
    await amountInput.fill('3');
    const errorCases = [
      {
        status: 409,
        body: {
          code: 'ALREADY_OPEN',
          openSuggestion: { id: 88, amountText: '5', unit: { id: 'qua', nameVi: 'quả', nameEn: 'pcs' }, status: 'open' },
        },
        expected: 'Bạn đã có góp ý đang chờ duyệt cho dòng này: 5 quả.',
      },
      { status: 400, body: { code: 'RECIPE_NOT_PUBLIC' }, expected: 'Bài viết không còn công khai để góp ý.' },
      { status: 400, body: { code: 'TARGET_NOT_FOUND' }, expected: 'Bài viết hoặc dòng nguyên liệu không còn.' },
      { status: 400, body: { code: 'CANNOT_SUGGEST_OWN' }, expected: 'Không thể góp ý trên bài đăng của chính mình.' },
      { status: 404, body: { code: 'NOT_FOUND' }, expected: 'Bài viết hoặc dòng nguyên liệu không còn.' },
      { status: 401, body: { code: 'UNAUTHORIZED' }, expected: 'Phiên đăng nhập đã hết hạn.' },
      { status: 429, body: { code: 'TOO_MANY_OPEN_SUGGESTIONS' }, retryAfter: '73', expected: '73 giây' },
      {
        status: 429,
        body: { code: 'TOO_MANY_REQUESTS' },
        retryAfter: new Date(Date.now() + 55_000).toUTCString(),
        expected: 'Bạn thao tác quá nhiều lần.',
      },
      { status: 500, body: { code: 'INTERNAL' }, expected: 'Không thể gửi góp ý. Vui lòng thử lại.' },
      { status: 0, body: null, expected: 'Không thể gửi góp ý. Vui lòng thử lại.' },
    ];

    for (const c of errorCases) {
      await page.route(`**/api/member/posts/${publicPost.id}/quantity-suggestions`, (route) =>
        c.status === 0
          ? route.abort()
          : route.fulfill({
              status: c.status,
              headers: c.retryAfter ? { 'Retry-After': c.retryAfter } : undefined,
              contentType: 'application/problem+json',
              body: JSON.stringify(c.body),
            }),
      );
      await page.getByTestId('quantity-suggestion-submit').click();
      await expect(page.getByTestId('quantity-suggestion-alert')).toContainText(c.expected);
      await expect(amountInput).toHaveValue('3');
      if (c.status === 401) {
        await expect(page.getByTestId('quantity-suggestion-alert').getByRole('link')).toHaveAttribute(
          'href',
          `/vi/login?next=${encodeURIComponent(`/vi/posts/${publicPost.id}`)}`,
        );
      }
      await page.unroute(`**/api/member/posts/${publicPost.id}/quantity-suggestions`);
    }

    // QA-01: Error -> Retry -> Error -> alert stays focused and Esc closes; Error -> Retry -> 201 -> receipt focused
    await page.route(`**/api/member/posts/${publicPost.id}/quantity-suggestions`, (route) =>
      route.fulfill({ status: 500, contentType: 'application/problem+json', body: JSON.stringify({ code: 'INTERNAL' }) }),
    );
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(page.getByTestId('quantity-suggestion-alert')).toContainText('Không thể gửi góp ý. Vui lòng thử lại.');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'quantity-suggestion-alert',
    );
    await page.getByTestId('quantity-suggestion-alert').getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByTestId('quantity-suggestion-alert')).toContainText('Không thể gửi góp ý. Vui lòng thử lại.');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'quantity-suggestion-alert',
    );
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(line1Btn).toBeFocused();
    await page.unroute(`**/api/member/posts/${publicPost.id}/quantity-suggestions`);

    await line1Btn.click();
    await amountInput.fill('3');
    let qa01Attempt = 0;
    await page.route(`**/api/member/posts/${publicPost.id}/quantity-suggestions`, (route) => {
      qa01Attempt++;
      if (qa01Attempt === 1) {
        return route.fulfill({
          status: 500,
          contentType: 'application/problem+json',
          body: JSON.stringify({ code: 'INTERNAL' }),
        });
      }
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 777, status: 'open' }),
      });
    });
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(page.getByTestId('quantity-suggestion-alert')).toBeVisible();
    await page.getByTestId('quantity-suggestion-alert').getByRole('button', { name: 'Thử lại' }).click();
    await expect(page.getByTestId('quantity-suggestion-receipt')).toContainText('Đã nhận yêu cầu của bạn.');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('data-testid'))).toBe(
      'quantity-suggestion-receipt',
    );
    await page.unroute(`**/api/member/posts/${publicPost.id}/quantity-suggestions`);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // PM-07: Network error -> Retry (hold request) -> activeElement stays inside dialog -> 400 unitId -> focus moves to unit after pending=false, translated error, Esc closes
    await line1Btn.click();
    await amountInput.fill('3');
    await unitSelect.selectOption('qua');
    let pm07Attempt = 0;
    let signalPm07InFlight!: () => void;
    const pm07InFlight = new Promise<void>((r) => {
      signalPm07InFlight = r;
    });
    let releasePm07!: () => void;
    const pm07Gate = new Promise<void>((r) => {
      releasePm07 = r;
    });
    await page.route(`**/api/member/posts/${publicPost.id}/quantity-suggestions`, async (route) => {
      pm07Attempt++;
      if (pm07Attempt === 1) {
        return route.abort();
      }
      signalPm07InFlight();
      await pm07Gate;
      return route.fulfill({
        status: 400,
        contentType: 'application/problem+json',
        body: JSON.stringify({
          code: 'VALIDATION_FAILED',
          errors: [{ field: 'unitId', code: 'UNKNOWN_UNIT', message: 'Raw server unit error' }],
        }),
      });
    });
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(page.getByTestId('quantity-suggestion-alert')).toContainText('Không thể gửi góp ý. Vui lòng thử lại.');
    await page.getByTestId('quantity-suggestion-alert').getByRole('button', { name: 'Thử lại' }).click();
    await pm07InFlight;
    await expect(page.getByTestId('quantity-suggestion-alert')).toHaveCount(0);
    expect(
      await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]');
        const active = document.activeElement;
        return Boolean(dlg && active && active !== document.body && dlg.contains(active));
      }),
    ).toBe(true);
    await page.keyboard.press('Tab');
    expect(
      await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]');
        const active = document.activeElement;
        return Boolean(dlg && active && active !== document.body && dlg.contains(active));
      }),
    ).toBe(true);
    releasePm07();
    await expect(unitSelect).toBeFocused();
    await expect(unitSelect).toHaveAttribute('aria-invalid', 'true');
    await expect(dialog).toContainText('Đơn vị đã chọn không tồn tại.');
    await expect(dialog).not.toContainText('Raw server unit error');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(line1Btn).toBeFocused();
    await page.unroute(`**/api/member/posts/${publicPost.id}/quantity-suggestions`);

    await line1Btn.click();
    await amountInput.fill('3');

    // Pending guard + no premature MSG-08 + Esc/backdrop blocked while pending -> 201 -> 200 duplicate
    await page.evaluate(() => {
      const receipts: string[] = [];
      Object.assign(window, { qtyReceipts: receipts });
      new MutationObserver(() => {
        for (const el of document.querySelectorAll('[data-testid="quantity-suggestion-receipt"]')) {
          const t = el.textContent?.trim();
          if (t) receipts.push(t);
        }
      }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });

    let releaseSubmit!: () => void;
    const submitGate = new Promise<void>((r) => {
      releaseSubmit = r;
    });
    let postHits = 0;
    let capturedBody: Record<string, unknown> | null = null;
    await page.route(`**/api/member/posts/${publicPost.id}/quantity-suggestions`, async (route) => {
      postHits++;
      capturedBody = route.request().postDataJSON() as Record<string, unknown>;
      await submitGate;
      await route.continue();
    });

    await unitSelect.selectOption('qua');
    const submitBtn = page.getByTestId('quantity-suggestion-submit');
    await submitBtn.dblclick();
    await expect.poll(() => postHits).toBe(1);
    await submitBtn.press('Enter');
    await expect(dialog).toBeVisible();
    // Esc & backdrop must NOT close while pending
    await dialog.press('Escape');
    await expect(dialog).toBeVisible();
    const backdropWhilePending = await page.getByTestId('modal-backdrop').boundingBox();
    await page.mouse.click(backdropWhilePending!.x + 4, backdropWhilePending!.y + 4);
    await expect(dialog).toBeVisible();

    expect(postHits).toBe(1);
    expect(capturedBody).toEqual({
      position: 1,
      ingredientId: 'ca-chua',
      baseAmountText: '1',
      baseUnitId: null,
      servings: 2,
      amountText: '3',
      unitId: 'qua',
    });
    expect(
      await page.evaluate(() => (window as unknown as { qtyReceipts: string[] }).qtyReceipts),
    ).toEqual([]);

    releaseSubmit();
    await expect(page.getByTestId('quantity-suggestion-receipt')).toContainText('Đã nhận yêu cầu của bạn.');
    await expect(page.getByTestId('quantity-suggestion-receipt')).toContainText(
      'Công thức chưa đổi cho đến khi tác giả chấp nhận.',
    );
    await expect(page.getByTestId('quantity-receipt-view-list')).toHaveAttribute(
      'href',
      '/vi/suggestions?tab=quantity',
    );
    await page.unroute(`**/api/member/posts/${publicPost.id}/quantity-suggestions`);

    // Close and open row 0 (verbatim baseAmountText '2  ') -> QA-04 blocks immediate unchanged submit -> trigger STALE -> no auto-resubmit -> manual resubmit uses new base -> 200/201
    await dialog.press('Escape');
    await line0Btn.click();
    const d0 = page.getByRole('dialog');
    await expect(d0.locator('input[name="amountText"]')).toHaveValue('2  ');
    let qa04Hits = 0;
    await page.route(`**/api/member/posts/${publicPost.id}/quantity-suggestions`, async (route) => {
      qa04Hits++;
      await route.continue();
    });
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(d0).toContainText('Lượng và đơn vị đề xuất trùng với hiện tại.');
    expect(qa04Hits).toBe(0);
    await page.unroute(`**/api/member/posts/${publicPost.id}/quantity-suggestions`);

    await d0.locator('input[name="amountText"]').fill('5');
    await d0.locator('select[name="unitId"]').selectOption('');

    // Mutate row 0 on server to create STALE
    await e2ePost('mutate-post-recipe', {
      id: publicPost.id,
      servings: 4,
      ingredients: [
        { ingredientId: 'ca-chua', amountText: '3', unitId: 'thia', role: 'main', optional: false },
        { ingredientId: 'ca-chua', amountText: '1', unitId: null, role: 'secondary', optional: true },
        { ingredientId: 'trung-ga', amountText: '2', unitId: 'qua', role: 'main', optional: false },
      ],
    });

    const bodies: Array<Record<string, unknown>> = [];
    await page.route(`**/api/member/posts/${publicPost.id}/quantity-suggestions`, async (route) => {
      bodies.push(route.request().postDataJSON() as Record<string, unknown>);
      await route.continue();
    });

    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(page.getByTestId('quantity-suggestion-alert')).toContainText(
      'Dữ liệu đã thay đổi. Hãy xem lại trước khi lưu.',
    );
    // Kept user input & updated current context, NO auto-resubmit
    await expect(d0.locator('input[name="amountText"]')).toHaveValue('5');
    await expect(d0.locator('select[name="unitId"]')).toHaveValue('');
    await expect(page.getByTestId('quantity-suggestion-context')).toContainText('4 phần');
    await expect(page.getByTestId('quantity-suggestion-context')).toContainText('3 thìa');
    await page.waitForTimeout(150);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toMatchObject({
      position: 0,
      baseAmountText: '2  ',
      baseUnitId: 'qua',
      servings: 2,
    });

    // Manual resubmit uses updated base from STALE current
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(page.getByTestId('quantity-suggestion-receipt')).toContainText('Đã nhận yêu cầu của bạn.');
    expect(bodies).toHaveLength(2);
    expect(bodies[1]).toEqual({
      position: 0,
      ingredientId: 'ca-chua',
      baseAmountText: '3',
      baseUnitId: 'thia',
      servings: 4,
      amountText: '5',
      unitId: null,
    });
    await page.unroute(`**/api/member/posts/${publicPost.id}/quantity-suggestions`);

    // STALE when current.ingredient.id differs from opened line -> blocks resubmit & invites reload
    await d0.press('Escape');
    await line0Btn.click();
    await page.getByRole('dialog').locator('input[name="amountText"]').fill('7');
    await page.route(`**/api/member/posts/${publicPost.id}/quantity-suggestions`, (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/problem+json',
        body: JSON.stringify({
          code: 'STALE',
          current: {
            position: 0,
            ingredient: { id: 'trung-ga', nameVi: 'Trứng gà', nameEn: 'Chicken eggs' },
            amountText: '2',
            unit: null,
            servings: 4,
          },
        }),
      }),
    );
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(page.getByTestId('quantity-suggestion-alert')).toContainText(
      'Dòng nguyên liệu tại vị trí này đã đổi sang nguyên liệu khác.',
    );
    await expect(page.getByTestId('quantity-suggestion-submit')).toHaveAttribute('aria-disabled', 'true');
    await page.unroute(`**/api/member/posts/${publicPost.id}/quantity-suggestions`);

    // Duplicate 200 notice on identical open suggestion (after reloading page to match updated base)
    await d0.press('Escape');
    await page.reload();
    await line0Btn.click();
    await page.getByRole('dialog').locator('input[name="amountText"]').fill('5');
    await page.getByRole('dialog').locator('select[name="unitId"]').selectOption('');
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(page.getByTestId('quantity-suggestion-receipt')).toContainText('Đã nhận yêu cầu của bạn.');
    await expect(page.getByTestId('quantity-suggestion-receipt')).toContainText('Bạn đã gửi góp ý này rồi');

    // QA-03: EN UI maps server FieldError.code to EN strings and never shows raw Vietnamese server messages
    await page.goto(`/en/posts/${publicPost.id}`);
    await page.getByTestId('suggest-quantity-line-1').click();
    const enDialog = page.getByRole('dialog');
    await enDialog.locator('input[name="amountText"]').fill('0');
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(enDialog).toContainText('Numeric quantity must be greater than 0.');
    await expect(enDialog).not.toContainText('Định lượng dạng số phải lớn hơn 0');

    await enDialog.locator('input[name="amountText"]').fill('6');
    await page.route(`**/api/member/posts/${publicPost.id}/quantity-suggestions`, (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/problem+json',
        body: JSON.stringify({
          code: 'VALIDATION_FAILED',
          errors: [{ field: 'unitId', code: 'UNKNOWN_UNIT', message: 'Đơn vị không tồn tại' }],
        }),
      }),
    );
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(enDialog).toContainText('Selected unit does not exist.');
    await expect(enDialog).not.toContainText('Đơn vị không tồn tại');
    await page.unroute(`**/api/member/posts/${publicPost.id}/quantity-suggestions`);

    await page.route(`**/api/member/posts/${publicPost.id}/quantity-suggestions`, (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/problem+json',
        body: JSON.stringify({
          code: 'VALIDATION_FAILED',
          errors: [{ field: 'amountText', code: 'UNKNOWN_CODE', message: 'Thông báo tiếng Việt lạ' }],
        }),
      }),
    );
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(enDialog).toContainText('Invalid amount.');
    await expect(enDialog).not.toContainText('Thông báo tiếng Việt lạ');
    await page.unroute(`**/api/member/posts/${publicPost.id}/quantity-suggestions`);

    // R2-02: EN modal maps 400 error on field !== amountText/unitId (servings) instead of showing raw server message
    await page.route(`**/api/member/posts/${publicPost.id}/quantity-suggestions`, (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/problem+json',
        body: JSON.stringify({
          code: 'VALIDATION_FAILED',
          errors: [{ field: 'servings', code: 'INVALID_SERVINGS', message: 'Khẩu phần sai từ server' }],
        }),
      }),
    );
    await page.getByTestId('quantity-suggestion-submit').click();
    await expect(page.getByTestId('quantity-suggestion-alert')).toContainText(
      'Invalid request data. Please check and try again.',
    );
    await expect(page.getByTestId('quantity-suggestion-alert')).not.toContainText(
      'Khẩu phần sai từ server',
    );
    await page.unroute(`**/api/member/posts/${publicPost.id}/quantity-suggestions`);
  } finally {
    await verifierReq.dispose();
  }
});

test('AC4 & AC8: My requests Quantity tab (?tab=quantity), isolated API, 4 statuses, postAvailable=false no link, obsolete link, keyset, and VI/EN screenshots', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { publicPost, friendsPost } = await setupBase();

  await e2ePost('seed-quantity-suggestion', {
    authorEmail: 'minh@example.test',
    postId: publicPost.id,
    linePosition: 0,
    proposedAmountText: '3',
    proposedUnitId: 'qua',
    status: 'accepted',
  });
  const obsSug = await e2ePost('seed-quantity-suggestion', {
    authorEmail: 'minh@example.test',
    postId: publicPost.id,
    linePosition: 1,
    proposedAmountText: '2',
    proposedUnitId: 'qua',
    status: 'obsolete',
  });
  // Unfriend Minh so friendsPost becomes postAvailable=false
  await e2ePost('seed-mutual-friends', {
    emailA: 'linh@example.test',
    emailB: 'minh@example.test',
    remove: true,
  });
  await e2ePost('seed-quantity-suggestion', {
    authorEmail: 'minh@example.test',
    postId: friendsPost.id,
    linePosition: 0,
    proposedAmountText: '2',
    proposedUnitId: 'thia',
    status: 'rejected',
    decisionNote: 'Giữ 1 thìa <script>alert(1)</script> https://example.test',
  });

  await signInMember(page, 'minh@example.test', '/vi/suggestions');

  // Default tab 'Danh mục' MUST NOT call /api/member/quantity-suggestions
  let qtyCalls = 0;
  let catCalls = 0;
  page.on('request', (req) => {
    const p = new URL(req.url()).pathname;
    if (p === '/api/member/quantity-suggestions') qtyCalls++;
    if (p === '/api/member/suggestions') catCalls++;
  });

  await expect(page.getByTestId('suggestions-list-tab-catalog')).toHaveAttribute('aria-selected', 'true');
  await page.waitForTimeout(150);
  expect(qtyCalls).toBe(0);

  // ?tab=quantity opens Quantity tab directly and does NOT call /api/member/suggestions
  qtyCalls = 0;
  catCalls = 0;
  await page.goto('/vi/suggestions?tab=quantity');
  await expect(page.getByTestId('suggestions-list-tab-quantity')).toHaveAttribute('aria-selected', 'true');
  const qtyList = page.getByTestId('my-quantity-suggestions-list');
  await expect(qtyList.locator('li')).toHaveCount(3);
  expect(catCalls).toBe(0);
  expect(qtyCalls).toBe(1);

  await expect(qtyList).toContainText('Giá trị đã áp dụng:');
  await expect(qtyList).toContainText('Giữ 1 thìa <script>alert(1)</script> https://example.test');
  await expect(qtyList.locator('script, p a')).toHaveCount(0);
  await expect(qtyList).toContainText('Bài không còn xem được');
  await expect(qtyList).not.toContainText('Món bạn bè');
  await expect(qtyList.locator(`a[href="/vi/posts/${friendsPost.id}"]`)).toHaveCount(0);
  await expect(qtyList.getByRole('link', { name: 'Mở bài để góp ý lại' })).toHaveAttribute(
    'href',
    `/vi/posts/${publicPost.id}`,
  );

  // Keyset pagination dedupe + error retain on Load More
  let failMore = true;
  await page.route('**/api/member/quantity-suggestions?*', async (route) => {
    const u = new URL(route.request().url());
    if (!u.searchParams.has('cursor')) {
      return route.fulfill({
        json: {
          items: [obsSug].map((x) => ({
            id: x.id,
            postId: x.postId,
            recipeTitle: x.recipeTitle,
            ingredient: x.ingredient,
            base: x.base,
            proposed: x.proposed,
            status: 'open',
            decisionNote: null,
            createdAt: x.createdAt,
            resolvedAt: null,
            postAvailable: true,
          })),
          nextCursor: 'qc1',
          hasMore: true,
        },
      });
    }
    if (failMore) {
      failMore = false;
      return route.fulfill({ status: 500, json: { code: 'ERR' } });
    }
    return route.fulfill({
      json: {
        items: [
          {
            id: obsSug.id,
            postId: obsSug.postId,
            recipeTitle: obsSug.recipeTitle,
            ingredient: obsSug.ingredient,
            base: obsSug.base,
            proposed: obsSug.proposed,
            status: 'open',
            decisionNote: null,
            createdAt: obsSug.createdAt,
            resolvedAt: null,
            postAvailable: true,
          },
          {
            id: 909,
            postId: publicPost.id,
            recipeTitle: 'Canh cà chua trứng',
            ingredient: { id: 'trung-ga', nameVi: 'Trứng gà', nameEn: 'Chicken eggs' },
            base: { amountText: '2', unit: null, servings: 2 },
            proposed: { amountText: '3', unit: null },
            status: 'accepted',
            decisionNote: null,
            createdAt: '2026-12-29T07:00:00Z',
            resolvedAt: '2026-12-29T07:30:00Z',
            postAvailable: true,
          },
        ],
        nextCursor: null,
        hasMore: false,
      },
    });
  });
  await page.reload();
  await expect(qtyList.locator('li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Tải thêm', exact: true }).click();
  await expect(page.getByText('Chưa tải được danh sách góp ý định lượng. Thử lại.')).toBeVisible();
  await expect(qtyList.locator('li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Thử lại', exact: true }).click();
  await expect(qtyList.locator('li')).toHaveCount(2);
  await page.unroute('**/api/member/quantity-suggestions?*');

  // QA-02: Slow 600ms GET + tab switch aborts reload/initial/load-more -> returning reloads without flashing empty state
  await page.route('**/api/member/suggestions?*', async (route) => {
    await new Promise((r) => setTimeout(r, 600));
    await route.continue();
  });
  await page.route('**/api/member/quantity-suggestions?*', async (route) => {
    await new Promise((r) => setTimeout(r, 600));
    await route.continue();
  });
  await page.goto('/vi/suggestions');
  await expect(page.getByText('Bạn chưa gửi đề xuất hoặc góp ý nào.')).toBeVisible();
  await page.locator('input[name="nameVi"]').fill('Rau chậm 600ms');
  await page.locator('input[name="nameEn"]').fill('Slow 600ms herb');
  await page.getByTestId('new-ingredient-submit').click();
  await expect(page.getByTestId('suggestion-receipt-status')).toContainText('Đã nhận yêu cầu của bạn.');
  await page.getByTestId('suggestions-list-tab-quantity').click();
  await expect(page.getByText('Bạn chưa gửi góp ý định lượng nào.')).toHaveCount(0);
  await page.getByTestId('suggestions-list-tab-catalog').click();
  await expect(page.getByText('Bạn chưa gửi đề xuất hoặc góp ý nào.')).toHaveCount(0);
  await expect(page.getByTestId('my-suggestions-list')).toContainText('Rau chậm 600ms');
  await page.getByTestId('suggestions-list-tab-quantity').click();
  await expect(page.getByText('Bạn chưa gửi góp ý định lượng nào.')).toHaveCount(0);
  await expect(page.getByTestId('my-quantity-suggestions-list')).toBeVisible();
  await page.unroute('**/api/member/suggestions?*');
  await page.unroute('**/api/member/quantity-suggestions?*');

  // QA-02: Aborted "Tải thêm" (600ms cursor GET) resumes automatically when switching back to the tab
  await page.route('**/api/member/quantity-suggestions?*', async (route) => {
    const u = new URL(route.request().url());
    if (!u.searchParams.has('cursor')) {
      return route.fulfill({
        json: {
          items: [
            {
              id: obsSug.id,
              postId: obsSug.postId,
              recipeTitle: obsSug.recipeTitle,
              ingredient: obsSug.ingredient,
              base: obsSug.base,
              proposed: obsSug.proposed,
              status: 'open',
              decisionNote: null,
              createdAt: obsSug.createdAt,
              resolvedAt: null,
              postAvailable: true,
            },
          ],
          nextCursor: 'qc-slow',
          hasMore: true,
        },
      });
    }
    await new Promise((r) => setTimeout(r, 600));
    return route.fulfill({
      json: {
        items: [
          {
            id: 910,
            postId: publicPost.id,
            recipeTitle: 'Canh cà chua trứng',
            ingredient: { id: 'trung-ga', nameVi: 'Trứng gà trang 2', nameEn: 'Chicken eggs page 2' },
            base: { amountText: '2', unit: null, servings: 2 },
            proposed: { amountText: '3', unit: null },
            status: 'accepted',
            decisionNote: null,
            createdAt: '2026-12-29T07:00:00Z',
            resolvedAt: '2026-12-29T07:30:00Z',
            postAvailable: true,
          },
        ],
        nextCursor: null,
        hasMore: false,
      },
    });
  });
  await page.goto('/vi/suggestions?tab=quantity');
  await expect(qtyList.locator('li')).toHaveCount(1);
  await page.getByRole('button', { name: 'Tải thêm', exact: true }).click();
  await page.getByTestId('suggestions-list-tab-catalog').click();
  await expect(page.getByTestId('my-suggestions-list')).toContainText('Rau chậm 600ms');
  await page.getByTestId('suggestions-list-tab-quantity').click();
  await expect(qtyList).toContainText('Trứng gà trang 2');
  await page.unroute('**/api/member/quantity-suggestions?*');

  // R2-01: refreshCatalogAfterSubmit must check the tab open WHEN POST FINISHES (new A & B, rename A, retry B)
  let catalogGetCount = 0;
  const onCatalogGet = (req: Request) => {
    if (req.method() === 'GET' && new URL(req.url()).pathname === '/api/member/suggestions') {
      catalogGetCount++;
    }
  };
  page.on('request', onCatalogGet);

  // Case A (new ingredient): submit on Quantity tab, switch to Catalog before POST finishes -> reloads immediately with new item
  await page.goto('/vi/suggestions?tab=quantity');
  await expect(qtyList).toBeVisible();
  const baseGetA = catalogGetCount;
  let postAHit = 0;
  let releasePostA!: () => void;
  const postAGate = new Promise<void>((r) => {
    releasePostA = r;
  });
  await page.route('**/api/member/suggestions/ingredients', async (route) => {
    postAHit++;
    await postAGate;
    await route.continue();
  });
  await page.locator('input[name="nameVi"]').fill('Rau R201 A');
  await page.locator('input[name="nameEn"]').fill('R201 Herb A');
  await page.getByTestId('new-ingredient-submit').click();
  await expect.poll(() => postAHit).toBe(1);

  await page.getByTestId('suggestions-list-tab-catalog').click();
  await expect.poll(() => catalogGetCount).toBe(baseGetA + 1);
  await expect(page.getByTestId('my-suggestions-list')).toBeVisible();
  await expect(page.getByTestId('my-suggestions-list')).not.toContainText('Rau R201 A');
  const getsBeforeReleaseA = catalogGetCount;

  releasePostA();
  await expect(page.getByTestId('suggestion-receipt-status')).toContainText('Đã nhận yêu cầu của bạn.');
  await expect.poll(() => catalogGetCount).toBe(getsBeforeReleaseA + 1);
  await expect(page.getByTestId('my-suggestions-list')).toContainText('Rau R201 A');
  await page.unroute('**/api/member/suggestions/ingredients');

  // Case B (new ingredient): submit on Catalog tab, switch to Quantity before POST finishes -> 0 GET until returning, then shows new item
  let postBHit = 0;
  let releasePostB!: () => void;
  const postBGate = new Promise<void>((r) => {
    releasePostB = r;
  });
  await page.route('**/api/member/suggestions/ingredients', async (route) => {
    postBHit++;
    await postBGate;
    await route.continue();
  });
  await page.locator('input[name="nameVi"]').fill('Rau R201 B');
  await page.locator('input[name="nameEn"]').fill('R201 Herb B');
  await page.getByTestId('new-ingredient-submit').click();
  await expect.poll(() => postBHit).toBe(1);

  await page.getByTestId('suggestions-list-tab-quantity').click();
  await expect(qtyList).toBeVisible();
  const getsWhileOnQtyB = catalogGetCount;

  releasePostB();
  await expect(page.getByTestId('suggestion-receipt-status')).toContainText('Đã nhận yêu cầu của bạn.');
  await page.waitForTimeout(200);
  expect(catalogGetCount).toBe(getsWhileOnQtyB);

  await page.getByTestId('suggestions-list-tab-catalog').click();
  await expect.poll(() => catalogGetCount).toBe(getsWhileOnQtyB + 1);
  await expect(page.getByTestId('my-suggestions-list')).toContainText('Rau R201 B');
  await page.unroute('**/api/member/suggestions/ingredients');

  // Rename form Case A: submit rename on Quantity tab, switch to Catalog before POST finishes -> reloads immediately with renamed item
  await page.goto('/vi/suggestions?tab=quantity');
  await expect(qtyList).toBeVisible();
  const renameForm = page.getByTestId('rename-suggestion-form');
  await renameForm.getByRole('combobox').fill('Cà chua');
  await renameForm.getByRole('option').first().click();
  await renameForm.locator('input[name="value"]').fill('Cà chua R201');
  let renameHit = 0;
  let releaseRename!: () => void;
  const renameGate = new Promise<void>((r) => {
    releaseRename = r;
  });
  await page.route('**/api/member/suggestions/ingredients/ca-chua/rename', async (route) => {
    renameHit++;
    await renameGate;
    await route.continue();
  });
  await page.getByTestId('rename-suggestion-submit').click();
  await expect.poll(() => renameHit).toBe(1);

  await page.getByTestId('suggestions-list-tab-catalog').click();
  await expect(page.getByTestId('my-suggestions-list')).toBeVisible();
  await expect(page.getByTestId('my-suggestions-list')).not.toContainText('Cà chua R201');
  const getsBeforeRenameRelease = catalogGetCount;

  releaseRename();
  await expect(page.getByTestId('suggestion-receipt-status')).toContainText('Đã nhận yêu cầu của bạn.');
  await expect.poll(() => catalogGetCount).toBe(getsBeforeRenameRelease + 1);
  await expect(page.getByTestId('my-suggestions-list')).toContainText('Cà chua R201');
  await page.unroute('**/api/member/suggestions/ingredients/ca-chua/rename');

  // Retry button Case B: 500 -> Retry on Catalog tab -> switch to Quantity before POST finishes -> 0 GET until returning
  let retryAttempt = 0;
  let retryHit = false;
  let releaseRetry!: () => void;
  const retryGate = new Promise<void>((r) => {
    releaseRetry = r;
  });
  await page.route('**/api/member/suggestions/ingredients', async (route) => {
    retryAttempt++;
    if (retryAttempt === 1) {
      return route.fulfill({
        status: 500,
        contentType: 'application/problem+json',
        body: JSON.stringify({ code: 'INTERNAL' }),
      });
    }
    retryHit = true;
    await retryGate;
    await route.continue();
  });
  await page.locator('input[name="nameVi"]').fill('Rau R201 Retry');
  await page.locator('input[name="nameEn"]').fill('R201 Herb Retry');
  await page.getByTestId('new-ingredient-submit').click();
  const newForm = page.getByTestId('new-ingredient-suggestion-form');
  await expect(newForm.getByRole('alert')).toBeVisible();
  await newForm.getByRole('button', { name: 'Thử lại' }).click();
  await expect.poll(() => retryHit).toBe(true);

  await page.getByTestId('suggestions-list-tab-quantity').click();
  await expect(qtyList).toBeVisible();
  const getsWhileOnQtyRetry = catalogGetCount;

  releaseRetry();
  await expect(page.getByTestId('suggestion-receipt-status')).toContainText('Đã nhận yêu cầu của bạn.');
  await page.waitForTimeout(200);
  expect(catalogGetCount).toBe(getsWhileOnQtyRetry);

  await page.getByTestId('suggestions-list-tab-catalog').click();
  await expect.poll(() => catalogGetCount).toBe(getsWhileOnQtyRetry + 1);
  await expect(page.getByTestId('my-suggestions-list')).toContainText('Rau R201 Retry');
  await page.unroute('**/api/member/suggestions/ingredients');
  page.off('request', onCatalogGet);

  for (const locale of ['vi', 'en'] as const) {
    for (const width of [375, 768, 1280]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/${locale}/suggestions?tab=quantity`);
      await expect(page.getByTestId('my-quantity-suggestions-list')).toBeVisible();
      await auditLayout(page, 'main button, main a');
      await page.screenshot({
        path: `../../specs/build/screenshots/T40d/member-quantity-${locale}-${width}.png`,
        fullPage: true,
      });
    }
  }
});

test('AC5-AC8: Author incoming queue, race, before/after (open vs resolved), overview fallback, accept/reject/409s/404, 360px XSS, and screenshots', async ({
  page,
  context,
}) => {
  test.setTimeout(120_000);
  const { publicPost } = await setupBase();

  const openSug = await e2ePost('seed-quantity-suggestion', {
    authorEmail: 'minh@example.test',
    postId: publicPost.id,
    linePosition: 0,
    proposedAmountText: '4',
    proposedUnitId: 'qua',
    status: 'open',
  });
  const deletedSubmitterSug = await e2ePost('seed-quantity-suggestion', {
    submitterMemberId: null,
    postId: publicPost.id,
    linePosition: 1,
    proposedAmountText: '2',
    proposedUnitId: 'qua',
    status: 'open',
  });
  const resolvedAcceptedSug = await e2ePost('seed-quantity-suggestion', {
    authorEmail: 'minh@example.test',
    postId: publicPost.id,
    linePosition: 2,
    baseAmountText: '2',
    baseUnitId: 'qua',
    proposedAmountText: '3',
    proposedUnitId: 'qua',
    status: 'accepted',
    resolvedAt: '2026-12-29T09:00:00Z',
  });

  // Guest opening incoming queue/detail -> login prompt, zero API calls
  let incomingGuestCalls = 0;
  page.on('request', (req) => {
    if (new URL(req.url()).pathname.startsWith('/api/member/quantity-suggestions')) {
      incomingGuestCalls++;
    }
  });
  await page.goto('/vi/suggestions/incoming');
  await expect(page.getByTestId('incoming-guest-card')).toBeVisible();
  await expect(page.getByTestId('incoming-guest-login')).toHaveAttribute(
    'href',
    '/vi/login?next=%2Fvi%2Fsuggestions%2Fincoming',
  );
  await page.goto(`/vi/suggestions/incoming/${openSug.id}`);
  await expect(page.getByTestId('incoming-detail-guest-card')).toBeVisible();
  expect(incomingGuestCalls).toBe(0);

  // Sign in as author (Linh) and verify entrypoints in My Posts + Header account menu
  await signInMember(page, 'linh@example.test', '/vi/my-posts');
  await expect(page.getByTestId('my-posts-incoming-suggestions')).toHaveAttribute(
    'href',
    '/vi/suggestions/incoming',
  );
  await page.getByTestId('header-account-menu-toggle').click();
  await expect(page.getByTestId('header-member-incoming-suggestions')).toHaveAttribute(
    'href',
    '/vi/suggestions/incoming',
  );
  await page.getByTestId('header-member-incoming-suggestions').click();
  await page.waitForURL((u) => new URL(u).pathname === '/vi/suggestions/incoming');

  const queueList = page.getByTestId('incoming-suggestions-list');
  await expect(queueList).toContainText('Minh Reader');
  await expect(queueList).toContainText('Tài khoản đã xóa');

  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await auditLayout(page, 'main button, main a');
    await page.screenshot({
      path: `../../specs/build/screenshots/T40d/incoming-list-${width}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // Tab race protection: slow 'accepted' response must NOT overwrite 'rejected'
  let releaseAcc!: () => void;
  const accGate = new Promise<void>((r) => {
    releaseAcc = r;
  });
  let accStarted = false;
  await page.route('**/api/member/quantity-suggestions/incoming?*', async (route) => {
    const st = new URL(route.request().url()).searchParams.get('status');
    if (st === 'accepted') {
      accStarted = true;
      await accGate;
      return route.fulfill({
        json: {
          items: [{ ...openSug, id: 8888, recipeTitle: 'STALE_INCOMING_RACE' }],
          nextCursor: null,
          hasMore: false,
        },
      });
    }
    return route.fulfill({ json: { items: [], nextCursor: null, hasMore: false } });
  });
  const tabs = page.getByRole('tab');
  await tabs.nth(0).press('ArrowRight');
  await expect.poll(() => accStarted).toBe(true);
  await tabs.nth(1).press('ArrowRight');
  await expect(page.getByText('Chưa có góp ý định lượng nào trong mục này.')).toBeVisible();
  releaseAcc();
  await page.waitForTimeout(200);
  await expect(page.getByText('STALE_INCOMING_RACE')).toHaveCount(0);
  await page.unroute('**/api/member/quantity-suggestions/incoming?*');

  // Resolved suggestion detail: "Trước" uses base ('2 quả'), NOT current ('3 quả')
  await e2ePost('mutate-post-recipe', {
    id: publicPost.id,
    ingredients: [
      { ingredientId: 'ca-chua', amountText: '2  ', unitId: 'qua', role: 'main', optional: false },
      { ingredientId: 'ca-chua', amountText: '1', unitId: null, role: 'secondary', optional: true },
      { ingredientId: 'trung-ga', amountText: '3', unitId: 'qua', role: 'main', optional: false },
    ],
  });
  await page.goto(`/vi/suggestions/incoming/${resolvedAcceptedSug.id}`);
  await expect(page.getByTestId('quantity-compare-before')).toContainText('Trước (lúc gửi)');
  await expect(page.getByTestId('quantity-compare-before')).toContainText('2 quả');
  await expect(page.getByTestId('quantity-accept-btn')).toHaveCount(0);

  // Open suggestion detail: "Trước" uses current, overview highlights affected line, screenshots 375/768/1280
  await page.goto(`/vi/suggestions/incoming/${openSug.id}`);
  await expect(page.getByTestId('quantity-compare-before')).toContainText('Trước (hiện tại)');
  await expect(page.getByTestId('quantity-compare-before')).toContainText('2');
  await expect(page.getByTestId('quantity-recipe-overview').locator('[data-affected-line="true"]')).toContainText(
    'Dòng được góp ý',
  );
  for (const width of [375, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await auditLayout(page, 'main button, main a');
    await page.screenshot({
      path: `../../specs/build/screenshots/T40d/incoming-detail-${width}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 1280, height: 900 });

  // Secondary overview failure hides overview silently without blocking decision
  await page.route(`**/api/member/posts/${publicPost.id}`, (route) =>
    route.fulfill({ status: 500, json: { code: 'ERR' } }),
  );
  await page.reload();
  await expect(page.getByTestId('quantity-recipe-overview')).toHaveCount(0);
  await expect(page.getByTestId('quantity-accept-btn')).toBeVisible();
  await page.unroute(`**/api/member/posts/${publicPost.id}`);

  // Accept modal states "đổi X thành Y", sends { decision: 'accept' } without note, reloads on 200
  let acceptPayload: Record<string, unknown> | null = null;
  await page.route(`**/api/member/quantity-suggestions/incoming/${openSug.id}/decision`, async (route) => {
    acceptPayload = route.request().postDataJSON() as Record<string, unknown>;
    await route.continue();
  });
  await page.getByTestId('quantity-accept-btn').click();
  await expect(page.getByRole('dialog')).toContainText('đổi Cà chua từ "2  quả" thành "4 quả"');
  await page.getByTestId('confirm-accept-quantity-btn').click();
  await expect(page.getByTestId('incoming-decision-status')).toContainText('Đã chấp nhận — công thức đã cập nhật.');
  expect(acceptPayload).toEqual({ decision: 'accept' });
  expect('note' in acceptPayload!).toBe(false);
  await expect(page.getByTestId('quantity-accept-btn')).toHaveCount(0);
  await page.unroute(`**/api/member/quantity-suggestions/incoming/${openSug.id}/decision`);

  // 409 STALE on accept -> "Dữ liệu đã đổi, chưa áp dụng góp ý" + reloads to obsolete, never shows accepted
  await e2ePost('mutate-post-recipe', { id: publicPost.id, servings: 5 });
  await page.goto(`/vi/suggestions/incoming/${deletedSubmitterSug.id}`);
  await expect(page.getByTestId('quantity-accept-btn')).toHaveCount(0);
  await expect(page.getByTestId('quantity-cannot-accept-reason')).toBeVisible();

  // PM-01: decision 200 + GET detail 500 -> buttons removed, accepted status shown, loadError + Retry shown
  await e2ePost('mutate-post-recipe', { id: publicPost.id, servings: 2 });
  const pm01AcceptSug = await e2ePost('seed-quantity-suggestion', {
    authorEmail: 'minh@example.test',
    postId: publicPost.id,
    linePosition: 1,
    proposedAmountText: '7',
    proposedUnitId: 'qua',
    status: 'open',
  });
  await page.goto(`/vi/suggestions/incoming/${pm01AcceptSug.id}`);
  await expect(page.getByTestId('quantity-accept-btn')).toBeVisible();
  await page.route(`**/api/member/quantity-suggestions/incoming/${pm01AcceptSug.id}`, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 500, json: { code: 'ERR' } })
      : route.continue(),
  );
  await page.getByTestId('quantity-accept-btn').click();
  await page.getByTestId('confirm-accept-quantity-btn').click();
  await expect(page.getByTestId('incoming-decision-status')).toContainText('Đã chấp nhận — công thức đã cập nhật.');
  await expect(page.getByTestId('quantity-accept-btn')).toHaveCount(0);
  await expect(page.getByTestId('quantity-reject-btn')).toHaveCount(0);
  await expect(page.locator('main')).toContainText('Đã chấp nhận');
  await expect(page.getByTestId('incoming-detail-load-error')).toContainText('Không tải được chi tiết góp ý.');
  await page.unroute(`**/api/member/quantity-suggestions/incoming/${pm01AcceptSug.id}`);
  await page.getByTestId('incoming-detail-load-error').getByRole('button', { name: 'Thử lại' }).click();
  await expect(page.getByTestId('incoming-detail-load-error')).toHaveCount(0);
  await expect(page.getByTestId('quantity-accept-btn')).toHaveCount(0);

  // PM-01 & PM-02: 409 STALE + GET detail 500 -> blocks all decisions until reload succeeds, focuses alert
  const pm01StaleSug = await e2ePost('seed-quantity-suggestion', {
    authorEmail: 'minh@example.test',
    postId: publicPost.id,
    linePosition: 1,
    proposedAmountText: '9',
    proposedUnitId: 'qua',
    status: 'open',
  });
  await page.goto(`/vi/suggestions/incoming/${pm01StaleSug.id}`);
  await expect(page.getByTestId('quantity-accept-btn')).toBeVisible();
  await e2ePost('mutate-post-recipe', { id: publicPost.id, servings: 7 });
  await page.route(`**/api/member/quantity-suggestions/incoming/${pm01StaleSug.id}`, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 500, json: { code: 'ERR' } })
      : route.continue(),
  );
  await page.getByTestId('quantity-accept-btn').click();
  await page.getByTestId('confirm-accept-quantity-btn').click();
  await expect(page.getByTestId('incoming-decision-alert')).toContainText('Dữ liệu đã đổi, chưa áp dụng góp ý');
  await expect(page.getByTestId('incoming-decision-status')).toBeEmpty();
  await expect(page.locator('main')).not.toContainText(/đã áp dụng|đã cập nhật/i);
  await expect(page.getByTestId('incoming-detail-load-error')).toContainText('Không tải được chi tiết góp ý.');
  await expect(page.getByTestId('quantity-accept-btn')).toHaveCount(0);
  await expect(page.getByTestId('quantity-reject-btn')).toHaveCount(0);
  await expect(page.getByTestId('quantity-cannot-accept-reason')).toHaveCount(0);
  expect(
    await page.evaluate(() => document.activeElement?.getAttribute('data-testid')),
  ).toBe('incoming-decision-alert');
  await page.unroute(`**/api/member/quantity-suggestions/incoming/${pm01StaleSug.id}`);
  await page.getByTestId('incoming-detail-load-error').getByRole('button', { name: 'Thử lại' }).click();
  await expect(page.getByTestId('incoming-detail-load-error')).toHaveCount(0);
  await expect(page.locator('main')).toContainText('Không còn áp dụng');

  // Seed fresh open suggestion for 409 STALE, 409 ALREADY_DECIDED, 409 POST_HIDDEN, 401, 500, 404 focus, and empty Reject
  await e2ePost('mutate-post-recipe', { id: publicPost.id, servings: 2 });
  const staleTarget = await e2ePost('seed-quantity-suggestion', {
    authorEmail: 'minh@example.test',
    postId: publicPost.id,
    linePosition: 1,
    proposedAmountText: '8',
    proposedUnitId: 'qua',
    status: 'open',
  });
  await page.goto(`/vi/suggestions/incoming/${staleTarget.id}`);
  await expect(page.getByTestId('quantity-accept-btn')).toBeVisible();
  await e2ePost('mutate-post-recipe', { id: publicPost.id, servings: 6 });
  await page.getByTestId('quantity-accept-btn').click();
  await page.getByTestId('confirm-accept-quantity-btn').click();
  await expect(page.getByTestId('incoming-decision-alert')).toContainText('Dữ liệu đã đổi, chưa áp dụng góp ý');
  await expect(page.getByTestId('incoming-decision-status')).toBeEmpty();
  await expect(page.locator('main')).not.toContainText(/đã áp dụng|đã cập nhật/i);
  await expect(page.getByTestId('quantity-accept-btn')).toHaveCount(0);
  expect(
    await page.evaluate(() => document.activeElement?.getAttribute('data-testid')),
  ).toBe('incoming-decision-alert');

  // Hidden post: list shows "Bài đang bị ẩn" without title, detail hides Accept and allows Reject with empty note (no note key sent)
  await e2ePost('mutate-post-recipe', { id: publicPost.id, servings: 2, status: 'hidden' });
  const hiddenSug = await e2ePost('seed-quantity-suggestion', {
    authorEmail: 'minh@example.test',
    postId: publicPost.id,
    linePosition: 1,
    proposedAmountText: '6',
    proposedUnitId: 'qua',
    status: 'open',
  });
  await page.goto('/vi/suggestions/incoming');
  await expect(page.getByTestId('incoming-suggestions-list')).toContainText('Bài đang bị ẩn');
  await expect(page.getByTestId('incoming-suggestions-list')).not.toContainText('Canh cà chua trứng');

  await page.goto(`/vi/suggestions/incoming/${hiddenSug.id}`);
  await expect(page.getByTestId('incoming-detail-post-hidden')).toBeVisible();
  await expect(page.getByTestId('quantity-accept-btn')).toHaveCount(0);
  // QA-06: hidden post uses submission label (never "không còn") and never advises author to unhide
  await expect(page.getByTestId('quantity-compare-before')).toContainText('Trước (lúc gửi)');
  await expect(page.getByTestId('quantity-compare-before')).not.toContainText('không còn');
  await expect(page.getByTestId('quantity-cannot-accept-reason')).toContainText('chờ bài hiển thị lại');
  await expect(page.getByTestId('quantity-cannot-accept-reason')).not.toContainText('bỏ ẩn');

  // PM-02 & QA-05: 409 POST_HIDDEN twice consecutively focuses alert both times and keeps success notice empty
  await page.route(`**/api/member/quantity-suggestions/incoming/${hiddenSug.id}/decision`, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/problem+json',
      body: JSON.stringify({ code: 'POST_HIDDEN' }),
    }),
  );
  await page.getByTestId('quantity-reject-btn').click();
  await page.getByTestId('confirm-reject-quantity-btn').click();
  await expect(page.getByTestId('incoming-decision-alert')).toContainText(
    'Bài đang bị ẩn, chưa thể áp dụng. Góp ý vẫn đang chờ.',
  );
  await expect(page.getByTestId('incoming-decision-status')).toBeEmpty();
  await expect(page.locator('main')).not.toContainText(/đã áp dụng|đã cập nhật/i);
  expect(
    await page.evaluate(() => document.activeElement?.getAttribute('data-testid')),
  ).toBe('incoming-decision-alert');

  await page.getByTestId('quantity-reject-btn').click();
  await page.getByTestId('confirm-reject-quantity-btn').click();
  await expect(page.getByTestId('incoming-decision-alert')).toContainText(
    'Bài đang bị ẩn, chưa thể áp dụng. Góp ý vẫn đang chờ.',
  );
  await expect(page.getByTestId('incoming-decision-status')).toBeEmpty();
  await expect(page.locator('main')).not.toContainText(/đã áp dụng|đã cập nhật/i);
  expect(
    await page.evaluate(() => document.activeElement?.getAttribute('data-testid')),
  ).toBe('incoming-decision-alert');
  await page.unroute(`**/api/member/quantity-suggestions/incoming/${hiddenSug.id}/decision`);

  // PM-02: general 500 error focuses alert
  await page.route(`**/api/member/quantity-suggestions/incoming/${hiddenSug.id}/decision`, (route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/problem+json',
      body: JSON.stringify({ code: 'INTERNAL' }),
    }),
  );
  await page.getByTestId('quantity-reject-btn').click();
  await page.getByTestId('confirm-reject-quantity-btn').click();
  await expect(page.getByTestId('incoming-decision-alert')).toContainText(
    'Không thể lưu quyết định. Vui lòng thử lại.',
  );
  expect(
    await page.evaluate(() => document.activeElement?.getAttribute('data-testid')),
  ).toBe('incoming-decision-alert');
  await page.unroute(`**/api/member/quantity-suggestions/incoming/${hiddenSug.id}/decision`);

  // PM-02: 401 focuses alert
  await page.route(`**/api/member/quantity-suggestions/incoming/${hiddenSug.id}/decision`, (route) =>
    route.fulfill({
      status: 401,
      contentType: 'application/problem+json',
      body: JSON.stringify({ code: 'UNAUTHORIZED' }),
    }),
  );
  await page.getByTestId('quantity-reject-btn').click();
  await page.getByTestId('confirm-reject-quantity-btn').click();
  await expect(page.getByTestId('incoming-decision-alert')).toContainText('Phiên đăng nhập đã hết hạn.');
  await expect(page.getByTestId('incoming-decision-alert').getByRole('link')).toHaveAttribute(
    'href',
    `/vi/login?next=${encodeURIComponent(`/vi/suggestions/incoming/${hiddenSug.id}`)}`,
  );
  expect(
    await page.evaluate(() => document.activeElement?.getAttribute('data-testid')),
  ).toBe('incoming-decision-alert');
  await page.unroute(`**/api/member/quantity-suggestions/incoming/${hiddenSug.id}/decision`);

  // PM-02 & QA-05: 409 ALREADY_DECIDED focuses alert and keeps success notice empty
  await page.route(`**/api/member/quantity-suggestions/incoming/${hiddenSug.id}/decision`, (route) =>
    route.fulfill({
      status: 409,
      contentType: 'application/problem+json',
      body: JSON.stringify({ code: 'ALREADY_DECIDED', currentDecision: { status: 'accepted' } }),
    }),
  );
  await page.getByTestId('quantity-reject-btn').click();
  await page.getByTestId('confirm-reject-quantity-btn').click();
  await expect(page.getByTestId('incoming-decision-alert')).toContainText('Đã chấp nhận');
  await expect(page.getByTestId('incoming-decision-status')).toBeEmpty();
  await expect(page.locator('main')).not.toContainText(/đã áp dụng|đã cập nhật/i);
  expect(
    await page.evaluate(() => document.activeElement?.getAttribute('data-testid')),
  ).toBe('incoming-decision-alert');
  await page.unroute(`**/api/member/quantity-suggestions/incoming/${hiddenSug.id}/decision`);

  // QA-06 & QA-03 on EN detail page: hidden copy & 400 reject note translated in EN
  await page.goto(`/en/suggestions/incoming/${hiddenSug.id}`);
  await expect(page.getByTestId('quantity-compare-before')).toContainText('Before (at submission)');
  await expect(page.getByTestId('quantity-compare-before')).not.toContainText('unavailable');
  await expect(page.getByTestId('quantity-cannot-accept-reason')).toContainText('visible again');
  await expect(page.getByTestId('quantity-cannot-accept-reason')).not.toContainText('unhide');
  await page.route(`**/api/member/quantity-suggestions/incoming/${hiddenSug.id}/decision`, (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/problem+json',
      body: JSON.stringify({
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'note', code: 'TOO_LONG', message: 'Ghi chú quá dài từ server' }],
      }),
    }),
  );
  await page.getByTestId('quantity-reject-btn').click();
  await page.getByTestId('confirm-reject-quantity-btn').click();
  await expect(page.getByRole('dialog')).toContainText('Reason must not exceed 500 characters.');
  await expect(page.getByRole('dialog')).not.toContainText('Ghi chú quá dài từ server');
  await page.unroute(`**/api/member/quantity-suggestions/incoming/${hiddenSug.id}/decision`);

  // PM-02: 404 on decision closes modal and focuses "Góp ý không còn" card
  const goneSug = await e2ePost('seed-quantity-suggestion', {
    authorEmail: 'minh@example.test',
    postId: publicPost.id,
    linePosition: 1,
    proposedAmountText: '5',
    proposedUnitId: 'qua',
    status: 'open',
  });
  await page.goto(`/vi/suggestions/incoming/${goneSug.id}`);
  await page.route(`**/api/member/quantity-suggestions/incoming/${goneSug.id}/decision`, (route) =>
    route.fulfill({
      status: 404,
      contentType: 'application/problem+json',
      body: JSON.stringify({ code: 'NOT_FOUND' }),
    }),
  );
  await page.getByTestId('quantity-reject-btn').click();
  await page.getByTestId('confirm-reject-quantity-btn').click();
  await expect(page.getByTestId('incoming-detail-not-found')).toContainText('Góp ý không còn');
  expect(
    await page.evaluate(() => document.activeElement?.getAttribute('data-testid')),
  ).toBe('incoming-detail-not-found');
  await page.unroute(`**/api/member/quantity-suggestions/incoming/${goneSug.id}/decision`);

  await page.goto(`/vi/suggestions/incoming/${hiddenSug.id}`);

  let rejectPayload: Record<string, unknown> | null = null;
  await page.route(`**/api/member/quantity-suggestions/incoming/${hiddenSug.id}/decision`, async (route) => {
    rejectPayload = route.request().postDataJSON() as Record<string, unknown>;
    await route.continue();
  });
  await page.getByTestId('quantity-reject-btn').click();
  await page.getByTestId('confirm-reject-quantity-btn').click();
  await expect(page.getByTestId('incoming-decision-status')).toContainText('Đã từ chối góp ý.');
  expect(rejectPayload).toEqual({ decision: 'reject' });
  expect('note' in rejectPayload!).toBe(false);
  await page.unroute(`**/api/member/quantity-suggestions/incoming/${hiddenSug.id}/decision`);

  // R2-02: EN detail maps 400 error when accepting instead of showing raw server message
  await e2ePost('mutate-post-recipe', { id: publicPost.id, status: 'published', servings: 2 });
  const accept400Sug = await e2ePost('seed-quantity-suggestion', {
    authorEmail: 'minh@example.test',
    postId: publicPost.id,
    linePosition: 1,
    proposedAmountText: '8',
    proposedUnitId: 'qua',
    status: 'open',
  });
  await page.goto(`/en/suggestions/incoming/${accept400Sug.id}`);
  await page.route(`**/api/member/quantity-suggestions/incoming/${accept400Sug.id}/decision`, (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/problem+json',
      body: JSON.stringify({
        code: 'VALIDATION_FAILED',
        errors: [{ field: 'decision', code: 'INVALID_PARAMETER', message: 'Lỗi chấp nhận thô từ server' }],
      }),
    }),
  );
  await page.getByTestId('quantity-accept-btn').click();
  await page.getByTestId('confirm-accept-quantity-btn').click();
  await expect(page.getByTestId('incoming-decision-alert')).toContainText(
    'Invalid request data. Please check and try again.',
  );
  await expect(page.getByTestId('incoming-decision-alert')).not.toContainText('Lỗi chấp nhận thô từ server');
  await page.unroute(`**/api/member/quantity-suggestions/incoming/${accept400Sug.id}/decision`);

  // 404 detail -> "Góp ý không còn" + back link
  await page.goto('/vi/suggestions/incoming/999999');
  await expect(page.getByTestId('incoming-detail-not-found')).toContainText('Góp ý không còn');

  // XSS + 100k non-breaking payload at 360px
  await page.route(`**/api/member/quantity-suggestions/incoming/${hiddenSug.id}`, async (route) => {
    const res = await route.fetch();
    const detail = await res.json();
    return route.fulfill({
      json: {
        ...detail,
        postHidden: false,
        recipeTitle: `<script>alert(1)</script> https://example.test ${'z'.repeat(10_000)}`,
        submitter: { id: 2, displayName: `<script>alert(2)</script> ${'n'.repeat(10_000)}` },
        proposed: { amountText: `100 ${'x'.repeat(100_000)}`, unit: null },
      },
    });
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto(`/vi/suggestions/incoming/${hiddenSug.id}`);
  await expect(page.locator('main').getByText('x'.repeat(500), { exact: false }).first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.locator('main').locator('script, p a')).toHaveCount(0);
  await context.clearCookies();
});
