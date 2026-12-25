import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Route } from '@playwright/test';
const api = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}`;
const password = 'reaction-test-passphrase-123';
test('reactions: guest invitation, member change/remove, VI/EN accessibility', async ({ page }) => {
  async function seed(path: string, body: object) {
    const res = await fetch(`${api}/__e2e/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect(res.ok).toBeTruthy(); return res.json();
  }
  await seed('reset-members', {});
  await seed('seed-member', { email: 'reaction@example.test', displayName: 'Reaction Chef', password, verified: true });
  const post = await seed('seed-post', { authorEmail: 'reaction@example.test', body: 'Reaction meal', visibility: 'public', status: 'published' });
  await page.goto(`/vi/posts/${post.id}`);
  const oversized = await page.evaluate(async id => {
    const response = await fetch(`/api/member/posts/${id}/reaction`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: '{"kind":"like"}'.padEnd(2 * 1024 * 1024),
    });
    return { status: response.status, type: response.headers.get('content-type'), body: await response.json() };
  }, post.id);
  expect(oversized.status).toBe(413);
  expect(oversized.type).toContain('application/problem+json');
  expect(oversized.body.code).toBe('PAYLOAD_TOO_LARGE');
  const bar = page.getByTestId(`reactions-${post.id}`);
  await bar.getByRole('button', { name: 'Thích', exact: true }).click();
  await expect(bar.getByRole('link')).toHaveAttribute('href', `/vi/login?next=${encodeURIComponent(`/vi/posts/${post.id}`)}`);
  await bar.getByRole('link').click();
  await page.locator('#member-login-email').fill('reaction@example.test');
  await page.locator('#member-login-password').fill(password);
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await page.waitForURL(`**/vi/posts/${post.id}`);
  await bar.getByRole('button', { name: 'Thích', exact: true }).focus();
  await page.keyboard.press('Space');
  await expect(bar.getByRole('button', { name: 'Thích', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await seed('mode', { mode: 'reaction-429-once' });
  await bar.getByRole('button', { name: 'Ngon quá', exact: true }).click();
  await expect(bar.getByRole('alert')).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Thích', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await bar.getByRole('button', { name: 'Ngon quá', exact: true }).click();
  await expect(bar.getByRole('button', { name: 'Ngon quá', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await bar.getByRole('button', { name: 'Ngon quá', exact: true }).click();
  await expect(bar.getByRole('button', { name: 'Ngon quá', exact: true })).toHaveAttribute('aria-pressed', 'false');
  for (const locale of ['vi', 'en']) for (const width of [375,768,1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/${locale}/posts/${post.id}`);
    await expect(bar.getByRole('button')).toHaveCount(4);
    for (const button of await bar.getByRole('button').all()) {
      const bounds = await button.boundingBox();
      expect(bounds && bounds.width >= 44 && bounds.height >= 44).toBeTruthy();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await page.screenshot({ path: `test-results/t36-${locale}-${width}.png` });
  }
  let writes = 0;
  await page.route(`**/api/member/posts/${post.id}/reaction`, async route => {
    writes++;
    await new Promise(resolve => setTimeout(resolve, 150));
    await route.fulfill({ status: 401, contentType: 'application/problem+json', body: JSON.stringify({ code: 'UNAUTHORIZED' }) });
  });
  const currentUrl = page.url();
  await bar.getByRole('button', { name: 'Like', exact: true }).evaluate(button => { (button as HTMLButtonElement).click(); (button as HTMLButtonElement).click(); });
  await expect(bar.getByRole('alert')).toBeVisible();
  await expect(bar.getByRole('link')).toBeVisible();
  await expect(bar.getByRole('button', { name: 'Like', exact: true })).toHaveAttribute('aria-pressed', 'false');
  expect(writes).toBe(1);
  expect(page.url()).toBe(currentUrl);
  await page.unroute(`**/api/member/posts/${post.id}/reaction`);
  let staleRead: Route | undefined;
  await page.route(`**/api/member/posts/${post.id}/reactions`, route => { staleRead = route; });
  await page.reload();
  await expect.poll(() => Boolean(staleRead)).toBe(true);
  await bar.getByRole('button', { name: 'Like', exact: true }).click();
  await expect(bar.getByRole('button', { name: 'Like', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await staleRead!.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ counts: { like: 0, love: 0, yum: 0, wow: 0 }, total: 0, mine: null }) });
  await expect(bar.getByRole('button', { name: 'Like', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.unroute(`**/api/member/posts/${post.id}/reactions`);
  await page.goto('/en/community');
  await expect(bar.getByRole('button', { name: 'Like', exact: true })).toHaveAttribute('aria-pressed', 'true');

});
