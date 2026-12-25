import { expect, test } from '@playwright/test';

const api = `http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}`;
test('comments proxy: CRUD, public polling and conditional GET fixture', async ({ request }) => {
  const seed = async (path: string, data: object) => {
    const response = await fetch(`${api}/__e2e/${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
    expect(response.ok).toBeTruthy(); return response.json();
  };
  const email = 'comment@example.test', password = 'comment-test-passphrase-123';
  await seed('reset-members', {});
  await seed('seed-member', { email, password, displayName: 'Comment Chef', verified: true });
  const post = await seed('seed-post', { authorEmail: email, body: 'Comment meal', visibility: 'public', status: 'published' });
  const csrf = await (await request.get('/api/member/csrf')).json();
  const headers = { 'X-MEMBER-XSRF-TOKEN': csrf.token };
  expect((await request.post('/api/member/login', { headers, data: { email, password } })).status()).toBe(200);
  const path = `/api/member/posts/${post.id}/comments`;
  expect((await request.post(path, { headers, data: { body: 'hello' } })).status()).toBe(201);
  const page = await (await request.get(`/api/public/posts/${post.id}/comments`)).json();
  expect(page.total).toBe(1); expect(page.items[0]).not.toHaveProperty('mine');
  const id = page.items[0].id;
  expect((await request.patch(`/api/member/comments/${id}`, { headers, data: { body: 'edited' } })).status()).toBe(200);
  const poll = `/api/public/posts/${post.id}/comments/changes?since=${page.syncToken}`;
  const response = await request.get(poll);
  expect(response.status()).toBe(200);
  expect((await response.json()).changes[0].body).toBe('edited');
  expect((await request.get(poll, { headers: { 'If-None-Match': response.headers().etag } })).status()).toBe(304);
  expect((await request.delete(`/api/member/comments/${id}`, { headers })).status()).toBe(204);
  expect((await (await request.get(poll)).json()).changes).toEqual([{ id, status: 'removed' }]);
});
