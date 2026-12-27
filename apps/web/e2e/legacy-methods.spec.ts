import fs from 'node:fs';
import { expect, test } from '@playwright/test';
const routes: [string, string][] = [
 ['auth/csrf','GET, POST, PUT, DELETE'], ['auth/login','GET, POST, PUT, DELETE'],
 ['admin/ping','GET, POST, PUT, DELETE'], ['admin/recipes/1','GET, POST, PUT, DELETE'],
 ['admin/audit','GET, POST, PUT, DELETE'], ['admin/policies','GET, POST, PUT, DELETE'],
 ['member/me','GET'], ['member/posts','GET, POST'], ['member/posts/1','GET, PUT, DELETE'],
 ['member/comments/1','PATCH, DELETE'], ['member/comments/1/',''], ['public/recipes',''],
 ['public/posts/1',''], ['public/feed','GET'], ['member/feed','GET'], ['member/members/1/follow','PUT, DELETE'],
];
test('legacy methods HTTP matrix and PATCH upstream isolation', async ({ request }) => {
 const rows: string[] = [];
 const count = async () => Number(await (await fetch(`http://127.0.0.1:${process.env.E2E_API_PORT ?? 18080}/__e2e/upstream-count`)).json());
 for (const [route, allow] of routes) for (const method of ['PATCH','PUT','DELETE','POST']) {
  const before = await count();
  const response = await request.fetch(`/api/${route}`, { method, maxRedirects: 0, data: method === 'DELETE' ? undefined : {} });
  const delta = await count() - before;
  if (method === 'PATCH') {
   if (route.endsWith('/')) expect(response.status()).toBe(308);
   else if (route === 'member/comments/1') expect(delta).toBe(1);
   else { expect(response.status(),route).toBe(405); expect(response.headers().allow ?? '',route).toBe(allow); }
   if (route !== 'member/comments/1') expect(delta,route).toBe(0);
  }
  rows.push(`${method} /api/${route} | ${response.status()} | ${response.headers().allow ?? ''} | ${delta}`);
 }
 if (!process.env.T39_BASELINE) for (const [route,allow] of [['admin/reports','GET'],['admin/reports/1','GET'],['admin/reports/1/decision','POST'],['member/posts/1/report','POST'],['member/comments/1/report','POST']]) {
  const before = await count(); const response = await request.patch(`/api/${route}`, { data: {} });
  expect(response.status()).toBe(405); expect(response.headers().allow).toBe(allow); expect(await count()).toBe(before);
 }
 if (process.env.T39_METHOD_OUTPUT) fs.writeFileSync(process.env.T39_METHOD_OUTPUT,rows.join('\n')+'\n');
});
