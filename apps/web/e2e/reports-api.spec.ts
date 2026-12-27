import http from 'node:http';
import { normalize404Response, compare404Responses } from './post404Parity';
import { expect, test } from '@playwright/test';

const api = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}`;
test('reports proxy fixture: receipt privacy, admin decision, conflict and unhide', async ({ request }) => {
  const seed = async (path: string, data: object) => {
    const response = await fetch(`${api}/__e2e/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    expect(response.ok).toBeTruthy(); return response.json();
  };
  await seed('reset-members', {});
  const password = 'report-test-passphrase-123';
  await seed('seed-member', { email: 'author@example.test', password, displayName: 'Author', verified: true });
  await seed('seed-member', { email: 'reporter@example.test', password, displayName: 'Reporter', verified: true });
  const post = await seed('seed-post', { authorEmail: 'author@example.test', body: 'Reported meal', recipe: { title: 'Report recipe', language: 'vi', cuisineId: 'viet', servings: 2, ingredients: [{ ingredientId: 'trung-ga', amountText: '2', unitId: 'qua', role: 'main', optional: false }], steps: ['Nấu chín.'] }, visibility: 'public', status: 'published' });
  const path = `/api/member/posts/${post.id}/report`;
  expect((await request.get('/api/admin/reports')).status()).toBe(401);
  const csrf = await (await request.get('/api/member/csrf')).json();
  const headers = { 'X-MEMBER-XSRF-TOKEN': csrf.token };
  expect((await request.post('/api/member/login', { headers, data: { email: 'reporter@example.test', password } })).status()).toBe(200);
  const first = await request.post(path, { headers, data: { reason: 'spam', note: 'Please review' } });
  expect(first.status()).toBe(201);
  const receipt = await first.json(); expect(receipt).toEqual({ id: expect.any(Number), status: 'received' });
  const duplicate = await request.post(path, { headers, data: { reason: 'spam' } });
  expect(duplicate.status()).toBe(200); expect(await duplicate.json()).toEqual(receipt);
  const adminCsrf = await (await request.get('/api/auth/csrf')).json();
  const adminHeaders = { 'X-XSRF-TOKEN': adminCsrf.token };
  expect((await request.post('/api/auth/login', { headers: adminHeaders, data: { username: 'e2e-admin', password: 'e2e-test-pass-15ch' } })).status()).toBe(200);
  await fetch(`${api}/__e2e/public-cookie-leaks`, { method: 'DELETE' });
  expect((await request.get('/api/public/feed', { headers: { cookie: 'JSESSIONID=admin; WTC_MEMBER_SESSION=member; unrelated=secret' } })).status()).toBe(200);
  expect(await (await fetch(`${api}/__e2e/public-cookie-leaks`)).json()).toEqual([]);
  const queue = await (await request.get('/api/admin/reports')).json();
  expect(queue.items[0]).not.toHaveProperty('reporter');
  const detail = await (await request.get(`/api/admin/reports/${receipt.id}`)).json();
  expect(detail.reports[0].reporter.displayName).toBe('Reporter');
  const decision = `/api/admin/reports/${receipt.id}/decision`;
  expect((await request.post(decision, { headers: adminHeaders, data: { decision: 'hide', note: 'Spam' } })).status()).toBe(200);
  expect((await request.get(`/api/public/posts/${post.id}/comments`)).status()).toBe(404);
  for (const member of [false, true]) {
    const response = await request.get(`/vi/posts/${post.id}`, { headers: member ? {} : { cookie: '' } });
    expect(response.status()).toBe(404);
    const html = await response.text();
    expect(html).not.toContain('Reported meal');
    expect(html).not.toContain('Report recipe');
    expect(html).toContain('noindex');
    const missing = await request.get('/vi/posts/999999999', { headers: member ? {} : { cookie: '' } });
    expect(compare404Responses(normalize404Response({ status: response.status(), headers: response.headers(), html, postId: post.id }), normalize404Response({ status: missing.status(), headers: missing.headers(), html: await missing.text(), postId: 999999999 }))).toEqual({ equal: true, diffs: [] });
  }
  expect(await (await request.get('/sitemap.xml')).text()).not.toContain(`/posts/${post.id}`);
  const redirect = await request.get('/api/admin/reports/', { maxRedirects: 0 });
  expect(redirect.status()).toBe(308);
  const chunks = await new Promise<number>((resolve, reject) => {
    const target = new URL(path, 'http://127.0.0.1:'+ (process.env.E2E_WEB_PORT ?? 3100));
    const req = http.request(target, { method: 'POST', headers: { origin: target.origin, 'content-type': 'application/json' } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode!)); });
    req.on('error', reject); req.write('x'.repeat(2049)); req.end();
  });
  expect([400, 413]).toContain(chunks);

  expect((await request.post(decision, { headers: adminHeaders, data: { decision: 'dismiss' } })).status()).toBe(409);
  expect((await request.post(`/api/admin/posts/${post.id}/unhide`, { headers: adminHeaders, data: { note: 'Restored' } })).status()).toBe(200);
  expect((await request.get(`/api/public/posts/${post.id}/comments`)).status()).toBe(200);
  const restored = await request.get(`/vi/posts/${post.id}`);
  expect(restored.status()).toBe(200);
  expect(await restored.text()).toContain('Reported meal');
});

test('raw SSR restores every metadata field, share, video, feed count and comments', async ({ request, playwright, browser }) => {
  const seed = async (path: string, data: object) => {
    const r = await fetch(`${api}/__e2e/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    expect(r.ok).toBeTruthy(); return r.json();
  };
  await seed('reset-members', {});
  const password = 'restore-test-passphrase-123';
  for (const name of ['author', 'reader']) await seed('seed-member', { email: `${name}@example.test`, password, displayName: name, verified: true });
  const csrf = await (await request.get('/api/member/csrf')).json();
  const headers = { 'X-MEMBER-XSRF-TOKEN': csrf.token };
  expect((await request.post('/api/member/login', { headers, data: { email: 'reader@example.test', password } })).status()).toBe(200);
  const ac = await (await request.get('/api/auth/csrf')).json();
  const ah = { 'X-XSRF-TOKEN': ac.token };
  expect((await request.post('/api/auth/login', { headers: ah, data: { username: 'e2e-admin', password: 'e2e-test-pass-15ch' } })).status()).toBe(200);
  const guest = await playwright.request.newContext({ baseURL: `http://127.0.0.1:${process.env.E2E_WEB_PORT ?? 3100}` });
  const dom = await browser.newContext({ javaScriptEnabled: false });
  const snapshot = await dom.newPage();
  try {
    for (const kind of ['video', 'recipe']) {
      const body = `Restored ${kind} meal`;
      const createdAt = '2026-12-20T10:00:00.000Z';
      const post = await seed('seed-post', { authorEmail: 'author@example.test', body, createdAt, visibility: 'public', ...(kind === 'video' ? { video: { url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' } } : { recipe: { title: 'Restored recipe', language: 'vi', cuisineId: 'viet', servings: 2, ingredients: [{ ingredientId: 'trung-ga', amountText: '2', unitId: 'qua', role: 'main', optional: false }], steps: ['Nấu chín.'] } }) });
      await seed('comment-event', { postId: post.id, body: `Restored ${kind} comment` });
      const report = await request.post(`/api/member/posts/${post.id}/report`, { headers, data: { reason: 'spam' } });
      expect(report.status()).toBe(201);
      const id = (await report.json()).id;
      expect((await request.post(`/api/admin/reports/${id}/decision`, { headers: ah, data: { decision: 'hide', note: 'Hide fixture' } })).status()).toBe(200);
      for (const viewer of [guest, request]) {
        const hidden = await viewer.get(`/vi/posts/${post.id}`);
        const html = await hidden.text();
        expect(hidden.status()).toBe(404);
        const missing = await viewer.get('/vi/posts/999999999');
        expect(compare404Responses(normalize404Response({ status: hidden.status(), headers: hidden.headers(), html, postId: post.id }), normalize404Response({ status: missing.status(), headers: missing.headers(), html: await missing.text(), postId: 999999999 }))).toEqual({ equal: true, diffs: [] });
        for (const marker of ['property="og:', 'rel="canonical"', 'data-testid="post-video-card"', body]) expect(html).not.toContain(marker);
        await snapshot.setContent(html);
        expect(await snapshot.locator('body').innerText()).not.toContain('Chia sẻ');
      }
      expect((await request.post(`/api/admin/posts/${post.id}/unhide`, { headers: ah, data: { note: 'Restore fixture' } })).status()).toBe(200);
      for (const viewer of [guest, request]) {
        const response = await viewer.get(`/vi/posts/${post.id}`);
        expect(response.status()).toBe(200);
        const html = await response.text();
        const title = kind === 'recipe' ? 'Restored recipe' : body;
        expect(html).toContain(`<title>${title}</title>`);
        for (const [key, value] of [['name="description"', body], ['property="og:title"', title], ['property="og:description"', body], ['property="og:type"', 'article'], ['name="twitter:card"', 'summary'], ['property="article:published_time"', createdAt]]) expect(html).toContain(`<meta ${key} content="${value}"`);
        await snapshot.setContent(html);
        const canonical = await snapshot.locator('link[rel="canonical"]').getAttribute('href');
        expect(new URL(canonical!).pathname).toBe(`/vi/posts/${post.id}`);
        await expect(snapshot.locator('meta[property="og:url"]')).toHaveAttribute('content', canonical!);
        await expect(snapshot.getByRole('button', { name: 'Chia sẻ', exact: true })).toBeVisible();
        expect(await snapshot.locator('body').innerText()).toContain(`Restored ${kind} comment`);
        if (kind === 'video') expect(html).toContain('data-testid="post-video-card"');
      }
      const feed = await (await guest.get('/api/public/feed')).json();
      expect(feed.items.find((item: { postId: number }) => item.postId === post.id).commentCount).toBe(1);
    }
  } finally { await dom.close(); await guest.dispose(); }
});
