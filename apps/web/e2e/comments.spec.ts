import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Locator } from '@playwright/test';
async function checkTargets(root: Locator) {
  const targets = await root.locator('a, button').evaluateAll(els => els.map(el => { const r = el.getBoundingClientRect(); return { text: el.textContent, width: r.width, height: r.height }; }));
  expect(targets.length).toBeGreaterThan(0);
  for (const target of targets) { expect(target.width, target.text ?? '').toBeGreaterThanOrEqual(44); expect(target.height, target.text ?? '').toBeGreaterThanOrEqual(44); }
}
const api = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}`;
test('comments SSR, guest invitation, CRUD, literal text and responsive accessibility', async ({ page }) => {
  test.setTimeout(90000);
  async function seed(path: string, body: object) { const res = await fetch(`${api}/__e2e/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); expect(res.ok).toBeTruthy(); return res.json(); }
  await seed('reset-members', {});
  await seed('seed-member', { email: 'comments@example.test', displayName: 'Comment Chef', password: 'comments-passphrase-123', verified: true });
  const post = await seed('seed-post', { authorEmail: 'comments@example.test', body: 'Comments test meal', visibility: 'public', status: 'published' });
  await seed('comment-event', { postId: post.id, body: '<script>alert(1)</script> javascript:alert(1)' });
  const html = await (await page.request.get(`/vi/posts/${post.id}`)).text(); expect(html).toContain('&lt;script&gt;');
  await page.goto(`/vi/posts/${post.id}?source=test`);
  const area = page.getByTestId('comments');
  await expect(area.getByRole('link')).toHaveAttribute('href', `/vi/login?next=${encodeURIComponent(`/vi/posts/${post.id}?source=test`)}`);
  await expect(area.locator('script, p a')).toHaveCount(0);
  await checkTargets(area);
  await area.getByRole('link').click();
  await page.locator('#member-login-email').fill('comments@example.test'); await page.locator('#member-login-password').fill('comments-passphrase-123'); await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await page.waitForURL(`**/vi/posts/${post.id}?source=test`);
  const writePath = `**/api/member/posts/${post.id}/comments`;
  for (const [status, code] of [[400, 'COMMENT_EMPTY'], [400, 'COMMENT_TOO_LONG'], [429, 'TOO_MANY_REQUESTS'], [401, 'UNAUTHORIZED'], [404, 'NOT_FOUND'], [0, 'NETWORK']] as const) for (const method of ['keyboard', 'button']) {
    await page.route(writePath, async route => {
      if (route.request().method() !== 'POST') return route.continue();
      await new Promise(resolve => setTimeout(resolve, 100));
      return status === 0 ? route.abort('failed') : route.fulfill({ status, headers: { 'Retry-After': '60' }, contentType: 'application/problem+json', body: JSON.stringify({ code }) });
    });
    const input = area.locator('#new-comment');
    await input.fill('Preserved draft');
    if (method === 'keyboard') await input.press('Control+Enter'); else await area.getByRole('button', { name: 'Gửi', exact: true }).click();
    await expect(area.getByRole('alert')).toBeVisible();
    await expect(input).not.toHaveAttribute('readonly');
    await expect(input).toHaveValue('Preserved draft');
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('new-comment');
    await checkTargets(area);
    await page.unroute(writePath);
  }
  await area.getByLabel('Viết bình luận').fill('😀 Great meal'); await area.getByLabel('Viết bình luận').press('Control+Enter');
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('new-comment');
  const created = area.locator('li').filter({ hasText: '😀 Great meal' }); await expect(created).toBeVisible();
  const own = area.locator(`[data-comment-id="${await created.getAttribute('data-comment-id')}"]`);
  for (const cancel of ['Escape', 'Hủy']) {
    await own.getByRole('button', { name: 'Sửa', exact: true }).click();
    if (cancel === 'Escape') await own.getByRole('textbox').press('Escape'); else await own.getByRole('button', { name: cancel, exact: true }).click();
    expect(await own.getByRole('button', { name: 'Sửa', exact: true }).evaluate(el => el === document.activeElement)).toBe(true);
  }
  await own.getByRole('button', { name: 'Sửa', exact: true }).click(); await checkTargets(area); await own.getByRole('textbox').fill('Edited meal'); await own.getByRole('button', { name: 'Lưu', exact: true }).click(); await expect(own).toContainText('Edited meal');
  expect(await own.getByRole('button', { name: 'Sửa', exact: true }).evaluate(el => el === document.activeElement)).toBe(true);
  const edited = area.locator('li').filter({ hasText: 'Edited meal' }); await expect(edited).toContainText('đã sửa');
  await edited.getByRole('button', { name: 'Xóa', exact: true }).click(); await expect(page.getByRole('dialog')).toBeVisible(); await checkTargets(page.getByRole('dialog')); expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  await page.getByRole('dialog').press('Escape');
  expect(await edited.getByRole('button', { name: 'Xóa', exact: true }).evaluate(el => el === document.activeElement)).toBe(true);
  await edited.getByRole('button', { name: 'Xóa', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Hủy', exact: true }).last().click();
  expect(await edited.getByRole('button', { name: 'Xóa', exact: true }).evaluate(el => el === document.activeElement)).toBe(true);
  await edited.getByRole('button', { name: 'Xóa', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Xóa', exact: true }).click(); await expect(edited).toHaveCount(0); await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('new-comment');
  await seed('comment-event', { postId: post.id, body: 'Incoming second chef', typing: 'Second Chef' });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(area.getByText('Second Chef đang soạn…', { exact: true }).first()).toBeVisible();
  const newButton = area.getByRole('button', { name: 'Có 1 bình luận mới' });
  if (await newButton.isVisible()) await newButton.click();
  await expect(area.locator('li').filter({ hasText: 'Incoming second chef' })).toHaveCount(1);
  const incoming = area.locator('li').filter({ hasText: 'Incoming second chef' });
  await seed('comment-event', { postId: post.id, removed: Number(await incoming.getAttribute('data-comment-id')) });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(incoming).toHaveCount(0);
  await seed('comment-event', { postId: post.id, body: 'Resynced comment', resync: true });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(area.locator('li').filter({ hasText: 'Resynced comment' })).toHaveCount(1);
  for (const locale of ['vi','en']) for (const width of [375,768,1280]) {
    await page.setViewportSize({ width, height: 900 }); await page.goto(`/${locale}/posts/${post.id}`); await expect(area.getByRole('textbox')).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({ path: `../../specs/build/screenshots/T37b/${locale}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 360, height: 800 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('poll queue, hostile typing, initial 401, heartbeat and repeated navigation lifetimes', async ({ page }) => {
  test.setTimeout(120000); page.setDefaultTimeout(10000);
  async function seed(path: string, body: object) { const r = await fetch(`${api}/__e2e/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); expect(r.ok).toBeTruthy(); return r.json(); }
  await seed('reset-members', {});
  await seed('seed-member', { email: 'lifecycle@example.test', displayName: 'Lifecycle', password: 'comments-passphrase-123', verified: true });
  const post = await seed('seed-post', { authorEmail: 'lifecycle@example.test', body: 'Lifecycle meal', visibility: 'public', status: 'published' });
  const other = await seed('seed-post', { authorEmail: 'lifecycle@example.test', body: 'Other meal', visibility: 'public', status: 'published' });
  for (let i = 0; i < 22; i++) await seed('comment-event', { postId: post.id, body: `SSR comment ${i}` });
  await page.goto(`/vi/login?next=${encodeURIComponent(`/vi/posts/${post.id}`)}`);
  await page.locator('#member-login-email').fill('lifecycle@example.test'); await page.locator('#member-login-password').fill('comments-passphrase-123'); await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await page.waitForURL(`**/vi/posts/${post.id}`); 
  const area = page.getByTestId('comments');
  await expect(area.locator('li')).toHaveCount(20);
  let calls = 0, navigations = 0;
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) navigations++; });
  const pattern = `**/api/member/posts/${post.id}/comments**`;
  await page.route(pattern, route => { calls++; return route.fulfill({ status: 401, contentType: 'application/json', body: '{"code":"UNAUTHORIZED"}' }); });
  await page.reload(); await expect(area.getByRole('alert')).toBeVisible(); await expect(area.getByRole('alert').locator('p')).not.toBeEmpty();
  await expect(area.getByRole('alert').getByRole('link')).toBeVisible(); await expect(area.getByRole('button', { name: 'Thử lại' })).toBeVisible();
  await checkTargets(area);
  const before = calls, nav = navigations; await page.waitForTimeout(3200);
  expect(calls).toBe(before); expect(navigations).toBe(nav); await expect(area.locator('li')).toHaveCount(20);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await expect.poll(() => calls).toBeGreaterThan(before);
  const failedPoll = calls; await page.waitForTimeout(3200); expect(calls).toBe(failedPoll);
  await page.unroute(pattern); await area.getByRole('button', { name: 'Thử lại' }).click();
  await page.route(pattern, route => route.fulfill({ status: 500, json: { code: 'INTERNAL_ERROR' } }));
  await page.reload(); await expect(area.getByRole('alert')).toBeVisible(); await checkTargets(area);
  await page.unroute(pattern); await area.getByRole('button', { name: 'Thử lại' }).click();
  await page.setViewportSize({ width: 360, height: 800 }); await page.evaluate(() => scrollTo(0, 0));
  let changes: object[] = []; let names = ['<script>QA</script>']; let pollCalls = 0;
  const dto = (id: number, body: string, updatedAt = '2026-12-26T01:00:00Z') => ({ id, body, author: { id: 9999, displayName: '\u202e' + 'x'.repeat(200) }, createdAt: '2026-12-26T00:00:00Z', updatedAt, editedAt: null });
  await page.route(`**/api/member/posts/*/comments/changes?*`, route => { pollCalls++; return route.fulfill({ json: { changes, syncToken: `token-${pollCalls}`, resync: false, typing: { count: 1, names } } }); });
  async function poll() { const n = pollCalls; await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await expect.poll(() => pollCalls).toBeGreaterThan(n); await page.waitForTimeout(100); }
  changes = [dto(90001, 'Queued original')]; await poll();
  await expect(area.getByRole('button', { name: 'Có 1 bình luận mới' })).toBeVisible(); await checkTargets(area);
  changes = [dto(90001, 'Queued edited', '2026-12-26T02:00:00Z')]; await poll();
  await expect(area.locator('[aria-live="polite"]').filter({ hasText: 'Có 1' })).toHaveCount(1);
  changes = [{ id: 90001, status: 'removed' }]; await poll(); await expect(area.getByText('Có 1 bình luận mới', { exact: true })).toHaveCount(0);
  for (const name of ['<script>QA</script>', '\u202e' + 'x'.repeat(200)]) {
    names = [name]; changes = [dto(90002, 'z'.repeat(100000))]; await poll();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations.filter(v => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  }
  await area.getByRole('button', { name: 'Có 1 bình luận mới' }).click(); await expect(area.getByText('Có 1 bình luận mới', { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const bidi = String.fromCodePoint(0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069);
  names = [bidi + 'RTL']; changes = [{ ...dto(90002, 'Bidi body', '2026-12-28T00:00:00Z'), author: { id: 9999, displayName: bidi + 'RTL' } }]; await poll();
  await expect(area.locator('[data-comment-id="90002"] p').first()).toHaveText('RTL');
  expect(await area.locator('[data-comment-id="90002"] p span').first().evaluate(el => el.textContent)).toBe('RTL');
  await expect(area.getByText('RTL đang soạn…', { exact: true }).first()).toBeVisible();
  expect(await area.getByText('RTL đang soạn…', { exact: true }).first().evaluate(el => el.textContent)).toBe('RTL đang soạn…');
  await checkTargets(area);
  // Hold a cursor page while changes edit/remove earlier items and add another author.
  const ids = await area.locator('li').evaluateAll(els => els.map(e => Number(e.getAttribute('data-comment-id'))));
  const allComments = await (await page.request.get(`/api/member/posts/${post.id}/comments?size=50`)).json();
  const cursorItems = allComments.items.filter((c: { id: number }) => !ids.includes(c.id));
  let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(`**/api/member/posts/${post.id}/comments?cursor=*`, async route => { await gate; await route.fulfill({ json: { items: cursorItems, nextCursor: null, hasMore: false, total: 23, syncToken: 'cursor' } }); });
  await area.getByRole('button', { name: 'Tải thêm' }).click();
  changes = [{ ...allComments.items[0], body: 'Other author edited', updatedAt: new Date(Date.parse(allComments.items[0].updatedAt) + 1000).toISOString() }, { id: allComments.items[1].id, status: 'removed' }, dto(90003, 'Other new')]; await poll(); release();
  await expect(area.getByRole('button', { name: 'Tải thêm' })).toHaveCount(0);
  const reveal = area.getByRole('button', { name: /Có \d+ bình luận mới/ }); if (await reveal.isVisible()) await reveal.click();
  const finalIds = await area.locator('li').evaluateAll(els => els.map(e => Number(e.getAttribute('data-comment-id'))));
  expect(new Set(finalIds).size).toBe(finalIds.length); const order = await area.locator('li').evaluateAll(els => els.map(e => ({ id: Number(e.getAttribute('data-comment-id')), time: Date.parse(e.querySelector('time')!.dateTime) }))); expect([...order].sort((a,b) => a.time-b.time || a.id-b.id)).toEqual(order);
  expect(new Set(finalIds)).toEqual(new Set([...ids.filter(id => id !== allComments.items[1].id), ...cursorItems.map((c: { id: number }) => c.id), 90003])); await expect(area.getByText('Other author edited', { exact: true })).toBeVisible();
  let heartbeats: number[] = []; let heartbeatStatus = 204;
  await page.route(`**/api/member/posts/*/typing`, route => { heartbeats.push(Date.now()); return route.fulfill({ status: heartbeatStatus, headers: { 'Retry-After': '4' } }); });
  const input = area.locator('#new-comment'); await input.focus();
  for (let i = 0; i < 9; i++) { await input.fill(`draft ${i}`); await page.waitForTimeout(500); }
  expect(heartbeats.length).toBeGreaterThanOrEqual(2); for (let i = 1; i < heartbeats.length; i++) expect(heartbeats[i] - heartbeats[i-1]).toBeGreaterThanOrEqual(2900);
  await input.blur(); const afterBlur = heartbeats.length; await page.waitForTimeout(5200); expect(heartbeats.length).toBe(afterBlur);
  for (const status of [401, 429]) { heartbeatStatus = status; const beforeFailure = heartbeats.length; await input.fill(`silent ${status}`); await expect.poll(() => heartbeats.length).toBeGreaterThan(beforeFailure); const n = heartbeats.length; await input.fill('paused'); await page.waitForTimeout(3200); expect(heartbeats.length).toBe(n); await expect(area.getByRole('alert')).toHaveCount(0); await page.waitForTimeout(1000); }
  heartbeatStatus = 204; await input.fill('send draft'); await input.press('Control+Enter'); await expect(input).toHaveValue(''); const afterSend = heartbeats.length; await page.waitForTimeout(3200); expect(heartbeats.length).toBe(afterSend);
  await page.setViewportSize({ width: 1280, height: 900 }); await page.clock.install();
  for (let i = 0; i < 5; i++) {
    await page.locator('header a[href="/vi/community"]').first().click(); await expect(area).toHaveCount(0);
    const p = pollCalls, h = heartbeats.length; await page.clock.fastForward(60000); await page.waitForTimeout(100); expect(pollCalls).toBe(p); expect(heartbeats.length).toBe(h);
    await page.locator(`a[href="/vi/posts/${i % 2 ? post.id : other.id}"]`).first().click(); await expect(area).toBeVisible();
  }
});

test('polling respects both Retry-After forms and aborts a hanging request on SPA departure', async ({ page }) => {
  const seed = async (path: string, body: object) => (await fetch(`${api}/__e2e/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
  await seed('reset-members', {}); await seed('seed-member', { email: 'retry@example.test', displayName: 'Retry', password: 'comments-passphrase-123', verified: true });
  const post = await seed('seed-post', { authorEmail: 'retry@example.test', body: 'Retry meal', visibility: 'public', status: 'published' });
  await page.clock.install({ time: new Date('2026-12-26T00:00:00Z') });
  await page.goto(`/vi/posts/${post.id}`); await expect(page.getByTestId('comments')).toBeVisible();
  let calls = 0; let date = false;
  await page.route('**/comments/changes?*', async route => { calls++; const now = await page.evaluate(() => Date.now()); await route.fulfill({ status: 429, headers: { 'Retry-After': date ? new Date(now + 90000).toUTCString() : '90' }, json: { code: 'TOO_MANY_REQUESTS' } }); });
  await page.clock.pauseAt(new Date('2026-12-26T00:00:10Z'));
  for (const httpDate of [false, true]) {
    date = httpDate; const n = calls;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await expect.poll(() => calls).toBe(n+1); await expect(page.getByTestId('comments').getByRole('alert')).toBeVisible();
    await page.clock.runFor(89999); expect(calls).toBe(n+1); await page.clock.runFor(1); await expect.poll(() => calls).toBe(n+2);
    // Flush the failed response before starting the next interval.
    await page.waitForTimeout(100);
  }
  await page.unroute('**/comments/changes?*');
  let requested = false, aborted = false;
  page.on('requestfailed', request => { if (new URL(request.url()).pathname.endsWith('/comments/changes')) aborted = true; });
  await page.route('**/comments/changes?*', async () => { requested = true; });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await expect.poll(() => requested).toBe(true);
  await page.locator('header a[href="/vi/community"]').first().click({ force: true }); await expect(page.getByTestId('comments')).toHaveCount(0);
  await expect.poll(() => aborted).toBe(true);
});
