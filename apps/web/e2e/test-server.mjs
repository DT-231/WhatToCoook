#!/usr/bin/env node
/**
 * Deterministic in-memory mock backend + production Next.js server runner for Playwright E2E.
 * Never reads local data/*.json files and never runs against production credentials or DBs.
 */

import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, '..');

const API_PORT = Number(process.env.E2E_API_PORT ?? 18080);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3100);
const HOST = '127.0.0.1';

const INGREDIENTS = [
  { id: 'muoi', name: { vi: 'Muối', en: 'Salt' }, aliases: ['salt'], defaultAvailable: true },
  { id: 'duong', name: { vi: 'Đường', en: 'Sugar' }, aliases: ['sugar'], defaultAvailable: true },
  {
    id: 'nuoc-mam',
    name: { vi: 'Nước mắm', en: 'Fish sauce' },
    aliases: ['fish sauce', 'nuoc mam'],
    defaultAvailable: true,
  },
  {
    id: 'dau-an',
    name: { vi: 'Dầu ăn', en: 'Cooking oil' },
    aliases: ['cooking oil', 'oil'],
    defaultAvailable: true,
  },
  {
    id: 'trung-ga',
    name: { vi: 'Trứng gà', en: 'Chicken eggs' },
    aliases: ['trung', 'egg', 'eggs'],
    defaultAvailable: false,
  },
  {
    id: 'ca-chua',
    name: { vi: 'Cà chua', en: 'Tomato' },
    aliases: ['ca chua', 'tomatoes'],
    defaultAvailable: false,
  },
  {
    id: 'dau-phu',
    name: { vi: 'Đậu phụ', en: 'Tofu' },
    aliases: ['tau hu', 'tofu'],
    defaultAvailable: false,
  },
  {
    id: 'hanh-la',
    name: { vi: 'Hành lá', en: 'Scallion' },
    aliases: ['hanh', 'green onion'],
    defaultAvailable: false,
  },
  {
    id: 'toi',
    name: { vi: 'Tỏi băm', en: 'Minced garlic' },
    aliases: ['garlic'],
    defaultAvailable: false,
  },
  {
    id: 'tieu',
    name: { vi: 'Tiêu xay', en: 'Ground pepper' },
    aliases: ['pepper'],
    defaultAvailable: false,
  },
];

const UNITS = [
  { id: 'qua', name: { vi: 'quả', en: 'pcs' } },
  { id: 'thia', name: { vi: 'thìa', en: 'tbsp' } },
  { id: 'thia-ca-phe', name: { vi: 'thìa cà phê', en: 'tsp' } },
  { id: 'nhanh', name: { vi: 'nhánh', en: 'sprig' } },
  { id: 'mieng', name: { vi: 'miếng', en: 'block' } },
  { id: 'tep', name: { vi: 'tép', en: 'clove' } },
];

const CUISINES = [
  { id: 'viet', name: { vi: 'Món Việt', en: 'Vietnamese' } },
  { id: 'nhat', name: { vi: 'Món Nhật', en: 'Japanese' } },
  { id: 'han', name: { vi: 'Món Hàn', en: 'Korean' } },
];

const byId = new Map(INGREDIENTS.map((item) => [item.id, { id: item.id, name: item.name }]));
const unitById = new Map(UNITS.map((item) => [item.id, item]));
const cuisineById = new Map(CUISINES.map((item) => [item.id, item]));

const RECIPES = [
  {
    id: 'canh-ca-chua-trung',
    title: 'Canh cà chua trứng',
    language: 'vi',
    servings: 2,
    cuisine: cuisineById.get('viet'),
    ingredients: [
      { position: 1, ingredient: byId.get('trung-ga'), amountText: '2', unit: unitById.get('qua'), role: 'main', optional: false },
      { position: 2, ingredient: byId.get('ca-chua'), amountText: '2', unit: unitById.get('qua'), role: 'main', optional: false },
      { position: 3, ingredient: byId.get('dau-an'), amountText: '1', unit: unitById.get('thia'), role: 'secondary', optional: false },
      { position: 4, ingredient: byId.get('nuoc-mam'), amountText: '1', unit: unitById.get('thia'), role: 'secondary', optional: false },
      { position: 5, ingredient: byId.get('muoi'), amountText: '1/2', unit: unitById.get('thia-ca-phe'), role: 'secondary', optional: false },
      { position: 6, ingredient: byId.get('hanh-la'), amountText: '1', unit: unitById.get('nhanh'), role: 'secondary', optional: true },
    ],
    steps: [
      { position: 1, content: 'Rửa sạch cà chua, bổ múi cau vừa ăn và đánh tan trứng gà với chút muối.' },
      { position: 2, content: 'Phi thơm đầu hành với dầu ăn, xào mềm cà chua rồi thêm khoảng 600ml nước đun sôi.' },
      { position: 3, content: 'Rót từ từ trứng đã đánh vào nồi nước sôi theo vòng tròn, nêm nước mắm rồi tắt bếp.' },
    ],
    source: {
      title: 'Bếp Gia Đình — Canh cà chua trứng',
      url: 'https://example.org/recipes/canh-ca-chua-trung',
      accessedOn: '2026-10-01',
    },
    updatedAt: '2026-11-15T10:00:00Z',
  },
  {
    id: 'trung-chien-hanh',
    title: 'Trứng chiên hành lá',
    language: 'vi',
    servings: 2,
    cuisine: cuisineById.get('viet'),
    ingredients: [
      { position: 1, ingredient: byId.get('trung-ga'), amountText: '3', unit: unitById.get('qua'), role: 'main', optional: false },
      { position: 2, ingredient: byId.get('hanh-la'), amountText: '2', unit: unitById.get('nhanh'), role: 'secondary', optional: false },
      { position: 3, ingredient: byId.get('nuoc-mam'), amountText: '1/2', unit: unitById.get('thia'), role: 'secondary', optional: false },
      { position: 4, ingredient: byId.get('dau-an'), amountText: '1', unit: unitById.get('thia'), role: 'secondary', optional: false },
    ],
    steps: [
      { position: 1, content: 'Thái nhỏ hành lá, đánh đều cùng trứng gà và nước mắm.' },
      { position: 2, content: 'Làm nóng dầu ăn trong chảo, đổ trứng vào chiên vàng đều hai mặt.' },
    ],
    source: {
      title: 'Cơm Nhà Mỗi Ngày',
      url: 'https://example.org/recipes/trung-chien-hanh',
      accessedOn: '2026-10-05',
    },
    updatedAt: '2026-11-12T08:30:00Z',
  },
  {
    id: 'dau-hu-sot-ca',
    title: 'Đậu phụ sốt cà chua',
    language: 'vi',
    servings: 2,
    cuisine: cuisineById.get('viet'),
    ingredients: [
      { position: 1, ingredient: byId.get('dau-phu'), amountText: '2', unit: unitById.get('mieng'), role: 'main', optional: false },
      { position: 2, ingredient: byId.get('ca-chua'), amountText: '2', unit: unitById.get('qua'), role: 'main', optional: false },
      { position: 3, ingredient: byId.get('toi'), amountText: '2', unit: unitById.get('tep'), role: 'secondary', optional: false },
      { position: 4, ingredient: byId.get('nuoc-mam'), amountText: '1', unit: unitById.get('thia'), role: 'secondary', optional: false },
      { position: 5, ingredient: byId.get('duong'), amountText: '1/2', unit: unitById.get('thia-ca-phe'), role: 'secondary', optional: false },
      { position: 6, ingredient: byId.get('dau-an'), amountText: '2', unit: unitById.get('thia'), role: 'secondary', optional: false },
    ],
    steps: [
      { position: 1, content: 'Cắt đậu phụ miếng vuông, rán vàng các mặt rồi vớt ra đĩa.' },
      { position: 2, content: 'Xào cà chua với tỏi băm, nêm nước mắm và đường rồi om đậu 5 phút.' },
    ],
    source: {
      title: 'Bếp Nhà Xanh',
      url: 'https://example.org/recipes/dau-hu-sot-ca',
      accessedOn: '2026-10-10',
    },
    updatedAt: '2026-11-10T09:15:00Z',
  },
];

let faultMode = 'normal';
const recordedViews = [];

function normalizeSearchText(input) {
  return String(input ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

function groupForMissingCount(count) {
  if (count === 0) return { group: 0, groupLabel: 'Nấu được ngay' };
  if (count <= 2) return { group: 1, groupLabel: 'Thiếu 1–2 nguyên liệu' };
  if (count <= 5) return { group: 2, groupLabel: 'Thiếu 3–5 nguyên liệu' };
  return { group: 3, groupLabel: 'Thiếu ≥6 nguyên liệu' };
}

function computeMatches(body) {
  const availableSet = Array.isArray(body?.available) ? new Set(body.available) : null;
  const cuisineFilter = typeof body?.cuisineId === 'string' && body.cuisineId.trim() ? body.cuisineId.trim() : null;
  const qNorm = normalizeSearchText(body?.q ?? '');
  const limit = typeof body?.limit === 'number' && body.limit > 0 ? body.limit : 50;

  const filtered = RECIPES.filter((recipe) => {
    if (cuisineFilter && recipe.cuisine?.id !== cuisineFilter) return false;
    if (qNorm && !normalizeSearchText(recipe.title).includes(qNorm)) return false;
    return true;
  });

  const matched = filtered.map((recipe) => {
    if (!availableSet) {
      return {
        id: recipe.id,
        title: recipe.title,
        language: recipe.language,
        cuisine: recipe.cuisine,
        group: null,
        groupLabel: null,
        missingMain: [],
        missingSecondary: [],
        missingTotal: null,
      };
    }
    const missingMain = [];
    const missingSecondary = [];
    const seen = new Set();
    for (const line of recipe.ingredients) {
      if (line.optional) continue;
      const ingId = line.ingredient.id;
      if (seen.has(ingId) || availableSet.has(ingId)) continue;
      seen.add(ingId);
      const ref = { id: ingId, name: line.ingredient.name };
      if (line.role === 'main') missingMain.push(ref);
      else missingSecondary.push(ref);
    }
    const missingTotal = missingMain.length + missingSecondary.length;
    const { group, groupLabel } = groupForMissingCount(missingTotal);
    return {
      id: recipe.id,
      title: recipe.title,
      language: recipe.language,
      cuisine: recipe.cuisine,
      group,
      groupLabel,
      missingMain,
      missingSecondary,
      missingTotal,
    };
  });

  if (availableSet) {
    matched.sort((a, b) => (a.missingTotal ?? 0) - (b.missingTotal ?? 0) || a.title.localeCompare(b.title));
  }

  return {
    results: matched.slice(0, limit),
    ignoredIds: [],
    quantityNotice: Boolean(availableSet),
  };
}

function sendJson(res, status, data, contentType = 'application/json; charset=utf-8') {
  res.writeHead(status, {
    'Content-Type': contentType,
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      try {
        resolve(chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function consumeOneShot(expected) {
  if (faultMode === `${expected}-once`) {
    faultMode = 'normal';
    return true;
  }
  return faultMode === expected;
}

const apiServer = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${HOST}:${API_PORT}`);
  const method = req.method ?? 'GET';

  if (method === 'GET' && url.pathname === '/health') {
    return sendJson(res, 200, { ok: true, mode: faultMode });
  }

  if (method === 'POST' && url.pathname === '/__e2e/mode') {
    const body = await readJsonBody(req);
    faultMode = typeof body?.mode === 'string' ? body.mode : 'normal';
    return sendJson(res, 200, { mode: faultMode });
  }

  if (method === 'GET' && url.pathname === '/__e2e/views') {
    return sendJson(res, 200, { views: recordedViews });
  }

  if (method === 'DELETE' && url.pathname === '/__e2e/views') {
    recordedViews.length = 0;
    return sendJson(res, 200, { views: recordedViews });
  }

  if (method === 'GET' && url.pathname === '/api/auth/csrf') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Set-Cookie': 'XSRF-TOKEN=e2e-csrf-token; Path=/; SameSite=Lax',
    });
    res.end(JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 'e2e-csrf-token' }));
    return;
  }

  if (method === 'GET' && url.pathname === '/api/public/catalog') {
    if (consumeOneShot('catalog-503')) {
      return sendJson(
        res,
        503,
        { status: 503, code: 'UNAVAILABLE', detail: 'Mock catalog unavailable' },
        'application/problem+json; charset=utf-8',
      );
    }
    return sendJson(res, 200, {
      ingredients: INGREDIENTS,
      units: UNITS,
      cuisines: CUISINES,
    });
  }

  if (method === 'POST' && url.pathname === '/api/public/recipes/match') {
    const body = await readJsonBody(req);
    if (consumeOneShot('match-503') || body?.q === '__force_error__') {
      return sendJson(
        res,
        503,
        { status: 503, code: 'UNAVAILABLE', detail: 'Mock match unavailable' },
        'application/problem+json; charset=utf-8',
      );
    }
    return sendJson(res, 200, computeMatches(body));
  }

  if (method === 'GET' && url.pathname.startsWith('/api/public/recipes/')) {
    const id = decodeURIComponent(url.pathname.slice('/api/public/recipes/'.length));
    if (consumeOneShot('detail-503')) {
      return sendJson(
        res,
        503,
        { status: 503, code: 'UNAVAILABLE', detail: 'Mock detail unavailable' },
        'application/problem+json; charset=utf-8',
      );
    }
    const recipe = RECIPES.find((item) => item.id === id);
    if (!recipe) {
      return sendJson(
        res,
        404,
        { status: 404, code: 'NOT_FOUND', detail: 'Recipe not found' },
        'application/problem+json; charset=utf-8',
      );
    }
    return sendJson(res, 200, recipe);
  }

  if (method === 'POST' && url.pathname === '/api/public/events/view') {
    const body = await readJsonBody(req);
    recordedViews.push({
      recipeId: body?.recipeId ?? null,
      sessionId: body?.sessionId ?? null,
      at: new Date().toISOString(),
    });
    res.writeHead(204);
    res.end();
    return;
  }

  return sendJson(
    res,
    404,
    { status: 404, code: 'NOT_FOUND', detail: `Unhandled path: ${method} ${url.pathname}` },
    'application/problem+json; charset=utf-8',
  );
});

apiServer.listen(API_PORT, HOST, () => {
  const nextBin = path.join(webRoot, 'node_modules', 'next', 'dist', 'bin', 'next');
  const nextProc = spawn(
    process.execPath,
    [nextBin, 'start', '-H', HOST, '-p', String(WEB_PORT)],
    {
      cwd: webRoot,
      stdio: 'inherit',
      env: {
        ...process.env,
        API_BASE_URL: `http://${HOST}:${API_PORT}`,
        NEXT_PUBLIC_SITE_URL: `http://${HOST}:${WEB_PORT}`,
      },
    },
  );

  const shutdown = (signal) => {
    nextProc.kill(signal);
    apiServer.close(() => process.exit(0));
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  nextProc.on('exit', (code) => {
    apiServer.close(() => process.exit(code ?? 0));
  });
});
