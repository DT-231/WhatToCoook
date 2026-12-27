import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';
const api = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}`;
let id: number;
test.beforeEach(async ({ request }) => {
  await request.post(`${api}/__e2e/reset-members`);
  await request.post(`${api}/__e2e/seed-member`, { data: { email: 'share@example.test', displayName: 'Share Chef', password: 'com-nha-nong-hoi-15-chars' } });
  const r = await request.post(`${api}/__e2e/seed-post`, { data: { authorEmail: 'share@example.test', body: 'Bữa cơm nhà 😀', visibility: 'public' } });
  id = (await r.json()).id;
});
for (const mode of ['native', 'abort', 'error', 'clipboard', 'missing', 'denied', 'pending']) {
  test(mode, async ({ page }) => {
    await page.addInitScript((mode) => {
      const calls: string[] = [];
      Object.assign(window, { shareCalls: calls });
      Object.defineProperty(navigator, 'share', { configurable: true, value: ['native', 'abort', 'error', 'pending'].includes(mode) ? async (data: ShareData) => {
        calls.push(`share:${data.url}`);
        if (mode === 'abort') throw new DOMException('cancel', 'AbortError');
        if (mode === 'error') throw new Error('failed');
        if (mode === 'pending') await new Promise(() => {});
      } : undefined });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: mode === 'missing' ? undefined : { writeText: async (url: string) => {
        calls.push(`copy:${url}`);
        if (mode === 'denied') throw new Error('denied');
      } } });
    }, mode);
    await page.goto(`/vi/posts/${id}?tracking=1#foo`);
    const button = page.getByRole('button', { name: 'Chia sẻ', exact: true });
    if (mode === 'clipboard') {
      await button.focus();
      await button.press('Enter');
    } else await button.click();
    const url = (await page.locator('link[rel=canonical]').getAttribute('href'))!;
    if (mode === 'pending') {
      await button.dispatchEvent('click');
      expect(await page.evaluate(() => (window as unknown as { shareCalls: string[] }).shareCalls)).toHaveLength(1);
    } else if (mode === 'missing' || mode === 'denied') {
      const input = page.getByRole('textbox', { name: 'Liên kết bài viết' });
      await expect(input).toHaveValue(url);
      await expect(input).toBeFocused();
      expect(await input.evaluate((el: HTMLInputElement) => [el.readOnly, el.selectionStart, el.selectionEnd])).toEqual([true, 0, url.length]);
      await expect(page.getByText('Đã chép liên kết', { exact: true })).toHaveCount(0);
    } else if (mode === 'clipboard' || mode === 'error') {
      await expect(page.getByText('Đã chép liên kết', { exact: true })).toBeVisible();
      await expect(button).toBeFocused();
      expect(await page.evaluate(() => (window as unknown as { shareCalls: string[] }).shareCalls)).toContain(`copy:${url}`);
      await expect(page.getByText('Đã chép liên kết', { exact: true })).toHaveCount(0, { timeout: 5000 });
    } else {
      expect(await page.evaluate(() => (window as unknown as { shareCalls: string[] }).shareCalls)).toEqual([`share:${url}`]);
      await expect(page.getByText('Đã chép liên kết', { exact: true })).toHaveCount(0);
    }
  });
}
for (const locale of ['vi', 'en']) test(`SSR UI ${locale}`, async ({ page, request, browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const ssr = await context.newPage();
  const r = await request.get(`/${locale}/posts/${id}`);
  const html = await r.body();
  await ssr.route('**/ssr-document', route => route.fulfill({ contentType: 'text/html', body: html }));
  await ssr.goto('http://127.0.0.1/ssr-document');
  for (const [key, value] of [['og:type', 'article'], ['og:locale', locale === 'vi' ? 'vi_VN' : 'en_US'], ['og:title', 'Bữa cơm nhà 😀'], ['og:description', 'Bữa cơm nhà 😀']]) await expect(ssr.locator(`meta[property="${key}"]`)).toHaveAttribute('content', value);
  await expect(ssr.locator('meta[name="twitter:card"]')).toHaveAttribute('content', 'summary');
  const canonical = (await ssr.locator('link[rel=canonical]').getAttribute('href'))!;
  await expect(ssr.locator('meta[property="og:url"]')).toHaveAttribute('content', canonical);
  await expect(ssr.locator('meta[property="og:image"],meta[name="twitter:image"]')).toHaveCount(0);
  await context.close();
  const dir = path.resolve('../../specs/build/screenshots/T38'); fs.mkdirSync(dir, { recursive: true });
  for (const width of [360, 375, 768, 1280]) {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`/${locale}/posts/${id}`);
    const button = page.getByRole('button', { name: locale === 'vi' ? 'Chia sẻ' : 'Share', exact: true });
    await expect(button).toBeVisible();
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    if (width !== 360) await page.screenshot({ path: path.join(dir, `${locale}-${width}.png`), fullPage: true });
  }
});
for (const visibility of ['friends', 'private', 'hidden', 'missing']) test(`restricted ${visibility}`, async ({ page, request }) => {
  const r = await request.post(`${api}/__e2e/seed-post`, { data: { authorEmail: 'share@example.test', body: 'SECRET T38', visibility: visibility === 'hidden' || visibility === 'missing' ? 'public' : visibility, status: visibility === 'hidden' ? 'hidden' : 'published' } });
  const postId = visibility === 'missing' ? 9999999 : (await r.json()).id;
  const response = await request.get(`/vi/posts/${postId}`);
  const html = await response.text();
  expect(html).not.toContain('SECRET T38'); expect(html).not.toContain('shareUrl');
  const flight = await request.get(`/vi/posts/${postId}`, { headers: { RSC: '1' } });
  const flightText = await flight.text();
  expect(flightText).not.toContain('SECRET T38');
  expect(flightText).not.toContain('shareUrl');
  await page.goto(`/vi/posts/${postId}`);
  await expect(page.getByRole('button', { name: 'Chia sẻ', exact: true })).toHaveCount(0);
  await expect(page.locator('meta[name=robots]').first()).toHaveAttribute('content', /noindex/);
  await expect(page.locator('meta[property="og:url"]')).toHaveCount(0);
});
for (const visibility of ['public', 'friends', 'private']) test(`author ${visibility}`, async ({ page, request }) => {
  const r = await request.post(`${api}/__e2e/seed-post`, { data: { authorEmail: 'share@example.test', body: 'Author test T38', visibility } });
  const postId = (await r.json()).id;
  await page.goto('/vi/login');
  await page.locator('#member-login-email').fill('share@example.test');
  await page.locator('#member-login-password').fill('com-nha-nong-hoi-15-chars');
  await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
  await page.waitForURL('**/vi/account');
  const response = await page.request.get(`/vi/posts/${postId}`);
  if (visibility !== 'public') {
    const html = await response.text();
    expect(html).not.toContain('Author test T38');
    expect(html).not.toContain('shareUrl');
  }
  await page.goto(`/vi/posts/${postId}`);
  await expect(page.locator('[data-post-body]')).toHaveText('Author test T38');
  const button = page.getByRole('button', { name: 'Chia sẻ', exact: true });
  if (visibility === 'public') {
    await expect(button).toBeVisible();
  } else {
    await expect(button).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'Liên kết bài viết' })).toHaveCount(0);
  }
});

for (const body of ['Dinner //evil.test/tracking', 'Dinner \\\\evil.test', 'Dinner HTTP://X.Y/Z',
  'Dinner (javascript:alert(1))', 'Dinner "vbscript:x"', "Dinner 'data:text/html,x'",
  'Dinner (www.x.com)', 'Dinner “WWW.X.COM”', 'Dinner (\\\\evil.test)',
  'Dinner ／／evil.test', 'Dinner ｈｔｔｐｓ：／／evil.test', 'Dinner java​script:alert(1)',
  'Dinner ht\u00adtps://evil.test', 'Dinner java\u2060script:x', 'Dinner www.\ufeffevil.test']) {
  test(`raw SSR removes URL token ${body}`, async ({ request, browser }) => {
    const seeded = await request.post(`${api}/__e2e/seed-post`, { data: { authorEmail: 'share@example.test', body, visibility: 'public' } });
    const response = await request.get(`/vi/posts/${(await seeded.json()).id}`);
    expect(response.status()).toBe(200);
    const html = await response.body();
    const context = await browser.newContext({ javaScriptEnabled: false });
    try {
      const page = await context.newPage();
      await page.route('**/raw-ssr', route => route.fulfill({ contentType: 'text/html', body: html }));
      await page.goto('http://127.0.0.1/raw-ssr');
      expect(await page.locator('title').textContent()).toBe('Dinner');
      for (const selector of ['meta[name="description"]', 'meta[property="og:title"]', 'meta[property="og:description"]', 'meta[name="twitter:title"]', 'meta[name="twitter:description"]']) {
        await expect(page.locator(selector)).toHaveAttribute('content', 'Dinner');
      }
    } finally {
      await context.close();
    }
  });
}

for (const width of [360, 768, 1280]) {
  test(`copy status reserves 44px at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async () => {} } });
    });
    await page.goto(`/vi/posts/${id}`);
    const button = page.getByRole('button', { name: 'Chia sẻ', exact: true });
    const shareStatus = button.locator('..').getByRole('status');
    await expect(shareStatus).toBeEmpty();
    const before = await shareStatus.boundingBox();
    const containerBefore = await button.locator('..').boundingBox();
    await button.click();
    await expect(shareStatus).toHaveText('Đã chép liên kết');
    const during = await shareStatus.boundingBox();
    expect(during!.height).toBeGreaterThanOrEqual(44);
    expect(during).toMatchObject({ x: before!.x, y: before!.y, height: before!.height });
    expect(await button.locator('..').boundingBox()).toEqual(containerBefore);
    expect(await shareStatus.evaluate(el => getComputedStyle(el).alignItems)).toBe('center');
    await expect(shareStatus).toBeEmpty({ timeout: 5000 });
    expect(await shareStatus.boundingBox()).toEqual(before);
  });
}

for (const [body, expected] of [
  ['Dinner java\u115fscript:x', 'Dinner'], ['Dinner ww\u2800w.e.t', 'Dinner'],
  ['Dinner java\u20ddscript:x', 'Dinner'], ['Dinner ww\uffa0w.e.t', 'Dinner'],
  ['#tag/abc', '#tag/abc'], ['Ghi: trộn đều', 'Ghi: trộn đều'],
  ['Note: stir', 'Note: stir'], ['Bước: trộn', 'Bước: trộn'],
  ['👨‍🍳 👩‍🍳 🏳️‍🌈 🇻🇳', '👨‍🍳 👩‍🍳 🏳️‍🌈 🇻🇳'],
  ['क्‍ष ب‌ب', 'क्‍ष ب‌ب'],
  ['Cơm\u2028ngon', 'Cơm ngon'], ['Cơm\u2029ngon', 'Cơm ngon'],
  ['Dinner —javascript:x', 'Dinner'], ['Dinner 🍲javascript:x', 'Dinner'],
  ['Dinner git@host:repo', 'Dinner'], ['Dinner %2F%2Fe.t', 'Dinner'],
  ['Dinner java\u034fscript:x', 'Dinner'], ['Dinner java\u2065script:x', 'Dinner'],
  ['Dinner javascript&colon;', 'Dinner'], ['Dinner &#106;avascript:', 'Dinner'],
]) test(`R3 raw SSR ${body}`, async ({ request, browser }) => {
  const seeded = await request.post(`${api}/__e2e/seed-post`, { data: { authorEmail: 'share@example.test', body, visibility: 'public' } });
  const response = await request.get(`/vi/posts/${(await seeded.json()).id}`);
  expect(response.status()).toBe(200);
  const html = await response.body();
  const context = await browser.newContext({ javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.route('**/raw-ssr', route => route.fulfill({ contentType: 'text/html', body: html }));
    await page.goto('http://127.0.0.1/raw-ssr');
    expect(await page.locator('title').textContent()).toBe(expected);
    for (const selector of ['meta[name="description"]', 'meta[property="og:title"]', 'meta[property="og:description"]', 'meta[name="twitter:title"]', 'meta[name="twitter:description"]']) {
      await expect(page.locator(selector)).toHaveAttribute('content', expected);
    }
  } finally { await context.close(); }
});
