import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '@playwright/test';
const api = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}`;
async function seed(path: string, data: object) { const r = await fetch(`${api}/__e2e/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }); expect(r.ok).toBeTruthy(); return r.json(); }
const password = 'report-test-passphrase-123';
async function setup() {
  await seed('reset-members', {});
  for (const name of ['author','reader']) await seed('seed-member', { email: `${name}@example.test`, displayName: name, password, verified: true });
  const post = await seed('seed-post', { authorEmail: 'author@example.test', body: 'Report UI meal <script>alert(1)</script> javascript:alert(1) https://example.test', visibility: 'public', status: 'published' });
  await seed('comment-event', { postId: post.id, body: 'Another chef comment' });
  return post;
}
async function member(page: Page, id: number, email = 'reader@example.test') {
  await page.goto(`/vi/login?next=${encodeURIComponent(`/vi/posts/${id}`)}`);
  await page.locator('#member-login-email').fill(email); await page.locator('#member-login-password').fill(password); await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click(); await page.waitForURL(`**/vi/posts/${id}`);
}
async function audit(page: Page) {
  expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const targets = await page.getByRole('dialog').locator('button,input,a').evaluateAll(els => els.map(el => ({ w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height })));
  for (const t of targets) { expect(t.w).toBeGreaterThanOrEqual(44); expect(t.h).toBeGreaterThanOrEqual(44); }
}
test('member reports: guest, draft, errors, receipt, duplicate, comments and accessible VI EN', async ({ page }) => {
  test.setTimeout(120000); const post = await setup();
  await page.goto(`/vi/posts/${post.id}`); const trigger = page.getByTestId(`report-post-${post.id}`);
  await trigger.click(); await expect(page.getByRole('dialog').getByRole('link')).toHaveAttribute('href', `/vi/login?next=${encodeURIComponent(`/vi/posts/${post.id}`)}`); await page.getByRole('dialog').press('Escape'); await expect(trigger).toBeFocused();
  await member(page, post.id);
  await trigger.click(); const dialog = page.getByRole('dialog'); const note = dialog.getByRole('textbox'); await note.fill('Draft 😀'); await dialog.press('Escape'); await expect(trigger).toBeFocused(); await trigger.click(); await expect(note).toHaveValue('Draft 😀');
  for (const status of [400,429,500,0]) {
    await page.route(`**/api/member/posts/${post.id}/report`, route => status ? route.fulfill({ status, headers: { 'Retry-After': '60' }, contentType: 'application/json', body: '{"code":"INVALID_PARAMETER"}' }) : route.abort());
    const send = dialog.getByRole('button', { name: /Gửi báo cáo|Thử lại/ }); await send.click(); await expect(dialog.getByRole('alert')).toBeVisible(); await expect(send).toBeFocused(); await expect(note).toHaveValue('Draft 😀'); await page.unroute(`**/api/member/posts/${post.id}/report`);
  }
  await page.route(`**/api/member/posts/${post.id}/report`, route => route.fulfill({ status: 401, contentType: 'application/json', body: '{"code":"UNAUTHORIZED"}' }));
  await dialog.getByRole('button', { name: 'Thử lại' }).click(); await expect(dialog.getByRole('link')).toBeVisible(); await expect(dialog.getByRole('button', { name: 'Thử lại' })).toBeFocused(); expect(new URL(page.url()).pathname).toBe(`/vi/posts/${post.id}`);
  await dialog.press('Escape'); await page.unroute(`**/api/member/posts/${post.id}/report`); await page.reload(); await trigger.click();
  for (const locale of ['vi','en']) for (const width of [375,768,1280]) {
    await dialog.press('Escape'); await page.setViewportSize({ width, height: 900 }); await page.goto(`/${locale}/posts/${post.id}`); await page.getByTestId(`report-post-${post.id}`).click(); await audit(page); await page.screenshot({ path: `../../specs/build/screenshots/T39b/report-${locale}-${width}.png`, fullPage: true });
  }
  await dialog.press('Escape'); await page.goto(`/vi/posts/${post.id}`); await trigger.click(); await dialog.getByRole('button', { name: 'Gửi báo cáo' }).click(); await expect(trigger).toHaveText('Đã báo cáo'); await expect(trigger).toBeFocused(); await expect(page.getByText('Đã tiếp nhận báo cáo', { exact: true })).toBeVisible();
  await page.reload(); await trigger.click(); await dialog.getByRole('button', { name: 'Gửi báo cáo' }).click(); await expect(page.getByText('Bạn đã báo cáo nội dung này; chúng tôi đã tiếp nhận', { exact: true })).toBeVisible();
  await page.getByTestId('comments').getByRole('button', { name: 'Báo cáo', exact: true }).first().click(); await dialog.getByRole('button', { name: 'Gửi báo cáo' }).click(); await expect(page.getByTestId('comments').getByRole('button', { name: 'Đã báo cáo' })).toBeVisible();
  await page.getByTestId('comments').getByRole('textbox').fill('My own report test comment'); await page.getByTestId('comments').getByRole('button', { name: 'Gửi', exact: true }).click(); const ownComment = page.getByTestId('comments').locator('li').filter({ hasText: 'My own report test comment' }); await expect(ownComment).toBeVisible(); await expect(ownComment.getByRole('button', { name: 'Báo cáo', exact: true })).toHaveCount(0);
  await page.reload(); await trigger.click(); await page.route(`**/api/member/posts/${post.id}/report`, route => route.fulfill({ status: 404, contentType: 'application/json', body: '{"code":"NOT_FOUND"}' })); await dialog.getByRole('button', { name: 'Gửi báo cáo' }).click(); await expect(dialog.getByRole('alert')).toContainText('Nội dung không còn'); await dialog.press('Escape'); await expect(trigger).toHaveCount(0);
});
test('admin report queue detail hide conflict unhide and literal content', async ({ page }) => {
  test.setTimeout(120000); const post = await setup(); await member(page, post.id);
  await page.getByTestId(`report-post-${post.id}`).click(); await page.getByRole('dialog').getByRole('button', { name: 'Gửi báo cáo' }).click(); await expect(page.getByRole('button', { name: 'Đã báo cáo' })).toBeVisible();
  const csrf = await (await page.request.get('/api/auth/csrf')).json();
  expect((await page.request.post('/api/auth/login', { headers: { 'X-XSRF-TOKEN': csrf.token }, data: { username: 'e2e-admin', password: 'e2e-test-pass-15ch' } })).status()).toBe(200);
  await page.goto('/admin/reports'); await page.getByRole('link', { name: /Xem chi tiết/ }).first().click(); await expect(page.getByText('reader', { exact: true })).toBeVisible();
  await expect(page.locator('main').locator('script, p a')).toHaveCount(0);
  for (const width of [375,768,1280]) { await page.setViewportSize({ width, height: 900 }); await expect(page.getByRole('heading', { name: 'Nội dung', exact: true })).toBeVisible(); expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => v.impact === 'serious' || v.impact === 'critical')).toEqual([]); await page.screenshot({ path: `../../specs/build/screenshots/T39b/admin-detail-${width}.png`, fullPage: true }); }
  await page.getByRole('button', { name: 'Lưu quyết định' }).click(); await expect(page.locator('main').getByRole('alert')).toContainText('Lý do bắt buộc');
  await page.getByRole('textbox').fill('Spam review');
  const decisionPath = '**/api/admin/reports/*/decision';
  await page.route(decisionPath, route => route.fulfill({ status: 400, contentType: 'application/json', body: '{"code":"INVALID_PARAMETER"}' }));
  await page.getByRole('button', { name: 'Lưu quyết định' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click(); await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible(); await expect(page.getByRole('dialog').getByRole('button', { name: 'Xác nhận' })).toBeFocused(); await page.getByRole('dialog').press('Escape'); await expect(page.getByRole('textbox')).toHaveValue('Spam review'); await page.unroute(decisionPath);
  await page.route(decisionPath, route => route.fulfill({ status: 409, contentType: 'application/json', body: '{"code":"ALREADY_DECIDED"}' }));
  await page.getByRole('button', { name: 'Lưu quyết định' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click(); await expect(page.locator('main').getByRole('alert')).toContainText('Báo cáo đã được xử lý bởi người khác'); await page.unroute(decisionPath);
  await page.getByRole('textbox').fill('Spam review'); await page.getByRole('button', { name: 'Lưu quyết định' }).click(); await audit(page); await page.getByRole('dialog').press('Escape'); await expect(page.getByRole('button', { name: 'Lưu quyết định' })).toBeFocused(); await page.getByRole('button', { name: 'Lưu quyết định' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click(); await expect(page.getByText('Đã lưu quyết định', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Bỏ ẩn', exact: true }).click(); await page.getByRole('dialog').getByRole('textbox').fill('Restored after review'); await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click(); await expect(page.getByText('Đã bỏ ẩn nội dung', { exact: true })).toBeVisible();
  await page.goto('/admin/reports'); await page.getByRole('tab', { name: 'Đã ẩn', exact: true }).click(); await expect(page.getByRole('link', { name: /Xem chi tiết/ })).toBeVisible();
  for (const width of [375,768,1280]) { await page.setViewportSize({ width, height: 900 }); expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => v.impact === 'serious' || v.impact === 'critical')).toEqual([]); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await page.screenshot({ path: `../../specs/build/screenshots/T39b/admin-list-${width}.png`, fullPage: true }); }
  await page.getByRole('link', { name: /Xem chi tiết/ }).click(); await expect(page.getByRole('heading', { name: 'Chi tiết báo cáo', exact: true })).toBeVisible();
  await page.route('**/api/admin/reports/*', async route => { const res = await route.fetch(); const detail = await res.json(); return route.fulfill({ json: { ...detail, body: '<script>alert(1)</script> javascript:alert(1) https://example.test ' + 'x'.repeat(100000) } }); });
  await page.setViewportSize({ width: 360, height: 800 }); await page.reload(); await expect(page.locator('main').getByText('x'.repeat(1000), { exact: false })).toBeVisible(); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await expect(page.locator('main').locator('script, p a')).toHaveCount(0);
});

test('admin keyset dedupe, retry retains rows, stale filters and keyboard tabs', async ({ page }) => {
  const post = await setup(); await member(page, post.id);
  await page.getByTestId(`report-post-${post.id}`).click(); await page.getByRole('dialog').getByRole('button', { name: 'Gửi báo cáo' }).click(); await expect(page.getByTestId(`report-post-${post.id}`)).toHaveText('Đã báo cáo');
  const csrf = await (await page.request.get('/api/auth/csrf')).json(); await page.request.post('/api/auth/login', { headers: { 'X-XSRF-TOKEN': csrf.token }, data: { username: 'e2e-admin', password: 'e2e-test-pass-15ch' } });
  const item = (await (await page.request.get('/api/admin/reports')).json()).items[0]; let fail = true;
  await page.route('**/api/admin/reports?*', async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('type') === 'post') { await new Promise(resolve => setTimeout(resolve, 150)); return route.fulfill({ json: { items: [{ ...item, id: item.id + 10 }], nextCursor: null, hasMore: false } }); }
    if (url.searchParams.get('type') === 'comment' || url.searchParams.get('status') !== 'open') return route.fulfill({ json: { items: [], nextCursor: null, hasMore: false } });
    if (url.searchParams.has('cursor') && fail) { fail = false; return route.fulfill({ status: 500, json: { code: 'FAILED' } }); }
    return route.fulfill({ json: { items: url.searchParams.has('cursor') ? [item, { ...item, id: item.id + 1 }] : [item], nextCursor: url.searchParams.has('cursor') ? null : 'next', hasMore: !url.searchParams.has('cursor') } });
  });
  await page.goto('/admin/reports'); await expect(page.getByRole('link', { name: /Xem chi tiết/ })).toHaveCount(1);
  await page.getByRole('button', { name: 'Tải thêm' }).click(); await expect(page.locator('main').getByRole('alert')).toBeVisible(); await expect(page.getByRole('link', { name: /Xem chi tiết/ })).toHaveCount(1); await page.getByRole('button', { name: 'Thử lại', exact: true }).click(); await expect(page.getByRole('link', { name: /Xem chi tiết/ })).toHaveCount(2);
  await page.getByRole('combobox').selectOption('post'); await page.getByRole('combobox').selectOption('comment'); await expect(page.getByText('Chưa có báo cáo', { exact: true })).toBeVisible(); await page.waitForTimeout(200); await expect(page.getByRole('link', { name: /Xem chi tiết/ })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Chờ xử lý' }).press('ArrowRight'); await expect(page.getByRole('tab', { name: 'Đã ẩn', exact: true })).toBeFocused(); await expect(page.getByRole('tab', { name: 'Đã ẩn', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.unroute('**/api/admin/reports?*'); await page.route('**/api/admin/reports?*', route => route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED' } })); await page.reload(); await expect(page.getByRole('dialog')).toBeVisible(); expect(new URL(page.url()).pathname).toBe('/admin/reports');
});

// Hold the response until assertions and repeated input have completed.
for (const type of ['post', 'comment'] as const) for (const status of [201, 200, 400, 401, 404, 429, 500, 0]) {
  test(`pending receipt and request guard ${type} ${status}`, async ({ page }) => {
    const post = await setup(); await member(page, post.id);
    const trigger = type === 'post' ? page.getByTestId(`report-post-${post.id}`) : page.getByTestId('comments').locator('[data-testid^="report-comment-"]').first();
    await trigger.click();
    await page.evaluate(() => {
      const seen: string[] = [];
      Object.assign(window, { reportReceipts: seen });
      const record = () => { for (const el of document.querySelectorAll('[role="status"], [aria-live], [role="dialog"]')) if (/Đã tiếp nhận|chúng tôi đã tiếp nhận/.test(el.textContent ?? '')) seen.push(el.textContent ?? ''); };
      new MutationObserver(record).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    let release!: () => void; const pending = new Promise<void>(resolve => { release = resolve; }); let posts = 0;
    await page.route(`**/api/member/${type === 'post' ? 'posts' : 'comments'}/*/report`, async route => {
      posts++; await pending;
      if (!status) return route.abort();
      return route.fulfill({ status, headers: { 'Retry-After': '73' }, json: status < 300 ? { id: 1, status: 'received' } : { code: 'INVALID_PARAMETER' } });
    });
    const send = page.getByRole('dialog').getByRole('button', { name: 'Gửi báo cáo' });
    await send.dblclick(); await expect.poll(() => posts).toBe(1);
    for (const key of ['Enter', 'Enter', 'Space', 'Space', 'Control+Enter']) await send.press(key);
    await page.waitForTimeout(250); expect(posts).toBe(1);
    await expect(trigger).not.toHaveText('Đã báo cáo');
    expect(await page.evaluate(() => (window as unknown as { reportReceipts: string[] }).reportReceipts)).toEqual([]);
    release();
    const expectedError: Record<number, string> = {
      400: 'Ghi chú không hợp lệ hoặc vượt quá 500 ký tự',
      401: 'Đăng nhập để báo cáo',
      404: 'Nội dung không còn hoặc bạn không thể báo cáo',
      429: 'Vui lòng thử lại sau (73 giây)',
      500: 'Không thể gửi báo cáo. Vui lòng thử lại.',
      0: 'Không thể gửi báo cáo. Vui lòng thử lại.',
    };
    if (status < 300 && status) {
      await expect(trigger).toHaveText('Đã báo cáo');
      await expect(page.getByText(status === 201 ? 'Đã tiếp nhận báo cáo' : 'Bạn đã báo cáo nội dung này; chúng tôi đã tiếp nhận', { exact: true })).toBeVisible();
    } else {
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('alert')).toContainText(expectedError[status]);
      await page.waitForTimeout(500);
      expect(await page.evaluate(() => (window as unknown as { reportReceipts: string[] }).reportReceipts)).toEqual([]);
      if (status === 401) {
        await expect(dialog.getByRole('link', { name: 'Đăng nhập để báo cáo' })).toHaveAttribute('href', `/vi/login?next=${encodeURIComponent(`/vi/posts/${post.id}`)}`);
        expect(new URL(page.url()).pathname).toBe(`/vi/posts/${post.id}`);
      }
      if (status === 404) { await dialog.press('Escape'); await expect(trigger).toHaveCount(0); }
    }
    expect(posts).toBe(1);
  });
}

test('comment report errors map 400 invalid/own, 401 login link, 404 gone and preserve input', async ({ page }) => {
  const post = await setup(); await member(page, post.id);
  const trigger = page.getByTestId('comments').locator('[data-testid^="report-comment-"]').first();
  await trigger.click();
  const dialog = page.getByRole('dialog');
  const abusive = dialog.getByRole('radio', { name: 'Lăng mạ' });
  const note = dialog.getByRole('textbox');
  await abusive.check(); await note.fill('Giữ ghi chú 😀');
  const cases = [
    { status: 400, code: 'INVALID_PARAMETER', text: 'Ghi chú không hợp lệ hoặc vượt quá 500 ký tự' },
    { status: 400, code: 'CANNOT_REPORT_OWN', text: 'Bạn không thể báo cáo nội dung của mình' },
    { status: 401, code: 'UNAUTHORIZED', text: 'Đăng nhập để báo cáo' },
    { status: 404, code: 'NOT_FOUND', text: 'Nội dung không còn hoặc bạn không thể báo cáo' },
  ];
  for (const c of cases) {
    await page.route('**/api/member/comments/*/report', route => route.fulfill({ status: c.status, json: { code: c.code } }));
    await dialog.getByRole('button', { name: /Gửi báo cáo|Thử lại/ }).click();
    await expect(dialog.getByRole('alert')).toContainText(c.text);
    await expect(note).toHaveValue('Giữ ghi chú 😀');
    await expect(abusive).toBeChecked();
    if (c.status === 401) {
      await expect(dialog.getByRole('link', { name: 'Đăng nhập để báo cáo' })).toHaveAttribute('href', `/vi/login?next=${encodeURIComponent(`/vi/posts/${post.id}`)}`);
      expect(new URL(page.url()).pathname).toBe(`/vi/posts/${post.id}`);
    }
    await page.unroute('**/api/member/comments/*/report');
  }
  await dialog.press('Escape'); await expect(trigger).toHaveCount(0);
});

test('own post checked after hydration; other member can report', async ({ page }) => {
  const post = await setup(); await member(page, post.id, 'author@example.test');
  const checked = page.waitForResponse(r => r.url().includes(`/api/member/posts/${post.id}`) && r.request().method() === 'GET');
  await page.reload(); await checked;
  // A browser turn after the response lets the permission effect commit.
  await page.waitForTimeout(250);
  await expect(page.getByTestId(`report-post-${post.id}`)).toHaveCount(0);
  await page.context().clearCookies(); await member(page, post.id); await expect(page.getByTestId(`report-post-${post.id}`)).toBeVisible();
});

async function admin(page: Page) {
  const csrf = await (await page.request.get('/api/auth/csrf')).json();
  expect((await page.request.post('/api/auth/login', { headers: { 'X-XSRF-TOKEN': csrf.token }, data: { username: 'e2e-admin', password: 'e2e-test-pass-15ch' } })).status()).toBe(200);
}
for (const unhide of [false, true]) test(`409 reloads changed detail exactly once: ${unhide ? 'NOT_HIDDEN' : 'ALREADY_DECIDED'}`, async ({ page }) => {
  const post = await setup(); await member(page, post.id);
  await page.getByTestId(`report-post-${post.id}`).click(); await page.getByRole('dialog').getByRole('button', { name: 'Gửi báo cáo' }).click(); await expect(page.getByTestId(`report-post-${post.id}`)).toHaveText('Đã báo cáo');
  await admin(page); const item = (await (await page.request.get('/api/admin/reports')).json()).items[0];
  const detail = await (await page.request.get(`/api/admin/reports/${item.id}`)).json();
  let conflict = false, gets = 0, posts = 0;
  await page.route(`**/api/admin/reports/${item.id}`, route => {
    if (conflict) gets++;
    return route.fulfill({ json: { ...detail, report: { ...detail.report, status: conflict || unhide ? 'actioned' : 'open', target: { ...detail.report.target, contentStatus: unhide && !conflict ? 'hidden' : 'published' } } } });
  });
  await page.route(unhide ? '**/api/admin/posts/*/unhide' : '**/api/admin/reports/*/decision', route => { posts++; conflict = true; return route.fulfill({ status: 409, json: { code: unhide ? 'NOT_HIDDEN' : 'ALREADY_DECIDED' } }); });
  await page.goto(`/admin/reports/${item.id}`);
  if (unhide) { await page.getByRole('button', { name: 'Bỏ ẩn', exact: true }).click(); await page.getByRole('dialog').getByRole('textbox').fill('Restore'); }
  else { await page.getByRole('textbox').fill('Hide'); await page.getByRole('button', { name: 'Lưu quyết định' }).click(); }
  await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click();
  await expect(page.locator('main').getByRole('alert')).toContainText(unhide ? 'Nội dung không còn bị ẩn' : 'Báo cáo đã được xử lý bởi người khác');
  await expect.poll(() => gets).toBe(1);
  await expect(page.getByRole('button', { name: unhide ? 'Bỏ ẩn' : 'Lưu quyết định', exact: true })).toHaveCount(0);
  await page.waitForTimeout(250); expect(gets).toBe(1); expect(posts).toBe(1);
});

for (const length of [0, 1, 500, 501]) test(`comment hide/unhide note code points ${length}`, async ({ page }) => {
  const post = await setup(); await member(page, post.id);
  await page.getByTestId('comments').getByRole('button', { name: 'Báo cáo', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Gửi báo cáo' }).click(); await expect(page.getByTestId('comments').getByRole('button', { name: 'Đã báo cáo' })).toBeVisible();
  await admin(page); await page.goto('/admin/reports'); await page.getByRole('link', { name: /Xem chi tiết/ }).click();
  await page.getByRole('textbox').fill('Hide comment'); await page.getByRole('button', { name: 'Lưu quyết định' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click();
  await expect(page.getByText('Đã lưu quyết định', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Bỏ ẩn', exact: true }).click();
  let posts = 0; page.on('request', r => { if (r.method() === 'POST' && /\/api\/admin\/comments\/\d+\/unhide$/.test(r.url())) posts++; });
  await page.getByRole('dialog').getByRole('textbox').fill('😀'.repeat(length)); await expect(page.getByRole('dialog').getByText(`${length}/500`, { exact: true })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Xác nhận' }).click();
  if (length === 1 || length === 500) {
    await expect(page.getByText('Đã bỏ ẩn nội dung', { exact: true })).toBeVisible(); await expect(page.getByRole('button', { name: 'Bỏ ẩn', exact: true })).toHaveCount(0); expect(posts).toBe(1);
    await expect(page.getByText('Hiển thị', { exact: false }).first()).toBeVisible();
  } else { await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible(); await page.waitForTimeout(200); expect(posts).toBe(0); }
});

test('tabs Home End ArrowLeft and stale tab response; session modal axe', async ({ page }) => {
  await setup(); await admin(page);
  let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; }); let started = false;
  await page.route('**/api/admin/reports?*', async route => {
    const status = new URL(route.request().url()).searchParams.get('status');
    if (status === 'actioned') { started = true; await held; return route.fulfill({ json: { items: [{ id: 999, targetType: 'post', reason: 'spam', createdAt: new Date().toISOString(), status: 'actioned', reporterCount: 0, target: { postId: 1, commentId: null, excerpt: 'STALE TAB CONTENT', authorDisplayName: null, visibility: 'public', contentStatus: 'hidden' } }], hasMore: false, nextCursor: null } }); }
    return route.fulfill({ json: { items: [], hasMore: false, nextCursor: null } });
  });
  await page.goto('/admin/reports'); const tabs = page.getByRole('tab');
  await tabs.nth(0).press('End'); await expect(tabs.nth(2)).toBeFocused(); await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
  await tabs.nth(2).press('ArrowLeft'); await expect(tabs.nth(1)).toBeFocused(); await expect.poll(() => started).toBe(true);
  await tabs.nth(1).press('Home'); await expect(tabs.nth(0)).toBeFocused(); await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByText('Chưa có báo cáo', { exact: true })).toBeVisible(); release(); await page.waitForTimeout(250); await expect(page.getByText('STALE TAB CONTENT')).toHaveCount(0); await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true');
  await page.unroute('**/api/admin/reports?*'); await page.route('**/api/admin/reports?*', route => route.fulfill({ status: 401, json: { code: 'UNAUTHORIZED' } }));
  await page.reload(); await expect(page.getByRole('dialog')).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
});

for (const retry of ['seconds', 'date']) test(`comment Retry-After ${retry}`, async ({ page }) => {
  const post = await setup(); await member(page, post.id);
  await page.getByTestId('comments').getByRole('button', { name: 'Báo cáo', exact: true }).first().click();
  await page.route('**/api/member/comments/*/report', route => route.fulfill({ status: 429, headers: { 'Retry-After': retry === 'seconds' ? '73' : new Date(Date.now() + 73000).toUTCString() }, json: { code: 'TOO_MANY_OPEN_REPORTS' } }));
  await page.getByRole('dialog').getByRole('button', { name: 'Gửi báo cáo' }).click(); await expect(page.getByRole('dialog').getByRole('alert')).toContainText(/7[23]/);
});
