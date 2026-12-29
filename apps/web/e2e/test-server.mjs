#!/usr/bin/env node
/**
 * Deterministic in-memory mock backend + production Next.js server runner for Playwright E2E.
 * Never reads local data/*.json files and never runs against production credentials or DBs.
 */

import { spawn } from 'node:child_process';
import http from 'node:http';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, '..');

const API_PORT = Number(process.env.E2E_API_PORT ?? 18080);
const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 3100);
const HOST = '127.0.0.1';

const BASE_INGREDIENTS = [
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

const BASE_UNITS = [
  { id: 'qua', name: { vi: 'quả', en: 'pcs' } },
  { id: 'thia', name: { vi: 'thìa', en: 'tbsp' } },
  { id: 'thia-ca-phe', name: { vi: 'thìa cà phê', en: 'tsp' } },
  { id: 'nhanh', name: { vi: 'nhánh', en: 'sprig' } },
  { id: 'mieng', name: { vi: 'miếng', en: 'block' } },
  { id: 'tep', name: { vi: 'tép', en: 'clove' } },
];

let INGREDIENTS = BASE_INGREDIENTS.map((item) => ({ ...item, name: { ...item.name }, aliases: [...item.aliases] }));
let UNITS = BASE_UNITS.map((item) => ({ ...item, name: { ...item.name } }));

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
const publicCookieLeaks = [];
let policyNextVersionId = 1;
let policyState = createEmptyPolicyState();

// MOCK in-memory member auth state for Playwright UI E2E only (real Spring/Postgres/Mailpit stack is verified separately).
let memberNextId = 1;
let memberTokenSeq = 1;
const memberAccounts = new Map();
const memberTokens = new Map();
const memberSessions = new Map();
const memberOutbox = [];

let postNextId = 1;
let postClockMs = Date.UTC(2026, 11, 23, 8, 0, 0);
let mockFeedDefaultSize = 20;
const mockReports = new Map();
const mockReportDecisions = [];
const mockPosts = new Map();
const mockFollowEdges = new Set();

let suggestionNextId = 1;
let suggestionClockMs = Date.UTC(2026, 11, 28, 8, 0, 0);
const mockSuggestions = new Map();
const ingredientVersions = new Map(BASE_INGREDIENTS.map((i) => [i.id, 0]));
const unitVersions = new Map(BASE_UNITS.map((u) => [u.id, 0]));

let qtySuggestionNextId = 1;
let qtySuggestionClockMs = Date.UTC(2026, 11, 29, 8, 0, 0);
const mockQuantitySuggestions = new Map();

function resetMockQuantitySuggestions() {
  qtySuggestionNextId = 1;
  qtySuggestionClockMs = Date.UTC(2026, 11, 29, 8, 0, 0);
  mockQuantitySuggestions.clear();
}

function toQuantityCatalogRef(item) {
  return item ? { id: item.id, nameVi: item.name.vi, nameEn: item.name.en } : null;
}

function toMockMyQuantityDto(row, viewerMemberId) {
  const post = mockPosts.get(row.postId);
  const postAvailable = Boolean(
    post &&
      post.status === 'published' &&
      (post.visibility === 'public' ||
        post.authorMemberId === viewerMemberId ||
        (post.visibility === 'friends' && isMutualFriends(viewerMemberId, post.authorMemberId))),
  );
  const recipeTitle = postAvailable && post?.recipe && !post.recipeWithdrawn ? post.recipe.title : null;
  const ing = INGREDIENTS.find((i) => i.id === row.ingredientId) ?? { id: row.ingredientId, name: { vi: row.ingredientId, en: row.ingredientId } };
  const baseUnit = row.baseUnitId ? UNITS.find((u) => u.id === row.baseUnitId) : null;
  const propUnit = row.proposedUnitId ? UNITS.find((u) => u.id === row.proposedUnitId) : null;
  return {
    id: row.id,
    postId: row.postId,
    recipeTitle,
    ingredient: toQuantityCatalogRef(ing),
    base: { amountText: row.baseAmountText, unit: toQuantityCatalogRef(baseUnit), servings: row.baseServings },
    proposed: { amountText: row.proposedAmountText, unit: toQuantityCatalogRef(propUnit) },
    status: row.status,
    decisionNote: row.status === 'rejected' ? row.decisionNote : null,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
    postAvailable,
  };
}

function isQuantityRowApplicable(post, row) {
  if (!post || post.status === 'deleted' || !post.recipe || post.recipeWithdrawn) return false;
  if (post.recipe.id !== row.recipeId || post.recipe.servings !== row.baseServings) return false;
  const line = post.recipe.ingredients.find((l) => l.position === row.linePosition);
  if (!line) return false;
  return (
    line.ingredient.id === row.ingredientId &&
    line.amountText === row.baseAmountText &&
    (line.unit?.id ?? null) === row.baseUnitId
  );
}

function buildQuantityCurrentTarget(post, position) {
  if (!post || !post.recipe || post.recipeWithdrawn) return null;
  const line = post.recipe.ingredients.find((l) => l.position === position);
  if (!line) return null;
  return {
    position: line.position,
    ingredient: toQuantityCatalogRef(line.ingredient),
    amountText: line.amountText,
    unit: toQuantityCatalogRef(line.unit),
    servings: post.recipe.servings,
  };
}

function toMockIncomingQuantityDto(row) {
  const post = mockPosts.get(row.postId);
  const postHidden = Boolean(post && post.status === 'hidden');
  const recipeTitle = !postHidden && post?.recipe && !post.recipeWithdrawn ? post.recipe.title : null;
  const ing = INGREDIENTS.find((i) => i.id === row.ingredientId) ?? { id: row.ingredientId, name: { vi: row.ingredientId, en: row.ingredientId } };
  const baseUnit = row.baseUnitId ? UNITS.find((u) => u.id === row.baseUnitId) : null;
  const propUnit = row.proposedUnitId ? UNITS.find((u) => u.id === row.proposedUnitId) : null;
  const acc = row.submitterMemberId ? findAccountById(row.submitterMemberId) : null;
  return {
    id: row.id,
    postId: row.postId,
    postHidden,
    recipeTitle,
    linePosition: row.linePosition,
    ingredient: toQuantityCatalogRef(ing),
    base: { amountText: row.baseAmountText, unit: toQuantityCatalogRef(baseUnit), servings: row.baseServings },
    proposed: { amountText: row.proposedAmountText, unit: toQuantityCatalogRef(propUnit) },
    status: row.status,
    decisionNote: row.status === 'rejected' ? row.decisionNote : null,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
    submitter: { id: row.submitterMemberId, displayName: acc ? acc.displayName : null },
  };
}

function resetMockSuggestions() {
  suggestionNextId = 1;
  suggestionClockMs = Date.UTC(2026, 11, 28, 8, 0, 0);
  mockSuggestions.clear();
  INGREDIENTS = BASE_INGREDIENTS.map((item) => ({ ...item, name: { ...item.name }, aliases: [...item.aliases] }));
  UNITS = BASE_UNITS.map((item) => ({ ...item, name: { ...item.name } }));
  ingredientVersions.clear();
  for (const i of BASE_INGREDIENTS) ingredientVersions.set(i.id, 0);
  unitVersions.clear();
  for (const u of BASE_UNITS) unitVersions.set(u.id, 0);
}

function normSuggestionKey(s) {
  return String(s ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase();
}

function cleanSuggestionName(raw, maxLen) {
  if (raw === null || raw === undefined) return { error: 'EMPTY_VALUE' };
  if (typeof raw !== 'string') return { error: 'INVALID_PARAMETER' };
  const collapsed = raw.normalize('NFC').trim().replace(/\s+/gu, ' ');
  if (!collapsed) return { error: 'EMPTY_VALUE' };
  if (Array.from(collapsed).length > maxLen) return { error: 'TOO_LONG' };
  return { value: collapsed };
}

function findCollidingIngredientId(nameVi, nameEn) {
  const nVi = normSuggestionKey(nameVi);
  const nEn = normSuggestionKey(nameEn);
  for (const ing of INGREDIENTS) {
    if (normSuggestionKey(ing.name.vi) === nVi || normSuggestionKey(ing.name.en) === nVi ||
        normSuggestionKey(ing.name.vi) === nEn || normSuggestionKey(ing.name.en) === nEn) {
      return ing.id;
    }
    for (const a of ing.aliases ?? []) {
      if (normSuggestionKey(a) === nVi || normSuggestionKey(a) === nEn) return ing.id;
    }
  }
  return null;
}

function suggestionTargetSnapshot(kind, targetId) {
  if (!targetId) return null;
  if (kind === 'rename_ingredient') {
    const ing = INGREDIENTS.find((i) => i.id === targetId);
    return ing ? { id: ing.id, nameVi: ing.name.vi, nameEn: ing.name.en, version: ingredientVersions.get(ing.id) ?? 0 } : null;
  }
  if (kind === 'rename_unit') {
    const u = UNITS.find((item) => item.id === targetId);
    return u ? { id: u.id, nameVi: u.name.vi, nameEn: u.name.en, version: unitVersions.get(u.id) ?? 0 } : null;
  }
  return null;
}

function countSuggestionDuplicates(row) {
  let count = 0;
  for (const x of mockSuggestions.values()) {
    if (x.status !== 'open' || x.kind !== row.kind || x.targetId !== row.targetId || x.lang !== row.lang) continue;
    if (normSuggestionKey(x.proposedValue) !== normSuggestionKey(row.proposedValue)) continue;
    if (row.kind === 'new_ingredient' && normSuggestionKey(x.proposedValueEn) !== normSuggestionKey(row.proposedValueEn)) continue;
    count += 1;
  }
  return count;
}

function toMockMemberSuggestionDto(row) {
  return {
    id: row.id,
    kind: row.kind,
    targetId: row.targetId,
    lang: row.lang,
    proposedValue: row.proposedValue,
    proposedValueEn: row.proposedValueEn,
    status: row.status,
    decisionNote: row.status === 'rejected' ? row.decisionNote : null,
    resolvedAt: row.resolvedAt,
    createdAt: row.createdAt,
    approvedValue: row.status === 'accepted' ? row.approvedValue : null,
  };
}

function toMockAdminSuggestionDto(row) {
  const acc = row.submitterMemberId ? findAccountById(row.submitterMemberId) : null;
  return {
    id: row.id,
    kind: row.kind,
    targetId: row.targetId,
    lang: row.lang,
    proposedValue: row.proposedValue,
    proposedValueEn: row.proposedValueEn,
    baseValue: row.baseValue,
    baseVersion: row.baseVersion,
    status: row.status,
    decisionNote: row.decisionNote,
    approvedValue: row.approvedValue,
    resolvedAt: row.resolvedAt,
    createdAt: row.createdAt,
    duplicateOpenCount: countSuggestionDuplicates(row),
    submitter: { id: row.submitterMemberId, displayName: acc ? acc.displayName : 'tài khoản đã xóa' },
  };
}

function resetMockPosts() {
  postNextId = 1;
  postClockMs = Date.UTC(2026, 11, 23, 8, 0, 0);
  mockFeedDefaultSize = 20;
  mockPosts.clear();
  mockReports.clear();
  mockReportDecisions.length = 0;
  mockFollowEdges.clear();
}

function resetMockMembers() {
  memberNextId = 1;
  memberTokenSeq = 1;
  memberAccounts.clear();
  memberTokens.clear();
  memberSessions.clear();
  memberOutbox.length = 0;
  resetMockPosts();
  resetMockSuggestions();
  resetMockQuantitySuggestions();
}

function isMutualFriends(idA, idB) {
  return (
    idA !== idB &&
    mockFollowEdges.has(`${idA}:${idB}`) &&
    mockFollowEdges.has(`${idB}:${idA}`)
  );
}

function findAccountById(memberId) {
  for (const acc of memberAccounts.values()) {
    if (acc.id === memberId) return acc;
  }
  return null;
}

function hasPublicPublishedPost(memberId) {
  for (const post of mockPosts.values()) {
    if (post.authorMemberId === memberId && post.status === 'published' && post.visibility === 'public') {
      return true;
    }
  }
  return false;
}

function countPublicPublishedPosts(memberId) {
  let count = 0;
  for (const post of mockPosts.values()) {
    if (post.authorMemberId === memberId && post.status === 'published' && post.visibility === 'public') {
      count += 1;
    }
  }
  return count;
}

function buildExcerpt(body) {
  const chars = Array.from(String(body ?? ''));
  return chars.length <= 280 ? chars.join('') : chars.slice(0, 280).join('');
}

function toMockFeedRecipe(recipe, withdrawn) {
  if (!recipe || withdrawn) return null;
  return {
    id: recipe.id,
    title: recipe.title,
    cuisine: recipe.cuisine ?? { id: 'viet', name: { vi: 'Món Việt', en: 'Vietnamese' } },
  };
}

function mockReactionSummary(post) {
  const counts = { like: 0, love: 0, yum: 0, wow: 0 };
  for (const kind of post.reactions?.values() ?? []) counts[kind]++;
  return { counts, total: post.reactions?.size ?? 0 };
}

function toMockPublicFeedItem(post) {
  const recipe = toMockFeedRecipe(post.recipe, post.recipeWithdrawn);
  return {
    postId: post.id,
    commentCount: post.status === 'published' ? post.comments?.filter(c => c.status === 'visible').length ?? 0 : 0,
    reactions: post.status === 'hidden' ? null : mockReactionSummary(post),
    author: { id: post.authorMemberId, displayName: post.authorDisplayName },
    excerpt: buildExcerpt(post.body),
    createdAt: post.createdAt,
    hasRecipe: recipe !== null,
    recipe,
    video: post.video ? { provider: post.video.provider } : null,
  };
}

function toMockMemberFeedItem(post) {
  const isHidden = post.status === 'hidden';
  const recipe = isHidden ? null : toMockFeedRecipe(post.recipe, post.recipeWithdrawn);
  return {
    postId: post.id,
    commentCount: post.status === 'published' ? post.comments?.filter(c => c.status === 'visible').length ?? 0 : 0,
    reactions: post.status === 'hidden' ? null : mockReactionSummary(post),
    author: { id: post.authorMemberId, displayName: post.authorDisplayName },
    excerpt: isHidden ? null : buildExcerpt(post.body),
    visibility: post.visibility,
    status: post.status,
    hiddenNotice: isHidden ? 'Bài viết đã bị ẩn.' : null,
    createdAt: post.createdAt,
    hasRecipe: !isHidden && recipe !== null,
    recipe,
    video: isHidden || !post.video ? null : { provider: post.video.provider },
  };
}

function paginateMockFeed(postsList, url, mapper) {
  const sorted = [...postsList].sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? -1 : 1;
    return b.id - a.id;
  });
  const sizeParam = url.searchParams.get('size');
  const size = sizeParam
    ? Math.min(50, Math.max(1, Number.parseInt(sizeParam, 10) || mockFeedDefaultSize))
    : mockFeedDefaultSize;
  const rawCursor = url.searchParams.get('cursor');
  let startIdx = 0;
  if (rawCursor) {
    let cursorId = null;
    try {
      const decoded = Buffer.from(rawCursor, 'base64url').toString('utf8');
      const parts = decoded.split(':');
      cursorId = Number.parseInt(parts[1] ?? '', 10);
    } catch {
      cursorId = null;
    }
    const foundIdx = cursorId ? sorted.findIndex((p) => p.id === cursorId) : -1;
    startIdx = foundIdx >= 0 ? foundIdx + 1 : sorted.length;
  }
  const slice = sorted.slice(startIdx, startIdx + size);
  const hasMore = startIdx + size < sorted.length;
  const last = slice[slice.length - 1];
  const nextCursor =
    hasMore && last
      ? Buffer.from(`${Date.parse(last.createdAt)}:${last.id}`, 'utf8').toString('base64url')
      : null;
  return {
    items: slice.map(mapper),
    nextCursor,
    hasMore,
  };
}

function buildMockRecipeDetail(recipeInput, existingId, nowIso) {
  if (!recipeInput) return null;
  const recipeId = existingId || `community-${Math.random().toString(36).slice(2, 10)}`;
  return {
    id: recipeId,
    title: String(recipeInput.title ?? '').trim(),
    language: recipeInput.language === 'en' ? 'en' : 'vi',
    servings: Number(recipeInput.servings),
    cuisine: cuisineById.get(recipeInput.cuisineId) ?? null,
    ingredients: (recipeInput.ingredients ?? []).map((line, idx) => ({
      position: idx,
      ingredient: byId.get(line.ingredientId) ?? { id: line.ingredientId, name: { vi: line.ingredientId, en: line.ingredientId } },
      amountText: String(line.amountText ?? ''),
      unit: line.unitId ? unitById.get(line.unitId) ?? null : null,
      role: line.role === 'secondary' ? 'secondary' : 'main',
      optional: Boolean(line.optional),
    })),
    steps: (recipeInput.steps ?? []).map((content, idx) => ({
      position: idx,
      content: String(content ?? ''),
    })),
    source: null,
    updatedAt: nowIso,
  };
}

function validateMockPostInput(bodyInput, requireVersion, expectedVersion) {
  const errors = [];
  if (requireVersion) {
    if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion) || expectedVersion < 0) {
      errors.push({ field: 'version', code: 'REQUIRED', message: 'Thiếu version' });
    }
  }
  const rawBody = typeof bodyInput?.body === 'string' ? bodyInput.body.normalize('NFC').trim() : '';
  if (!rawBody) {
    errors.push({ field: 'body', code: 'REQUIRED', message: 'Nội dung bài viết không được để trống' });
  } else if (Array.from(rawBody).length > 5000) {
    errors.push({ field: 'body', code: 'TOO_LONG', message: 'Nội dung bài viết vượt quá 5000 ký tự' });
  }
  const vis = bodyInput?.visibility;
  if (vis !== 'public' && vis !== 'friends' && vis !== 'private') {
    errors.push({ field: 'visibility', code: 'INVALID_PARAMETER', message: 'Quyền hiển thị phải là public, friends hoặc private' });
  }
  const rec = bodyInput?.recipe;
  if (rec !== null && rec !== undefined) {
    if (!String(rec.title ?? '').trim()) {
      errors.push({ field: 'recipe.title', code: 'REQUIRED', message: 'Tên món không được để trống' });
    }
    if (!rec.cuisineId || !cuisineById.has(rec.cuisineId)) {
      errors.push({ field: 'recipe.cuisineId', code: 'UNKNOWN_CUISINE', message: 'Nhóm ẩm thực không tồn tại' });
    }
    if (typeof rec.servings !== 'number' || !Number.isInteger(rec.servings) || rec.servings <= 0) {
      errors.push({ field: 'recipe.servings', code: 'INVALID_SERVINGS', message: 'Khẩu phần phải là số nguyên dương' });
    }
    if (!Array.isArray(rec.ingredients) || rec.ingredients.length === 0) {
      errors.push({ field: 'recipe.ingredients', code: 'REQUIRED', message: 'Công thức phải có ít nhất 1 dòng nguyên liệu' });
    } else {
      rec.ingredients.forEach((line, idx) => {
        if (!line?.ingredientId || !byId.has(line.ingredientId)) {
          errors.push({ field: `recipe.ingredients[${idx}].ingredientId`, code: 'UNKNOWN_INGREDIENT', message: 'Nguyên liệu không tồn tại' });
        }
        if (!String(line?.amountText ?? '').trim()) {
          errors.push({ field: `recipe.ingredients[${idx}].amountText`, code: 'REQUIRED', message: 'Lượng nguyên liệu không được để trống' });
        }
      });
    }
    if (!Array.isArray(rec.steps) || rec.steps.length === 0) {
      errors.push({ field: 'recipe.steps', code: 'REQUIRED', message: 'Công thức phải có ít nhất 1 bước' });
    } else {
      rec.steps.forEach((s, idx) => {
        if (!String(s ?? '').trim()) {
          errors.push({ field: `recipe.steps[${idx}]`, code: 'REQUIRED', message: 'Bước thực hiện không được để trống' });
        }
      });
    }
  }
  return errors;
}

const MOCK_YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const MOCK_TIKTOK_HOSTS = new Set(['tiktok.com', 'www.tiktok.com']);

function parseMockVideoUrl(rawInput) {
  if (typeof rawInput !== 'string' || !rawInput || /[\u0000-\u0020\u007F\\]/.test(rawInput)) {
    return null;
  }
  if (Array.from(rawInput).length > 500) return null;
  let u;
  try {
    u = new URL(rawInput);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const host = u.hostname.toLowerCase();
  if (u.port && u.port !== '443') return null;
  if (host.split('.').some((label) => label.startsWith('xn--'))) return null;
  const segs = u.pathname.replace(/\/$/, '').split('/').filter(Boolean);
  if (MOCK_YOUTUBE_HOSTS.has(host)) {
    if (segs.length === 1 && segs[0] === 'watch') {
      const vs = u.searchParams.getAll('v');
      if (vs.length !== 1 || !/^[A-Za-z0-9_-]{11}$/.test(vs[0])) return null;
      return {
        provider: 'youtube',
        videoId: vs[0],
        sourceUrl: `https://www.youtube.com/watch?v=${vs[0]}`,
        embeddable: true,
      };
    }
    if (segs.length === 2 && (segs[0] === 'shorts' || segs[0] === 'embed') && /^[A-Za-z0-9_-]{11}$/.test(segs[1])) {
      return {
        provider: 'youtube',
        videoId: segs[1],
        sourceUrl: `https://www.youtube.com/watch?v=${segs[1]}`,
        embeddable: true,
      };
    }
    return null;
  }
  if (host === 'youtu.be' && segs.length === 1 && /^[A-Za-z0-9_-]{11}$/.test(segs[0])) {
    return {
      provider: 'youtube',
      videoId: segs[0],
      sourceUrl: `https://www.youtube.com/watch?v=${segs[0]}`,
      embeddable: true,
    };
  }
  if (MOCK_TIKTOK_HOSTS.has(host) && segs.length === 3 && segs[1] === 'video' && /^@[A-Za-z0-9_.]{1,64}$/.test(segs[0]) && /^[0-9]{1,25}$/.test(segs[2])) {
    return {
      provider: 'tiktok',
      videoId: segs[2],
      sourceUrl: `https://www.tiktok.com/${segs[0]}/video/${segs[2]}`,
      embeddable: true,
    };
  }
  if (host === 'vm.tiktok.com' && segs.length === 1 && /^[A-Za-z0-9_-]{4,32}$/.test(segs[0])) {
    return {
      provider: 'tiktok',
      videoId: null,
      sourceUrl: `https://vm.tiktok.com/${segs[0]}`,
      embeddable: false,
    };
  }
  return null;
}

function validateMockVideoInput(bodyInput, errors, isUpdate) {
  if (isUpdate && bodyInput?.removeVideo && bodyInput?.video) {
    errors.push({ field: 'removeVideo', code: 'INVALID_PARAMETER', message: 'removeVideo conflict' });
    return null;
  }
  if (bodyInput?.video === undefined || bodyInput?.video === null) {
    return null;
  }
  const parsed = parseMockVideoUrl(bodyInput.video?.url);
  if (!parsed) {
    errors.push({ field: 'video.url', code: 'INVALID_PARAMETER', message: 'Chỉ hỗ trợ link video YouTube hoặc TikTok hợp lệ qua HTTPS' });
    return null;
  }
  return parsed;
}

function toMockMemberPostDto(post, viewerMemberId) {
  const isAuthor = post.authorMemberId === viewerMemberId;
  const isHidden = post.status === 'hidden';
  return {
    id: post.id,
    isAuthor,
    authorId: post.authorMemberId,
    authorDisplayName: post.authorDisplayName,
    body: isHidden ? null : post.body,
    visibility: post.visibility,
    status: post.status,
    hiddenNotice: isHidden ? 'Bài viết đã bị ẩn.' : null,
    recipe: isHidden || post.recipeWithdrawn ? null : post.recipe,
    video: isHidden ? null : (post.video ?? null),
    version: isAuthor ? post.version : null,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
    commentCount: post.status === 'published' ? post.comments?.filter(c => c.status === 'visible').length ?? 0 : 0,
  };
}

function toMockPublicPostDto(post) {
  return {
    id: post.id,
    authorId: post.authorMemberId,
    authorDisplayName: post.authorDisplayName,
    body: post.body,
    visibility: 'public',
    recipe: post.recipeWithdrawn ? null : post.recipe,
    video: post.video ?? null,
    createdAt: post.createdAt,
    updatedAt: post.updatedAt,
    commentCount: post.status === 'published' ? post.comments?.filter(c => c.status === 'visible').length ?? 0 : 0,
  };
}

function readCookieValue(cookieHeader, targetName) {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    if (part.slice(0, eq).trim() === targetName) {
      return part.slice(eq + 1).trim();
    }
  }
  return null;
}

function requireMockMemberCsrf(req, res) {
  if (req.headers['x-member-xsrf-token'] !== 'e2e-member-csrf') {
    sendJson(
      res,
      403,
      { status: 403, code: 'FORBIDDEN', detail: 'Invalid member CSRF token' },
      'application/problem+json; charset=utf-8',
    );
    return false;
  }
  return true;
}

function getAuthenticatedMockMember(req) {
  const sid = readCookieValue(req.headers.cookie, 'WTC_MEMBER_SESSION');
  if (!sid) return null;
  const email = memberSessions.get(sid);
  if (!email) return null;
  const acc = memberAccounts.get(email);
  if (!acc || !acc.verified) return null;
  return { sid, acc };
}

function createEmptyPolicyState() {
  return {
    terms: { pageVersion: 0, versions: [] },
    privacy: { pageVersion: 0, versions: [] },
  };
}

function getPolicyLatestByStatus(type, status) {
  return policyState[type]?.versions.find((v) => v.status === status) ?? null;
}

function buildAdminPolicyDetail(type) {
  const page = policyState[type];
  return {
    type,
    locale: 'vi',
    pageVersion: page.pageVersion,
    published: getPolicyLatestByStatus(type, 'published'),
    draft: getPolicyLatestByStatus(type, 'draft'),
  };
}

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

let upstreamRequests = 0;
const apiServer = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://${HOST}:${API_PORT}`);
  const method = req.method ?? 'GET';
  if (url.pathname === '/__e2e/upstream-count') return sendJson(res, 200, upstreamRequests);
  if (url.pathname.startsWith('/api/')) upstreamRequests++;
  if (url.pathname.startsWith('/api/public/') && req.headers.cookie) publicCookieLeaks.push(url.pathname);
  if (url.pathname === '/__e2e/public-cookie-leaks') {
    if (method === 'DELETE') publicCookieLeaks.length = 0;
    return sendJson(res, 200, publicCookieLeaks);
  }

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

  if (method === 'POST' && url.pathname === '/__e2e/reset-policies') {
    policyNextVersionId = 1;
    policyState = createEmptyPolicyState();
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'POST' && url.pathname === '/__e2e/reset-members') {
    resetMockMembers();
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'GET' && url.pathname === '/__e2e/member-outbox') {
    return sendJson(res, 200, { messages: memberOutbox });
  }

  if (method === 'POST' && url.pathname === '/__e2e/reset-posts') {
    resetMockPosts();
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'POST' && url.pathname === '/__e2e/feed-page-size') {
    const body = await readJsonBody(req);
    const nextSize = Number.parseInt(String(body?.size ?? '20'), 10);
    mockFeedDefaultSize = Number.isInteger(nextSize) && nextSize >= 1 && nextSize <= 50 ? nextSize : 20;
    return sendJson(res, 200, { size: mockFeedDefaultSize });
  }

  if (method === 'POST' && url.pathname === '/__e2e/seed-member') {
    const body = await readJsonBody(req);
    const email = String(body?.email ?? '').trim().toLowerCase();
    const displayName = String(body?.displayName ?? 'Member').trim();
    const password = String(body?.password ?? 'com-nha-nong-hoi-15-chars');
    const verified = body?.verified !== false;
    if (!memberAccounts.has(email)) {
      memberAccounts.set(email, {
        id: memberNextId++,
        email,
        displayName,
        password,
        verified,
        locale: body?.locale === 'en' ? 'en' : 'vi',
      });
    }
    const acc = memberAccounts.get(email);
    return sendJson(res, 200, { id: acc.id, email: acc.email, displayName: acc.displayName });
  }

  if (method === 'POST' && url.pathname === '/__e2e/seed-mutual-friends') {
    const body = await readJsonBody(req);
    const a = memberAccounts.get(String(body?.emailA ?? '').trim().toLowerCase());
    const b = memberAccounts.get(String(body?.emailB ?? '').trim().toLowerCase());
    if (!a || !b) {
      return sendJson(res, 404, { code: 'NOT_FOUND' });
    }
    if (body?.remove) {
      mockFollowEdges.delete(`${a.id}:${b.id}`);
      mockFollowEdges.delete(`${b.id}:${a.id}`);
    } else {
      mockFollowEdges.add(`${a.id}:${b.id}`);
      mockFollowEdges.add(`${b.id}:${a.id}`);
    }
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'POST' && url.pathname === '/__e2e/seed-follow') {
    const body = await readJsonBody(req);
    const follower = memberAccounts.get(String(body?.followerEmail ?? '').trim().toLowerCase());
    const followee = memberAccounts.get(String(body?.followeeEmail ?? '').trim().toLowerCase());
    if (!follower || !followee) {
      return sendJson(res, 404, { code: 'NOT_FOUND' });
    }
    if (body?.remove) {
      mockFollowEdges.delete(`${follower.id}:${followee.id}`);
    } else {
      mockFollowEdges.add(`${follower.id}:${followee.id}`);
    }
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'POST' && url.pathname === '/__e2e/seed-post') {
    const body = await readJsonBody(req);
    const acc = memberAccounts.get(String(body?.authorEmail ?? '').trim().toLowerCase());
    if (!acc) return sendJson(res, 404, { code: 'AUTHOR_NOT_FOUND' });
    postClockMs += 1000;
    const nowIso = body?.createdAt ?? new Date(postClockMs).toISOString();
    const id = postNextId++;
    const post = {
      id,
      authorMemberId: acc.id,
      authorDisplayName: acc.displayName,
      body: String(body?.body ?? ''),
      visibility: body?.visibility ?? 'public',
      status: body?.status ?? 'published',
      recipe: body?.recipe ? buildMockRecipeDetail(body.recipe, null, nowIso) : null,
      recipeWithdrawn: false,
      video: body?.video ? parseMockVideoUrl(body.video.url) ?? body.video : null,
      version: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    mockPosts.set(id, post);
    return sendJson(res, 201, toMockMemberPostDto(post, acc.id));
  }

  if (method === 'POST' && url.pathname === '/__e2e/comment-event') {
    const body = await readJsonBody(req);
    const post = mockPosts.get(Number(body.postId));
    if (!post) return sendJson(res, 404, {});
    post.comments ??= []; post.typing ??= new Map();
    if (body.resync) post.forceCommentResync = true;
    if (body.typing) post.typing.set(9999, { sent: Date.now(), name: body.typing });
    if (body.removed) { const c = post.comments.find(c => c.id === body.removed); if (c) { c.status = 'deleted'; c.updatedAt = new Date().toISOString(); } }
    if (body.body) post.comments.push({ id: Math.max(1000, ...[...mockPosts.values()].flatMap(p => p.comments?.map(c => c.id) ?? [])) + 1, author: { id: 9999, displayName: 'Second Chef' }, body: body.body, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), editedAt: null, status: 'visible' });
    return sendJson(res, 200, {});
  }

  if (method === 'POST' && url.pathname === '/__e2e/bump-post') {
    const body = await readJsonBody(req);
    const id = Number(body?.id);
    const post = mockPosts.get(id);
    if (!post) return sendJson(res, 404, { code: 'NOT_FOUND' });
    post.body = typeof body?.body === 'string' ? body.body : post.body;
    post.visibility = body?.visibility ?? post.visibility;
    post.version += 1;
    post.updatedAt = new Date(Date.now() + 60_000).toISOString();
    return sendJson(res, 200, toMockMemberPostDto(post, post.authorMemberId));
  }

  if (method === 'POST' && url.pathname === '/__e2e/reset-suggestions') {
    resetMockSuggestions();
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'POST' && url.pathname === '/__e2e/reset-quantity-suggestions') {
    resetMockQuantitySuggestions();
    return sendJson(res, 200, { ok: true });
  }

  if (method === 'POST' && url.pathname === '/__e2e/seed-quantity-suggestion') {
    const body = await readJsonBody(req);
    const post = mockPosts.get(Number(body?.postId));
    if (!post || !post.recipe) return sendJson(res, 404, { code: 'POST_NOT_FOUND' });
    const acc = body?.authorEmail ? memberAccounts.get(String(body.authorEmail).trim().toLowerCase()) : null;
    const pos = Number.isInteger(body?.linePosition) ? body.linePosition : 0;
    const line = post.recipe.ingredients.find((l) => l.position === pos) ?? post.recipe.ingredients[0];
    qtySuggestionClockMs += 1000;
    const nowIso = body?.createdAt ?? new Date(qtySuggestionClockMs).toISOString();
    const id = qtySuggestionNextId++;
    const row = {
      id,
      submitterMemberId: acc ? acc.id : (body?.submitterMemberId ?? null),
      postId: post.id,
      recipeId: post.recipe.id,
      linePosition: line.position,
      ingredientId: body?.ingredientId ?? line.ingredient.id,
      baseAmountText: body?.baseAmountText ?? line.amountText,
      baseUnitId: body?.baseUnitId !== undefined ? body.baseUnitId : (line.unit?.id ?? null),
      baseServings: body?.baseServings ?? post.recipe.servings,
      proposedAmountText: String(body?.proposedAmountText ?? '3'),
      proposedUnitId: body?.proposedUnitId !== undefined ? body.proposedUnitId : (line.unit?.id ?? null),
      status: body?.status ?? 'open',
      decisionNote: body?.decisionNote ?? null,
      createdAt: nowIso,
      resolvedAt: body?.resolvedAt ?? null,
    };
    mockQuantitySuggestions.set(id, row);
    return sendJson(res, 201, toMockIncomingQuantityDto(row));
  }

  if (method === 'POST' && url.pathname === '/__e2e/mutate-post-recipe') {
    const body = await readJsonBody(req);
    const post = mockPosts.get(Number(body?.id));
    if (!post) return sendJson(res, 404, { code: 'NOT_FOUND' });
    if (body?.status) post.status = body.status;
    if (typeof body?.recipeWithdrawn === 'boolean') post.recipeWithdrawn = body.recipeWithdrawn;
    if (post.recipe) {
      if (typeof body?.servings === 'number') post.recipe.servings = body.servings;
      if (Array.isArray(body?.ingredients)) {
        post.recipe.ingredients = body.ingredients.map((l, idx) => ({
          position: Number.isInteger(l.position) ? l.position : idx,
          ingredient: byId.get(l.ingredientId) ?? { id: l.ingredientId, name: { vi: l.ingredientId, en: l.ingredientId } },
          amountText: String(l.amountText),
          unit: l.unitId ? UNITS.find((u) => u.id === l.unitId) ?? null : null,
          role: l.role === 'secondary' ? 'secondary' : 'main',
          optional: Boolean(l.optional),
        }));
      }
    }
    post.version += 1;
    return sendJson(res, 200, toMockMemberPostDto(post, post.authorMemberId));
  }

  if (method === 'POST' && url.pathname === '/__e2e/seed-suggestion') {
    const body = await readJsonBody(req);
    const acc = body?.authorEmail ? memberAccounts.get(String(body.authorEmail).trim().toLowerCase()) : null;
    suggestionClockMs += 1000;
    const nowIso = body?.createdAt ?? new Date(suggestionClockMs).toISOString();
    const id = suggestionNextId++;
    const kind = body?.kind ?? 'new_ingredient';
    const row = {
      id,
      submitterMemberId: acc ? acc.id : (body?.submitterMemberId ?? null),
      kind,
      targetId: body?.targetId ?? null,
      lang: body?.lang ?? null,
      proposedValue: String(body?.proposedValue ?? ''),
      proposedValueEn: body?.proposedValueEn ?? null,
      baseValue: body?.baseValue ?? null,
      baseVersion: body?.baseVersion ?? null,
      status: body?.status ?? 'open',
      decisionNote: body?.decisionNote ?? null,
      approvedValue: body?.approvedValue ?? null,
      resolvedAt: body?.resolvedAt ?? null,
      createdAt: nowIso,
    };
    mockSuggestions.set(id, row);
    return sendJson(res, 201, toMockAdminSuggestionDto(row));
  }

  if (method === 'POST' && url.pathname === '/__e2e/mutate-catalog') {
    const body = await readJsonBody(req);
    const kind = body?.kind === 'unit' ? 'unit' : 'ingredient';
    const id = String(body?.id ?? '');
    if (kind === 'ingredient') {
      const idx = INGREDIENTS.findIndex((i) => i.id === id);
      if (idx < 0) return sendJson(res, 404, { code: 'NOT_FOUND' });
      if (body?.remove) {
        INGREDIENTS.splice(idx, 1);
      } else {
        if (typeof body?.nameVi === 'string') INGREDIENTS[idx].name.vi = body.nameVi;
        if (typeof body?.nameEn === 'string') INGREDIENTS[idx].name.en = body.nameEn;
        ingredientVersions.set(id, (ingredientVersions.get(id) ?? 0) + 1);
      }
      return sendJson(res, 200, { ok: true, version: ingredientVersions.get(id) ?? null });
    }
    const idx = UNITS.findIndex((u) => u.id === id);
    if (idx < 0) return sendJson(res, 404, { code: 'NOT_FOUND' });
    if (body?.remove) {
      UNITS.splice(idx, 1);
    } else {
      if (typeof body?.nameVi === 'string') UNITS[idx].name.vi = body.nameVi;
      if (typeof body?.nameEn === 'string') UNITS[idx].name.en = body.nameEn;
      unitVersions.set(id, (unitVersions.get(id) ?? 0) + 1);
    }
    return sendJson(res, 200, { ok: true, version: unitVersions.get(id) ?? null });
  }

  // MOCK /api/member/** endpoints for UI E2E (never exposes tokens in API responses).
  if (method === 'GET' && url.pathname === '/api/member/csrf') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'Set-Cookie': 'WTC_MEMBER_XSRF=e2e-member-csrf; Path=/; SameSite=Lax',
    });
    res.end(JSON.stringify({ headerName: 'X-MEMBER-XSRF-TOKEN', token: 'e2e-member-csrf' }));
    return;
  }

  if (method === 'POST' && url.pathname === '/api/member/register') {
    if (!requireMockMemberCsrf(req, res)) return;
    if (consumeOneShot('member-503')) {
      return sendJson(
        res,
        503,
        { status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Mock member service unavailable' },
        'application/problem+json; charset=utf-8',
      );
    }
    if (consumeOneShot('member-429')) {
      res.writeHead(429, {
        'Content-Type': 'application/problem+json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': '30',
      });
      res.end(JSON.stringify({ status: 429, code: 'TOO_MANY_REQUESTS', detail: 'Rate limit' }));
      return;
    }
    const body = await readJsonBody(req);
    if ('password' in body) {
      return sendJson(
        res,
        400,
        { status: 400, code: 'BAD_REQUEST', detail: 'Unknown field password' },
        'application/problem+json; charset=utf-8',
      );
    }
    const email = String(body?.email ?? '').trim().toLowerCase();
    const displayName = String(body?.displayName ?? '')
      .normalize('NFC')
      .trim()
      .replace(/\s+/g, ' ')
      .toLowerCase();
    const locale = body?.locale === 'en' ? 'en' : 'vi';
    if (!email || !displayName) {
      return sendJson(
        res,
        400,
        { status: 400, code: 'VALIDATION_FAILED', detail: 'Invalid register fields' },
        'application/problem+json; charset=utf-8',
      );
    }
    const existing = memberAccounts.get(email);
    if (!existing || !existing.verified) {
      if (!existing) {
        memberAccounts.set(email, {
          id: memberNextId++,
          email,
          displayName,
          password: null,
          verified: false,
          locale,
        });
      }
      const token = `e2e_verify_tok_${memberTokenSeq++}_mock`;
      memberTokens.set(token, { email, purpose: 'verify', used: false });
      memberOutbox.push({ kind: 'verify', email, locale, token });
    }
    return sendJson(res, 202, { messageCode: 'MEMBER_VERIFICATION_REQUEST_ACCEPTED' });
  }

  if (method === 'POST' && url.pathname === '/api/member/verification/resend') {
    if (!requireMockMemberCsrf(req, res)) return;
    if (consumeOneShot('member-429')) {
      res.writeHead(429, {
        'Content-Type': 'application/problem+json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': '42',
      });
      res.end(JSON.stringify({ status: 429, code: 'TOO_MANY_REQUESTS', detail: 'Rate limit' }));
      return;
    }
    const body = await readJsonBody(req);
    const email = String(body?.email ?? '').trim().toLowerCase();
    const locale = body?.locale === 'en' ? 'en' : 'vi';
    const existing = memberAccounts.get(email);
    if (existing && !existing.verified) {
      const token = `e2e_verify_tok_${memberTokenSeq++}_mock`;
      memberTokens.set(token, { email, purpose: 'verify', used: false });
      memberOutbox.push({ kind: 'verify', email, locale, token });
    }
    return sendJson(res, 202, { messageCode: 'MEMBER_VERIFICATION_REQUEST_ACCEPTED' });
  }

  if (method === 'POST' && url.pathname === '/api/member/verification/confirm') {
    if (!requireMockMemberCsrf(req, res)) return;
    if (consumeOneShot('member-breach-503')) {
      return sendJson(
        res,
        503,
        { status: 503, code: 'PASSWORD_CHECK_UNAVAILABLE', detail: 'HIBP check unavailable' },
        'application/problem+json; charset=utf-8',
      );
    }
    const body = await readJsonBody(req);
    const token = String(body?.token ?? '');
    const password = String(body?.password ?? '');
    if (password === 'compromised-password-15') {
      return sendJson(
        res,
        400,
        {
          status: 400,
          code: 'PASSWORD_COMPROMISED',
          detail: 'Compromised password',
          errors: [{ field: 'password', code: 'PASSWORD_COMPROMISED', message: 'Compromised' }],
        },
        'application/problem+json; charset=utf-8',
      );
    }
    const tokRecord = memberTokens.get(token);
    if (!tokRecord || tokRecord.purpose !== 'verify' || tokRecord.used) {
      return sendJson(
        res,
        400,
        { status: 400, code: 'INVALID_OR_EXPIRED_LINK', detail: 'Invalid link' },
        'application/problem+json; charset=utf-8',
      );
    }
    const acc = memberAccounts.get(tokRecord.email);
    if (!acc || acc.verified || password.length < 15) {
      return sendJson(
        res,
        400,
        { status: 400, code: 'INVALID_OR_EXPIRED_LINK', detail: 'Invalid link or password' },
        'application/problem+json; charset=utf-8',
      );
    }
    acc.verified = true;
    acc.password = password;
    for (const [, rec] of memberTokens) {
      if (rec.email === acc.email && rec.purpose === 'verify') {
        rec.used = true;
      }
    }
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  if (method === 'POST' && url.pathname === '/api/member/login') {
    if (!requireMockMemberCsrf(req, res)) return;
    if (consumeOneShot('member-429')) {
      res.writeHead(429, {
        'Content-Type': 'application/problem+json; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': '30',
      });
      res.end(JSON.stringify({ status: 429, code: 'TOO_MANY_REQUESTS', detail: 'Rate limit' }));
      return;
    }
    const body = await readJsonBody(req);
    const email = String(body?.email ?? '').trim().toLowerCase();
    const password = String(body?.password ?? '');
    const acc = memberAccounts.get(email);
    if (!acc || !acc.verified || acc.password !== password) {
      return sendJson(
        res,
        401,
        { status: 401, code: 'INVALID_CREDENTIALS', detail: 'Invalid credentials' },
        'application/problem+json; charset=utf-8',
      );
    }
    const sid = `e2e-member-sess-${memberTokenSeq++}`;
    memberSessions.set(sid, acc.email);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Set-Cookie': `WTC_MEMBER_SESSION=${sid}; Path=/; HttpOnly; SameSite=Lax`,
    });
    res.end(JSON.stringify({ authenticated: true }));
    return;
  }

  if (method === 'GET' && url.pathname === '/api/member/me') {
    if (consumeOneShot('member-me-503')) {
      return sendJson(
        res,
        503,
        { status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Mock member DB down' },
        'application/problem+json; charset=utf-8',
      );
    }
    const authed = getAuthenticatedMockMember(req);
    if (!authed) {
      return sendJson(
        res,
        401,
        { status: 401, code: 'INVALID_CREDENTIALS', detail: 'Unauthorized' },
        'application/problem+json; charset=utf-8',
      );
    }
    return sendJson(res, 200, {
      email: authed.acc.email,
      displayName: authed.acc.displayName,
    });
  }

  if (method === 'POST' && url.pathname === '/api/member/logout') {
    if (!requireMockMemberCsrf(req, res)) return;
    const authed = getAuthenticatedMockMember(req);
    if (authed) {
      memberSessions.delete(authed.sid);
    }
    res.writeHead(204, {
      'Cache-Control': 'no-store',
      'Set-Cookie': 'WTC_MEMBER_SESSION=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
    });
    res.end();
    return;
  }

  if (method === 'POST' && url.pathname === '/api/member/password/forgot') {
    if (!requireMockMemberCsrf(req, res)) return;
    const body = await readJsonBody(req);
    const email = String(body?.email ?? '').trim().toLowerCase();
    const locale = body?.locale === 'en' ? 'en' : 'vi';
    const acc = memberAccounts.get(email);
    if (acc && acc.verified) {
      const token = `e2e_reset_tok_${memberTokenSeq++}_mock`;
      memberTokens.set(token, { email, purpose: 'reset', used: false });
      memberOutbox.push({ kind: 'reset', email, locale, token });
    }
    return sendJson(res, 202, { messageCode: 'MEMBER_RESET_REQUEST_ACCEPTED' });
  }

  if (method === 'POST' && url.pathname === '/api/member/password/reset') {
    if (!requireMockMemberCsrf(req, res)) return;
    const body = await readJsonBody(req);
    const token = String(body?.token ?? '');
    const password = String(body?.password ?? '');
    const tokRecord = memberTokens.get(token);
    if (!tokRecord || tokRecord.purpose !== 'reset' || tokRecord.used || password.length < 15) {
      return sendJson(
        res,
        400,
        { status: 400, code: 'INVALID_OR_EXPIRED_LINK', detail: 'Invalid reset link' },
        'application/problem+json; charset=utf-8',
      );
    }
    const acc = memberAccounts.get(tokRecord.email);
    if (!acc || !acc.verified) {
      return sendJson(
        res,
        400,
        { status: 400, code: 'INVALID_OR_EXPIRED_LINK', detail: 'Invalid reset link' },
        'application/problem+json; charset=utf-8',
      );
    }
    acc.password = password;
    for (const [, rec] of memberTokens) {
      if (rec.email === acc.email && rec.purpose === 'reset') {
        rec.used = true;
      }
    }
    for (const [sid, email] of memberSessions) {
      if (email === acc.email) {
        memberSessions.delete(sid);
      }
    }
    res.writeHead(204, { 'Cache-Control': 'no-store' });
    res.end();
    return;
  }

  if (method === 'POST' && url.pathname === '/api/member/account/delete') {
    if (!requireMockMemberCsrf(req, res)) return;
    const authed = getAuthenticatedMockMember(req);
    if (!authed) {
      return sendJson(
        res,
        401,
        { status: 401, code: 'INVALID_CREDENTIALS', detail: 'Unauthorized' },
        'application/problem+json; charset=utf-8',
      );
    }
    const body = await readJsonBody(req);
    if (String(body?.password ?? '') !== authed.acc.password) {
      return sendJson(
        res,
        401,
        { status: 401, code: 'INVALID_CREDENTIALS', detail: 'Incorrect password' },
        'application/problem+json; charset=utf-8',
      );
    }
    for (const [sid, email] of memberSessions) {
      if (email === authed.acc.email) memberSessions.delete(sid);
    }
    for (const [tok, rec] of memberTokens) {
      if (rec.email === authed.acc.email) memberTokens.delete(tok);
    }
    memberAccounts.delete(authed.acc.email);

    if (consumeOneShot('member-delete-502-after-commit')) {
      res.writeHead(502, {
        'Content-Type': 'application/problem+json; charset=utf-8',
        'Set-Cookie': 'WTC_MEMBER_SESSION=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
      });
      res.end(JSON.stringify({ status: 502, code: 'BAD_GATEWAY', detail: 'Simulated network drop' }));
      return;
    }

    const notificationSent = !consumeOneShot('member-delete-mail-fail');
    if (notificationSent) {
      memberOutbox.push({ kind: 'deleted', email: authed.acc.email, locale: authed.acc.locale });
    }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Set-Cookie': 'WTC_MEMBER_SESSION=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
    });
    res.end(JSON.stringify({ deleted: true, notificationSent }));
    return;
  }

  // MOCK /api/member/posts* and /api/public/posts/* (T32 contracts)
  if (method === 'GET' && url.pathname === '/api/member/posts') {
    if (consumeOneShot('post-503')) {
      return sendJson(
        res,
        503,
        { status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Mock post service unavailable' },
        'application/problem+json; charset=utf-8',
      );
    }
    const authed = getAuthenticatedMockMember(req);
    if (!authed) {
      return sendJson(
        res,
        401,
        { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' },
        'application/problem+json; charset=utf-8',
      );
    }
    const mine = Array.from(mockPosts.values())
      .filter((p) => p.authorMemberId === authed.acc.id && p.status !== 'deleted')
      .sort((a, b) => {
        if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt ? -1 : 1;
        return b.id - a.id;
      });
    const size = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('size') ?? '20', 10) || 20));
    const rawCursor = url.searchParams.get('cursor');
    let startIdx = 0;
    if (rawCursor) {
      const lastId = Number.parseInt(rawCursor, 10);
      const foundIdx = mine.findIndex((p) => p.id === lastId);
      startIdx = foundIdx >= 0 ? foundIdx + 1 : mine.length;
    }
    const slice = mine.slice(startIdx, startIdx + size);
    const hasMore = startIdx + size < mine.length;
    const nextCursor = hasMore && slice.length > 0 ? String(slice[slice.length - 1].id) : null;
    return sendJson(res, 200, {
      items: slice.map((p) => toMockMemberPostDto(p, authed.acc.id)),
      nextCursor,
      hasMore,
    });
  }

  if (method === 'POST' && url.pathname === '/api/member/posts') {
    if (!requireMockMemberCsrf(req, res)) return;
    if (consumeOneShot('post-401')) {
      return sendJson(
        res,
        401,
        { status: 401, code: 'UNAUTHORIZED', detail: 'Session expired' },
        'application/problem+json; charset=utf-8',
      );
    }
    if (consumeOneShot('post-503')) {
      return sendJson(
        res,
        503,
        { status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Mock post service unavailable' },
        'application/problem+json; charset=utf-8',
      );
    }
    const authed = getAuthenticatedMockMember(req);
    if (!authed) {
      return sendJson(
        res,
        401,
        { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' },
        'application/problem+json; charset=utf-8',
      );
    }
    const body = await readJsonBody(req);
    const errors = validateMockPostInput(body, false, null);
    const parsedVideo = validateMockVideoInput(body, errors, false);
    if (errors.length > 0) {
      return sendJson(
        res,
        400,
        { status: 400, code: 'VALIDATION_FAILED', detail: 'Dữ liệu không hợp lệ', errors },
        'application/problem+json; charset=utf-8',
      );
    }
    postClockMs += 1000;
    const nowIso = new Date(postClockMs).toISOString();
    const id = postNextId++;
    const post = {
      id,
      authorMemberId: authed.acc.id,
      authorDisplayName: authed.acc.displayName,
      body: body.body.normalize('NFC').trim(),
      visibility: body.visibility,
      status: 'published',
      recipe: body.recipe ? buildMockRecipeDetail(body.recipe, null, nowIso) : null,
      recipeWithdrawn: false,
      video: parsedVideo,
      version: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    mockPosts.set(id, post);
    return sendJson(res, 201, toMockMemberPostDto(post, authed.acc.id));
  }

  const memberPostIdMatch = /^\/api\/member\/posts\/([1-9]\d*)$/.exec(url.pathname);
  if (memberPostIdMatch) {
    const postId = Number.parseInt(memberPostIdMatch[1], 10);
    const post = mockPosts.get(postId);
    const authed = getAuthenticatedMockMember(req);

    if (method === 'GET') {
      if (consumeOneShot('post-503')) {
        return sendJson(
          res,
          503,
          { status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Mock post unavailable' },
          'application/problem+json; charset=utf-8',
        );
      }
      if (!authed) {
        return sendJson(
          res,
          401,
          { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' },
          'application/problem+json; charset=utf-8',
        );
      }
      if (!post || post.status === 'deleted') {
        return sendJson(
          res,
          404,
          { status: 404, code: 'NOT_FOUND', detail: 'Nội dung không còn khả dụng.' },
          'application/problem+json; charset=utf-8',
        );
      }
      const isAuthor = post.authorMemberId === authed.acc.id;
      if (post.status === 'hidden' && !isAuthor) {
        return sendJson(
          res,
          404,
          { status: 404, code: 'NOT_FOUND', detail: 'Nội dung không còn khả dụng.' },
          'application/problem+json; charset=utf-8',
        );
      }
      if (post.visibility === 'private' && !isAuthor) {
        return sendJson(
          res,
          404,
          { status: 404, code: 'NOT_FOUND', detail: 'Nội dung không còn khả dụng.' },
          'application/problem+json; charset=utf-8',
        );
      }
      if (
        post.visibility === 'friends' &&
        !isAuthor &&
        !isMutualFriends(authed.acc.id, post.authorMemberId)
      ) {
        return sendJson(
          res,
          404,
          { status: 404, code: 'NOT_FOUND', detail: 'Nội dung không còn khả dụng.' },
          'application/problem+json; charset=utf-8',
        );
      }
      return sendJson(res, 200, toMockMemberPostDto(post, authed.acc.id));
    }

    if (method === 'PUT') {
      if (!requireMockMemberCsrf(req, res)) return;
      if (consumeOneShot('post-401')) {
        return sendJson(
          res,
          401,
          { status: 401, code: 'UNAUTHORIZED', detail: 'Session expired' },
          'application/problem+json; charset=utf-8',
        );
      }
      if (!authed) {
        return sendJson(
          res,
          401,
          { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' },
          'application/problem+json; charset=utf-8',
        );
      }
      if (!post || post.status === 'deleted' || post.authorMemberId !== authed.acc.id) {
        return sendJson(
          res,
          404,
          { status: 404, code: 'NOT_FOUND', detail: 'Nội dung không còn khả dụng.' },
          'application/problem+json; charset=utf-8',
        );
      }
      const body = await readJsonBody(req);
      const errors = validateMockPostInput(body, true, body?.version);
      if (body?.removeRecipe && body?.recipe) {
        errors.push({ field: 'removeRecipe', code: 'INVALID_PARAMETER', message: 'removeRecipe conflict' });
      }
      const parsedVideo = validateMockVideoInput(body, errors, true);
      if (errors.length > 0) {
        return sendJson(
          res,
          400,
          { status: 400, code: 'VALIDATION_FAILED', detail: 'Dữ liệu không hợp lệ', errors },
          'application/problem+json; charset=utf-8',
        );
      }
      if (body.version !== post.version) {
        return sendJson(
          res,
          409,
          {
            status: 409,
            code: 'STALE_VERSION',
            detail: 'Dữ liệu đã thay đổi. Hãy xem lại trước khi lưu.',
            latest: toMockMemberPostDto(post, authed.acc.id),
          },
          'application/problem+json; charset=utf-8',
        );
      }
      const nowIso = new Date().toISOString();
      if (body.removeRecipe) {
        post.recipeWithdrawn = true;
      } else if (body.recipe) {
        post.recipeWithdrawn = false;
        post.recipe = buildMockRecipeDetail(body.recipe, post.recipe?.id ?? null, nowIso);
      }
      if (body.removeVideo) {
        post.video = null;
      } else if (parsedVideo) {
        post.video = parsedVideo;
      }
      post.body = body.body.normalize('NFC').trim();
      post.visibility = body.visibility;
      post.version += 1;
      post.updatedAt = nowIso;
      return sendJson(res, 200, toMockMemberPostDto(post, authed.acc.id));
    }

    if (method === 'DELETE') {
      if (!requireMockMemberCsrf(req, res)) return;
      if (!authed) {
        return sendJson(
          res,
          401,
          { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' },
          'application/problem+json; charset=utf-8',
        );
      }
      if (!post || post.status === 'deleted' || post.authorMemberId !== authed.acc.id) {
        return sendJson(
          res,
          404,
          { status: 404, code: 'NOT_FOUND', detail: 'Nội dung không còn khả dụng.' },
          'application/problem+json; charset=utf-8',
        );
      }
      const body = await readJsonBody(req);
      const version = body?.version ?? Number.parseInt(url.searchParams.get('version') ?? '', 10);
      if (version !== post.version) {
        return sendJson(
          res,
          409,
          {
            status: 409,
            code: 'STALE_VERSION',
            detail: 'Dữ liệu đã thay đổi.',
            latest: toMockMemberPostDto(post, authed.acc.id),
          },
          'application/problem+json; charset=utf-8',
        );
      }
      post.status = 'deleted';
      post.recipeWithdrawn = true;
      post.version += 1;
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
  }

  const publicPostIdMatch = /^\/api\/public\/posts\/([1-9]\d*)$/.exec(url.pathname);
  if (method === 'GET' && publicPostIdMatch) {
    if (consumeOneShot('post-503')) {
      return sendJson(
        res,
        503,
        { status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Mock public post unavailable' },
        'application/problem+json; charset=utf-8',
      );
    }
    const postId = Number.parseInt(publicPostIdMatch[1], 10);
    const post = mockPosts.get(postId);
    if (!post || post.status !== 'published' || post.visibility !== 'public') {
      return sendJson(
        res,
        404,
        { status: 404, code: 'NOT_FOUND', detail: 'Nội dung không còn khả dụng.' },
        'application/problem+json; charset=utf-8',
      );
    }
    return sendJson(res, 200, toMockPublicPostDto(post));
  }

  const reportMatch = /^\/api\/member\/(posts|comments)\/([1-9]\d*)\/report$/.exec(url.pathname);
  if (reportMatch && method === 'POST') {
    const authed = getAuthenticatedMockMember(req);
    if (!authed) return sendJson(res, 401, { code: 'UNAUTHORIZED' });
    if (!requireMockMemberCsrf(req, res)) return;
    const commentTarget = reportMatch[1] === 'comments';
    const targetId = Number(reportMatch[2]);
    const post = commentTarget ? [...mockPosts.values()].find(p => p.comments?.some(c => c.id === targetId)) : mockPosts.get(targetId);
    const comment = commentTarget ? post?.comments.find(c => c.id === targetId) : null;
    if (!post || post.status !== 'published' || (commentTarget && comment?.status !== 'visible') || (post.visibility !== 'public' && post.authorMemberId !== authed.acc.id && !(post.visibility === 'friends' && isMutualFriends(authed.acc.id, post.authorMemberId)))) return sendJson(res, 404, { code: 'NOT_FOUND' });
    if ((commentTarget ? comment.author.id : post.authorMemberId) === authed.acc.id) return sendJson(res, 400, { code: 'CANNOT_REPORT_OWN' });
    const input = await readJsonBody(req);
    if (!input || Object.keys(input).some(k => !['reason', 'note'].includes(k)) || !['spam', 'abusive', 'inappropriate', 'copyright', 'other'].includes(input.reason) || (input.note != null && (typeof input.note !== 'string' || [...input.note].length > 500 || input.note.includes('<') || input.note.includes('>')))) return sendJson(res, 400, { code: 'INVALID_PARAMETER' });
    const old = [...mockReports.values()].find(r => r.reporter.id === authed.acc.id && r.targetType === (commentTarget ? 'comment' : 'post') && r.targetId === targetId && r.status === 'open');
    if (old) return sendJson(res, 200, { id: old.id, status: 'received' });
    const id = mockReports.size + 1;
    mockReports.set(id, { id, targetType: commentTarget ? 'comment' : 'post', targetId, postId: post.id, reason: input.reason, note: input.note?.trim() ?? null, status: 'open', createdAt: new Date().toISOString(), reporter: { id: authed.acc.id, displayName: authed.acc.displayName } });
    return sendJson(res, 201, { id, status: 'received' });
  }

  const commentMatch = /^\/api\/(public|member)\/posts\/([1-9]\d*)\/(comments(?:\/changes)?|typing)$/.exec(url.pathname);
  const commentEdit = /^\/api\/member\/comments\/([1-9]\d*)$/.exec(url.pathname);
  if (commentMatch || commentEdit) {
    const memberRoute = commentEdit || commentMatch[1] === 'member';
    const authed = memberRoute ? getAuthenticatedMockMember(req) : null;
    if (memberRoute && !authed) return sendJson(res, 401, { code: 'UNAUTHORIZED' });
    const all = [...mockPosts.values()];
    const commentId = commentEdit ? Number(commentEdit[1]) : null;
    const post = commentEdit ? all.find(p => p.comments?.some(c => c.id === commentId)) : mockPosts.get(Number(commentMatch[2]));
    if (!post || post.status !== 'published' || (post.visibility !== 'public' && post.authorMemberId !== authed?.acc.id && !(post.visibility === 'friends' && authed && isMutualFriends(authed.acc.id, post.authorMemberId)))) return sendJson(res, 404, { code: 'NOT_FOUND' });
    post.comments ??= [];
    post.typing ??= new Map();
    const dto = c => ({ id: c.id, author: c.author, body: c.body, createdAt: c.createdAt, updatedAt: c.updatedAt, editedAt: c.editedAt, ...(authed ? { mine: c.author.id === authed.acc.id } : {}) });
    const token = () => Buffer.from(`${Date.now()}:0`).toString('base64url');
    for (const [id, e] of post.typing) if (Date.now() - e.sent >= 8000) post.typing.delete(id);
    if (method !== 'GET') {
      if (!requireMockMemberCsrf(req, res)) return;
      if (consumeOneShot('comment-429')) { res.setHeader('Retry-After', '60'); return sendJson(res, 429, { code: 'TOO_MANY_REQUESTS' }); }
      if (commentMatch?.[3] === 'typing' && method === 'POST') {
        const entry = post.typing.get(authed.acc.id);
        if (!entry || Date.now() - entry.sent >= 3000) post.typing.set(authed.acc.id, { sent: Date.now(), name: authed.acc.displayName });
        res.writeHead(204); return res.end();
      }
      let comment = commentEdit ? post.comments.find(c => c.id === commentId) : null;
      if (commentEdit && (!comment || comment.author.id !== authed.acc.id || comment.status === 'hidden' || (method !== 'DELETE' && comment.status === 'deleted'))) return sendJson(res, 404, { code: 'NOT_FOUND' });
      if (commentEdit && method === 'DELETE') { comment.status = 'deleted'; comment.updatedAt = new Date().toISOString(); res.writeHead(204); return res.end(); }
      if (!(commentEdit ? method === 'PATCH' : method === 'POST' && commentMatch[3] === 'comments')) return sendJson(res, 404, { code: 'NOT_FOUND' });
      const input = await readJsonBody(req);
      if (!input || Object.keys(input).length !== 1 || typeof input.body !== 'string') return sendJson(res, 400, { code: 'INVALID_PARAMETER' });
      const body = input.body.replaceAll('\r\n', '\n').trim();
      if (!body) return sendJson(res, 400, { code: 'COMMENT_EMPTY' });
      if ([...body].length > 1000) return sendJson(res, 400, { code: 'COMMENT_TOO_LONG' });
      if ([...body].some(c => (c.charCodeAt(0) < 32 && c !== '\n' && c !== '\t') || c === '<' || c === '>')) return sendJson(res, 400, { code: 'INVALID_PARAMETER' });
      const now = new Date().toISOString();
      if (comment) { comment.body = body; comment.updatedAt = now; comment.editedAt = now; }
      else {
        comment = { id: Math.max(0, ...all.flatMap(p => p.comments?.map(c => c.id) ?? [])) + 1, author: { id: authed.acc.id, displayName: authed.acc.displayName }, body, status: 'visible', createdAt: now, updatedAt: now, editedAt: null };
        post.comments.push(comment); post.typing.delete(authed.acc.id);
      }
      return sendJson(res, commentEdit ? 200 : 201, dto(comment));
    }
    if (commentEdit || commentMatch[3] === 'typing') return sendJson(res, 404, { code: 'NOT_FOUND' });
    if (commentMatch[3] === 'comments/changes') {
      const since = url.searchParams.get('since');
      if (!since || !/^[A-Za-z0-9_-]{1,256}$/.test(since)) return sendJson(res, 400, { code: 'INVALID_PARAMETER' });
      const time = Number(Buffer.from(since, 'base64url').toString().split(':')[0]);
      if (!Number.isFinite(time)) return sendJson(res, 400, { code: 'INVALID_PARAMETER' });
      const active = [...post.typing].filter(([id]) => id !== authed?.acc.id);
      const typing = { count: active.length, names: active.slice(0, 3).map(([, e]) => e.name) };
      const changed = post.comments.filter(c => Date.parse(c.updatedAt) > time - 5000);
      const resync = post.forceCommentResync || Date.now() - time > 86400000 || changed.length > 100;
      post.forceCommentResync = false;
      const etag = `W/"${createHash('sha256').update(JSON.stringify([post.comments, active])).digest('hex')}"`;
      res.setHeader('ETag', etag); res.setHeader('Cache-Control', 'no-store');
      if (!resync && req.headers['if-none-match'] === etag) { res.writeHead(304); return res.end(); }
      return sendJson(res, 200, { changes: resync ? [] : changed.map(c => c.status === 'visible' ? dto(c) : { id: c.id, status: 'removed' }), syncToken: token(), resync, typing });
    }
    const sizeRaw = url.searchParams.get('size');
    const cursor = url.searchParams.get('cursor');
    const size = sizeRaw === null ? 20 : Number(sizeRaw);
    if ((sizeRaw !== null && !/^[1-9][0-9]{0,2}$/.test(sizeRaw)) || size > 50 || (cursor !== null && !/^[A-Za-z0-9_-]{1,256}$/.test(cursor))) return sendJson(res, 400, { code: 'INVALID_PARAMETER' });
    const after = cursor === null ? 0 : Number(Buffer.from(cursor, 'base64url').toString());
    if (!Number.isSafeInteger(after)) return sendJson(res, 400, { code: 'INVALID_PARAMETER' });
    const visible = post.comments.filter(c => c.status === 'visible');
    const remaining = visible.filter(c => c.id > after);
    const items = remaining.slice(0, size);
    return sendJson(res, 200, { items: items.map(dto), total: visible.length, hasMore: remaining.length > size, nextCursor: remaining.length > size ? Buffer.from(String(items.at(-1).id)).toString('base64url') : null, syncToken: token() });
  }

  const reactionMatch = /^\/api\/(public|member)\/posts\/([1-9]\d*)\/(reactions|reaction)$/.exec(url.pathname);
  if (reactionMatch) {
    const allowed = reactionMatch[3] === 'reactions' ? method === 'GET' : reactionMatch[1] === 'member' && (method === 'PUT' || method === 'DELETE');
    if (!allowed) return sendJson(res, 404, { code: 'NOT_FOUND' });
    const authed = reactionMatch[1] === 'member' ? getAuthenticatedMockMember(req) : null;
    if (reactionMatch[1] === 'member' && !authed) return sendJson(res, 401, { code: 'UNAUTHORIZED' });
    const post = mockPosts.get(Number(reactionMatch[2]));
    if (!post || post.status !== 'published' || (post.visibility !== 'public' && post.authorMemberId !== authed?.acc.id && !(post.visibility === 'friends' && authed && isMutualFriends(authed.acc.id, post.authorMemberId)))) return sendJson(res, 404, { code: 'NOT_FOUND' });
    post.reactions ??= new Map();
    if (method === 'PUT' || method === 'DELETE') {
      if (!requireMockMemberCsrf(req, res)) return;
      if (consumeOneShot('reaction-429')) { res.setHeader('Retry-After', '60'); return sendJson(res, 429, { code: 'TOO_MANY_REQUESTS' }); }
      if (method === 'DELETE') { post.reactions.delete(authed.acc.id); res.writeHead(204); return res.end(); }
      const body = await readJsonBody(req);
      if (!['like', 'love', 'yum', 'wow'].includes(body?.kind)) return sendJson(res, 400, { code: 'INVALID_PARAMETER' });
      post.reactions.set(authed.acc.id, body.kind);
    }
    return sendJson(res, 200, { ...mockReactionSummary(post), ...(authed ? { mine: post.reactions.get(authed.acc.id) ?? null } : {}) });
  }

  // MOCK T40: /api/member/suggestions*
  if (url.pathname === '/api/member/suggestions' && method === 'GET') {
    const authed = getAuthenticatedMockMember(req);
    if (!authed) return sendJson(res, 401, { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' }, 'application/problem+json; charset=utf-8');
    const items = [...mockSuggestions.values()].filter((r) => r.submitterMemberId === authed.acc.id);
    return sendJson(res, 200, paginateMockFeed(items, url, toMockMemberSuggestionDto));
  }
  if (url.pathname === '/api/member/suggestions/ingredients' && method === 'POST') {
    const authed = getAuthenticatedMockMember(req);
    if (!authed) return sendJson(res, 401, { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' }, 'application/problem+json; charset=utf-8');
    if (!requireMockMemberCsrf(req, res)) return;
    const body = await readJsonBody(req);
    const viCheck = cleanSuggestionName(body?.nameVi, 150);
    if (viCheck.error) return sendJson(res, 400, { status: 400, code: viCheck.error, detail: 'nameVi invalid' }, 'application/problem+json; charset=utf-8');
    const enCheck = cleanSuggestionName(body?.nameEn, 150);
    if (enCheck.error) return sendJson(res, 400, { status: 400, code: enCheck.error, detail: 'nameEn invalid' }, 'application/problem+json; charset=utf-8');
    const collidingId = findCollidingIngredientId(viCheck.value, enCheck.value);
    if (collidingId) return sendJson(res, 400, { status: 400, code: 'ALREADY_EXISTS', existingId: collidingId, detail: 'Nguyên liệu đã tồn tại' }, 'application/problem+json; charset=utf-8');
    const nKey = normSuggestionKey(viCheck.value);
    const existing = [...mockSuggestions.values()].find((s) => s.submitterMemberId === authed.acc.id && s.kind === 'new_ingredient' && s.status === 'open' && normSuggestionKey(s.proposedValue) === nKey);
    if (existing) return sendJson(res, 200, { id: existing.id, status: 'open', kind: 'new_ingredient' });
    suggestionClockMs += 1000;
    const id = suggestionNextId++;
    mockSuggestions.set(id, {
      id,
      submitterMemberId: authed.acc.id,
      kind: 'new_ingredient',
      targetId: null,
      lang: null,
      proposedValue: viCheck.value,
      proposedValueEn: enCheck.value,
      baseValue: null,
      baseVersion: null,
      status: 'open',
      decisionNote: null,
      approvedValue: null,
      resolvedAt: null,
      createdAt: new Date(suggestionClockMs).toISOString(),
    });
    return sendJson(res, 201, { id, status: 'open', kind: 'new_ingredient' });
  }
  const memberRenameMatch = /^\/api\/member\/suggestions\/(ingredients|units)\/([a-z0-9][a-z0-9-]{0,63})\/rename$/.exec(url.pathname);
  if (memberRenameMatch && method === 'POST') {
    const authed = getAuthenticatedMockMember(req);
    if (!authed) return sendJson(res, 401, { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' }, 'application/problem+json; charset=utf-8');
    if (!requireMockMemberCsrf(req, res)) return;
    const kind = memberRenameMatch[1] === 'ingredients' ? 'rename_ingredient' : 'rename_unit';
    const targetId = memberRenameMatch[2];
    const body = await readJsonBody(req);
    const lang = body?.lang;
    if (lang !== 'vi' && lang !== 'en') return sendJson(res, 400, { status: 400, code: 'VALIDATION_FAILED', detail: 'Invalid lang' }, 'application/problem+json; charset=utf-8');
    const valCheck = cleanSuggestionName(body?.value, kind === 'rename_ingredient' ? 150 : 100);
    if (valCheck.error) return sendJson(res, 400, { status: 400, code: valCheck.error === 'TOO_LONG' ? 'VALIDATION_FAILED' : valCheck.error, errors: valCheck.error === 'TOO_LONG' ? [{ field: 'value', code: 'TOO_LONG', message: 'Giá trị quá dài' }] : [], detail: 'Invalid value' }, 'application/problem+json; charset=utf-8');
    const snap = suggestionTargetSnapshot(kind, targetId);
    if (!snap) return sendJson(res, 404, { status: 404, code: 'NOT_FOUND', detail: 'Target not found' }, 'application/problem+json; charset=utf-8');
    const curVal = lang === 'vi' ? snap.nameVi : snap.nameEn;
    if (normSuggestionKey(valCheck.value) === normSuggestionKey(curVal)) return sendJson(res, 400, { status: 400, code: 'NO_CHANGE', detail: 'No change' }, 'application/problem+json; charset=utf-8');
    const existing = [...mockSuggestions.values()].find((s) => s.submitterMemberId === authed.acc.id && s.kind === kind && s.targetId === targetId && s.lang === lang && s.status === 'open' && normSuggestionKey(s.proposedValue) === normSuggestionKey(valCheck.value));
    if (existing) return sendJson(res, 200, { id: existing.id, status: 'open', kind });
    suggestionClockMs += 1000;
    const id = suggestionNextId++;
    mockSuggestions.set(id, {
      id,
      submitterMemberId: authed.acc.id,
      kind,
      targetId,
      lang,
      proposedValue: valCheck.value,
      proposedValueEn: null,
      baseValue: curVal,
      baseVersion: snap.version,
      status: 'open',
      decisionNote: null,
      approvedValue: null,
      resolvedAt: null,
      createdAt: new Date(suggestionClockMs).toISOString(),
    });
    return sendJson(res, 201, { id, status: 'open', kind });
  }

  // MOCK T40c/T40d: /api/member/posts/{id}/quantity-suggestions & /api/member/quantity-suggestions*
  const qtySubmitMatch = /^\/api\/member\/posts\/([1-9]\d*)\/quantity-suggestions$/.exec(url.pathname);
  if (qtySubmitMatch && method === 'POST') {
    const authed = getAuthenticatedMockMember(req);
    if (!authed) return sendJson(res, 401, { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' }, 'application/problem+json; charset=utf-8');
    if (!requireMockMemberCsrf(req, res)) return;
    const post = mockPosts.get(Number(qtySubmitMatch[1]));
    if (!post || post.status === 'deleted') return sendJson(res, 404, { status: 404, code: 'NOT_FOUND', detail: 'Not found' }, 'application/problem+json; charset=utf-8');
    const isAuthor = post.authorMemberId === authed.acc.id;
    const mutual = isMutualFriends(authed.acc.id, post.authorMemberId);
    if ((post.status === 'hidden' && !isAuthor) || (post.visibility === 'private' && !isAuthor) || (post.visibility === 'friends' && !isAuthor && !mutual)) {
      return sendJson(res, 404, { status: 404, code: 'NOT_FOUND', detail: 'Not found' }, 'application/problem+json; charset=utf-8');
    }
    if (post.visibility !== 'public') return sendJson(res, 400, { status: 400, code: 'RECIPE_NOT_PUBLIC', detail: 'Not public' }, 'application/problem+json; charset=utf-8');
    if (!post.recipe || post.recipeWithdrawn) return sendJson(res, 400, { status: 400, code: 'TARGET_NOT_FOUND', detail: 'No recipe' }, 'application/problem+json; charset=utf-8');
    if (isAuthor) return sendJson(res, 400, { status: 400, code: 'CANNOT_SUGGEST_OWN', detail: 'Own post' }, 'application/problem+json; charset=utf-8');

    const body = await readJsonBody(req);
    const allowed = new Set(['position', 'ingredientId', 'baseAmountText', 'baseUnitId', 'servings', 'amountText', 'unitId']);
    if (!body || Object.keys(body).some((k) => !allowed.has(k)) || !Number.isInteger(body.position) || body.position < 0 || !Number.isInteger(body.servings) || body.servings <= 0) {
      return sendJson(res, 400, { status: 400, code: 'VALIDATION_FAILED', errors: [{ field: 'body', code: 'INVALID_PARAMETER', message: 'Invalid body' }] }, 'application/problem+json; charset=utf-8');
    }
    const targetLine = post.recipe.ingredients.find((l) => l.position === body.position);
    if (!targetLine) return sendJson(res, 400, { status: 400, code: 'TARGET_NOT_FOUND', detail: 'Target line not found' }, 'application/problem+json; charset=utf-8');
    const matchesBase = post.recipe.servings === body.servings && targetLine.ingredient.id === body.ingredientId && targetLine.amountText === body.baseAmountText && (targetLine.unit?.id ?? null) === (body.baseUnitId ?? null);
    if (!matchesBase) {
      return sendJson(res, 409, { status: 409, code: 'STALE', detail: 'Stale recipe', current: buildQuantityCurrentTarget(post, body.position) }, 'application/problem+json; charset=utf-8');
    }
    const collapsedAmount = String(body.amountText ?? '').normalize('NFC').trim().replace(/\s+/gu, ' ');
    if (!collapsedAmount) return sendJson(res, 400, { status: 400, code: 'VALIDATION_FAILED', errors: [{ field: 'amountText', code: 'REQUIRED', message: 'Định lượng không được để trống' }] }, 'application/problem+json; charset=utf-8');
    if (Array.from(collapsedAmount).length > 100) return sendJson(res, 400, { status: 400, code: 'VALIDATION_FAILED', errors: [{ field: 'amountText', code: 'TOO_LONG', message: 'Định lượng vượt quá 100 ký tự' }] }, 'application/problem+json; charset=utf-8');
    if (/^[+-]?\d+(?:\.\d+)?$/.test(collapsedAmount) && Number(collapsedAmount) <= 0) {
      return sendJson(res, 400, { status: 400, code: 'VALIDATION_FAILED', errors: [{ field: 'amountText', code: 'INVALID_QUANTITY', message: 'Định lượng dạng số phải lớn hơn 0' }] }, 'application/problem+json; charset=utf-8');
    }
    const unitId = body.unitId ?? null;
    if (unitId !== null && !UNITS.some((u) => u.id === unitId)) {
      return sendJson(res, 400, { status: 400, code: 'VALIDATION_FAILED', errors: [{ field: 'unitId', code: 'UNKNOWN_UNIT', message: 'Đơn vị không tồn tại' }] }, 'application/problem+json; charset=utf-8');
    }
    if (collapsedAmount === targetLine.amountText && unitId === (targetLine.unit?.id ?? null)) {
      return sendJson(res, 400, { status: 400, code: 'NO_CHANGE', detail: 'No change' }, 'application/problem+json; charset=utf-8');
    }
    const existing = [...mockQuantitySuggestions.values()].find((s) => s.submitterMemberId === authed.acc.id && s.postId === post.id && s.linePosition === body.position && s.status === 'open');
    if (existing) {
      if (existing.proposedAmountText === collapsedAmount && existing.proposedUnitId === unitId) {
        return sendJson(res, 200, { id: existing.id, status: 'open' });
      }
      const existingUnit = existing.proposedUnitId ? UNITS.find((u) => u.id === existing.proposedUnitId) : null;
      return sendJson(res, 409, { status: 409, code: 'ALREADY_OPEN', openSuggestion: { id: existing.id, amountText: existing.proposedAmountText, unit: toQuantityCatalogRef(existingUnit), status: 'open' } }, 'application/problem+json; charset=utf-8');
    }
    qtySuggestionClockMs += 1000;
    const id = qtySuggestionNextId++;
    mockQuantitySuggestions.set(id, {
      id,
      submitterMemberId: authed.acc.id,
      postId: post.id,
      recipeId: post.recipe.id,
      linePosition: targetLine.position,
      ingredientId: targetLine.ingredient.id,
      baseAmountText: targetLine.amountText,
      baseUnitId: targetLine.unit?.id ?? null,
      baseServings: post.recipe.servings,
      proposedAmountText: collapsedAmount,
      proposedUnitId: unitId,
      status: 'open',
      decisionNote: null,
      createdAt: new Date(qtySuggestionClockMs).toISOString(),
      resolvedAt: null,
    });
    return sendJson(res, 201, { id, status: 'open' });
  }

  if (url.pathname === '/api/member/quantity-suggestions' && method === 'GET') {
    const authed = getAuthenticatedMockMember(req);
    if (!authed) return sendJson(res, 401, { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' }, 'application/problem+json; charset=utf-8');
    const items = [...mockQuantitySuggestions.values()].filter((r) => r.submitterMemberId === authed.acc.id);
    return sendJson(res, 200, paginateMockFeed(items, url, (r) => toMockMyQuantityDto(r, authed.acc.id)));
  }

  if (url.pathname === '/api/member/quantity-suggestions/incoming' && method === 'GET') {
    const authed = getAuthenticatedMockMember(req);
    if (!authed) return sendJson(res, 401, { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' }, 'application/problem+json; charset=utf-8');
    const st = url.searchParams.get('status') ?? 'open';
    const filtered = [...mockQuantitySuggestions.values()]
      .filter((r) => {
        const post = mockPosts.get(r.postId);
        return post && post.status !== 'deleted' && post.authorMemberId === authed.acc.id && r.status === st;
      })
      .sort((a, b) => st === 'open' ? (a.createdAt.localeCompare(b.createdAt) || a.id - b.id) : (b.createdAt.localeCompare(a.createdAt) || b.id - a.id));
    const size = Math.min(50, Math.max(1, Number.parseInt(url.searchParams.get('size') ?? '20', 10) || 20));
    const cursor = url.searchParams.get('cursor');
    let startIdx = 0;
    if (cursor) {
      let cid = null;
      try { cid = Number.parseInt(Buffer.from(cursor, 'base64url').toString('utf8').split(':')[1] ?? '', 10); } catch { cid = null; }
      const idx = cid ? filtered.findIndex((x) => x.id === cid) : -1;
      startIdx = idx >= 0 ? idx + 1 : filtered.length;
    }
    const slice = filtered.slice(startIdx, startIdx + size);
    const hasMore = startIdx + size < filtered.length;
    const last = slice[slice.length - 1];
    const nextCursor = hasMore && last ? Buffer.from(`${Date.parse(last.createdAt)}:${last.id}`, 'utf8').toString('base64url') : null;
    return sendJson(res, 200, { items: slice.map(toMockIncomingQuantityDto), nextCursor, hasMore });
  }

  const incomingQtyMatch = /^\/api\/member\/quantity-suggestions\/incoming\/([1-9]\d*)(?:\/(decision))?$/.exec(url.pathname);
  if (incomingQtyMatch) {
    const authed = getAuthenticatedMockMember(req);
    if (!authed) return sendJson(res, 401, { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' }, 'application/problem+json; charset=utf-8');
    const row = mockQuantitySuggestions.get(Number(incomingQtyMatch[1]));
    const post = row ? mockPosts.get(row.postId) : null;
    if (!row || !post || post.status === 'deleted' || post.authorMemberId !== authed.acc.id) {
      return sendJson(res, 404, { status: 404, code: 'NOT_FOUND', detail: 'Not found' }, 'application/problem+json; charset=utf-8');
    }
    if (method === 'GET' && !incomingQtyMatch[2]) {
      const postHidden = post.status === 'hidden';
      const current = postHidden ? null : buildQuantityCurrentTarget(post, row.linePosition);
      const applicable = isQuantityRowApplicable(post, row);
      return sendJson(res, 200, { ...toMockIncomingQuantityDto(row), current, applicable });
    }
    if (method === 'POST' && incomingQtyMatch[2] === 'decision') {
      if (!requireMockMemberCsrf(req, res)) return;
      const input = await readJsonBody(req);
      if (!input || (input.decision !== 'accept' && input.decision !== 'reject') || Object.keys(input).some((k) => k !== 'decision' && k !== 'note')) {
        return sendJson(res, 400, { status: 400, code: 'VALIDATION_FAILED', detail: 'Invalid decision' }, 'application/problem+json; charset=utf-8');
      }
      if (input.decision === 'accept' && input.note != null) {
        return sendJson(res, 400, { status: 400, code: 'VALIDATION_FAILED', detail: 'Accept must not include note' }, 'application/problem+json; charset=utf-8');
      }
      if (input.decision === 'reject' && input.note != null && (typeof input.note !== 'string' || Array.from(input.note.trim()).length > 500 || input.note.includes('<') || input.note.includes('>'))) {
        return sendJson(res, 400, { status: 400, code: 'VALIDATION_FAILED', errors: [{ field: 'note', code: 'INVALID_PARAMETER', message: 'Ghi chú không hợp lệ' }] }, 'application/problem+json; charset=utf-8');
      }
      if (row.status !== 'open') {
        return sendJson(res, 409, { status: 409, code: 'ALREADY_DECIDED', currentDecision: { status: row.status, decisionNote: row.decisionNote, resolvedAt: row.resolvedAt } }, 'application/problem+json; charset=utf-8');
      }
      if (input.decision === 'reject') {
        row.status = 'rejected';
        row.decisionNote = typeof input.note === 'string' && input.note.trim() ? input.note.trim() : null;
        row.resolvedAt = new Date().toISOString();
        return sendJson(res, 200, { id: row.id, status: 'rejected', decisionNote: row.decisionNote, resolvedAt: row.resolvedAt });
      }
      if (post.status === 'hidden') {
        return sendJson(res, 409, { status: 409, code: 'POST_HIDDEN', detail: 'Post is hidden' }, 'application/problem+json; charset=utf-8');
      }
      if (!isQuantityRowApplicable(post, row)) {
        row.status = 'obsolete';
        row.resolvedAt = new Date().toISOString();
        return sendJson(res, 409, { status: 409, code: 'STALE', current: buildQuantityCurrentTarget(post, row.linePosition) }, 'application/problem+json; charset=utf-8');
      }
      const line = post.recipe.ingredients.find((l) => l.position === row.linePosition);
      line.amountText = row.proposedAmountText;
      line.unit = row.proposedUnitId ? UNITS.find((u) => u.id === row.proposedUnitId) ?? null : null;
      post.version += 1;
      post.updatedAt = new Date().toISOString();
      row.status = 'accepted';
      row.resolvedAt = new Date().toISOString();
      for (const other of mockQuantitySuggestions.values()) {
        if (other.id !== row.id && other.postId === row.postId && other.linePosition === row.linePosition && other.status === 'open') {
          const same = other.proposedAmountText === row.proposedAmountText && other.proposedUnitId === row.proposedUnitId;
          other.status = same ? 'accepted' : 'obsolete';
          other.resolvedAt = row.resolvedAt;
        }
      }
      return sendJson(res, 200, { id: row.id, status: 'accepted', decisionNote: null, resolvedAt: row.resolvedAt });
    }
  }

  // MOCK T35: /api/public/feed, /api/member/feed, /api/public/members/{id}*, /api/member/members/{id}*
  if (method === 'GET' && url.pathname === '/api/public/feed') {
    if (consumeOneShot('feed-503')) {
      return sendJson(
        res,
        503,
        { status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Mock public feed unavailable' },
        'application/problem+json; charset=utf-8',
      );
    }
    const items = Array.from(mockPosts.values()).filter((p) => {
      const author = findAccountById(p.authorMemberId);
      return author?.verified && p.status === 'published' && p.visibility === 'public';
    });
    return sendJson(res, 200, paginateMockFeed(items, url, toMockPublicFeedItem));
  }

  if (method === 'GET' && url.pathname === '/api/member/feed') {
    if (consumeOneShot('following-503')) {
      return sendJson(
        res,
        503,
        { status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Mock following feed unavailable' },
        'application/problem+json; charset=utf-8',
      );
    }
    const authed = getAuthenticatedMockMember(req);
    if (!authed) {
      return sendJson(
        res,
        401,
        { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' },
        'application/problem+json; charset=utf-8',
      );
    }
    const items = Array.from(mockPosts.values()).filter((p) => {
      if (p.authorMemberId === authed.acc.id) return false;
      if (p.status !== 'published') return false;
      if (!mockFollowEdges.has(`${authed.acc.id}:${p.authorMemberId}`)) return false;
      if (p.visibility === 'public') return true;
      if (p.visibility === 'friends') return isMutualFriends(authed.acc.id, p.authorMemberId);
      return false;
    });
    return sendJson(res, 200, paginateMockFeed(items, url, toMockMemberFeedItem));
  }

  const publicMemberProfileMatch = /^\/api\/public\/members\/([1-9]\d*)(?:\/(posts))?$/.exec(url.pathname);
  if (method === 'GET' && publicMemberProfileMatch) {
    const targetId = Number.parseInt(publicMemberProfileMatch[1], 10);
    const sub = publicMemberProfileMatch[2] ?? '';
    const targetAcc = findAccountById(targetId);
    const publicCount = targetAcc && targetAcc.verified ? countPublicPublishedPosts(targetId) : 0;
    if (!targetAcc || !targetAcc.verified || publicCount === 0) {
      return sendJson(
        res,
        404,
        { status: 404, code: 'NOT_FOUND', detail: 'Thành viên không tồn tại hoặc không khả dụng.' },
        'application/problem+json; charset=utf-8',
      );
    }
    if (!sub) {
      return sendJson(res, 200, {
        id: targetAcc.id,
        displayName: targetAcc.displayName,
        publicPostCount: publicCount,
      });
    }
    if (consumeOneShot('profile-posts-503')) {
      return sendJson(
        res,
        503,
        { status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Mock profile posts unavailable' },
        'application/problem+json; charset=utf-8',
      );
    }
    const items = Array.from(mockPosts.values()).filter(
      (p) => p.authorMemberId === targetId && p.status === 'published' && p.visibility === 'public',
    );
    return sendJson(res, 200, paginateMockFeed(items, url, toMockPublicFeedItem));
  }

  const memberTargetMatch = /^\/api\/member\/members\/([1-9]\d*)\/(posts|relation|follow)$/.exec(url.pathname);
  if (memberTargetMatch) {
    const targetId = Number.parseInt(memberTargetMatch[1], 10);
    const action = memberTargetMatch[2];
    const authed = getAuthenticatedMockMember(req);

    if ((action === 'follow') && (method === 'PUT' || method === 'DELETE')) {
      if (!requireMockMemberCsrf(req, res)) return;
      if (consumeOneShot('follow-401')) {
        if (authed) {
          memberSessions.delete(authed.sid);
        }
        return sendJson(
          res,
          401,
          { status: 401, code: 'UNAUTHORIZED', detail: 'Session expired' },
          'application/problem+json; charset=utf-8',
        );
      }
      if (!authed) {
        return sendJson(
          res,
          401,
          { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' },
          'application/problem+json; charset=utf-8',
        );
      }
      if (consumeOneShot('follow-429')) {
        res.writeHead(429, {
          'Content-Type': 'application/problem+json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': '30',
        });
        res.end(JSON.stringify({ status: 429, code: 'TOO_MANY_REQUESTS', detail: 'Rate limit' }));
        return;
      }
      if (consumeOneShot('follow-503')) {
        return sendJson(
          res,
          503,
          { status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Mock follow unavailable' },
          'application/problem+json; charset=utf-8',
        );
      }
      if (method === 'PUT') {
        if (authed.acc.id === targetId) {
          return sendJson(
            res,
            400,
            { status: 400, code: 'CANNOT_FOLLOW_SELF', detail: 'Không thể tự theo dõi chính mình.' },
            'application/problem+json; charset=utf-8',
          );
        }
        const targetAcc = findAccountById(targetId);
        if (!targetAcc || !targetAcc.verified || !hasPublicPublishedPost(targetId)) {
          return sendJson(
            res,
            404,
            { status: 404, code: 'NOT_FOUND', detail: 'Thành viên không tồn tại hoặc không khả dụng.' },
            'application/problem+json; charset=utf-8',
          );
        }
        mockFollowEdges.add(`${authed.acc.id}:${targetId}`);
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        res.end();
        return;
      }
      mockFollowEdges.delete(`${authed.acc.id}:${targetId}`);
      res.writeHead(204, { 'Cache-Control': 'no-store' });
      res.end();
      return;
    }

    if (!authed) {
      return sendJson(
        res,
        401,
        { status: 401, code: 'UNAUTHORIZED', detail: 'Unauthorized' },
        'application/problem+json; charset=utf-8',
      );
    }

    if (action === 'relation' && method === 'GET') {
      const targetAcc = findAccountById(targetId);
      if (!targetAcc || !targetAcc.verified || !hasPublicPublishedPost(targetId)) {
        return sendJson(
          res,
          404,
          { status: 404, code: 'NOT_FOUND', detail: 'Thành viên không tồn tại hoặc không khả dụng.' },
          'application/problem+json; charset=utf-8',
        );
      }
      if (authed.acc.id === targetId) {
        return sendJson(res, 200, { following: false, followedBy: false, mutual: false, self: true });
      }
      const following = mockFollowEdges.has(`${authed.acc.id}:${targetId}`);
      const followedBy = mockFollowEdges.has(`${targetId}:${authed.acc.id}`);
      return sendJson(res, 200, {
        following,
        followedBy,
        mutual: following && followedBy,
        self: false,
      });
    }

    if (action === 'posts' && method === 'GET') {
      if (consumeOneShot('profile-posts-503')) {
        return sendJson(
          res,
          503,
          { status: 503, code: 'SERVICE_UNAVAILABLE', detail: 'Mock member profile posts unavailable' },
          'application/problem+json; charset=utf-8',
        );
      }
      const targetAcc = findAccountById(targetId);
      const isSelf = authed.acc.id === targetId;
      const canView =
        targetAcc &&
        targetAcc.verified &&
        (isSelf || hasPublicPublishedPost(targetId) || isMutualFriends(authed.acc.id, targetId));
      if (!canView) {
        return sendJson(
          res,
          404,
          { status: 404, code: 'NOT_FOUND', detail: 'Thành viên không tồn tại hoặc không khả dụng.' },
          'application/problem+json; charset=utf-8',
        );
      }
      const items = Array.from(mockPosts.values()).filter((p) => {
        if (p.authorMemberId !== targetId) return false;
        if (isSelf) return p.status === 'published' || p.status === 'hidden';
        if (p.status !== 'published') return false;
        if (p.visibility === 'public') return true;
        if (p.visibility === 'friends') return isMutualFriends(authed.acc.id, targetId);
        return false;
      });
      return sendJson(res, 200, paginateMockFeed(items, url, toMockMemberFeedItem));
    }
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

  if (method === 'POST' && url.pathname === '/api/auth/login') {
    if (req.headers['x-xsrf-token'] !== 'e2e-csrf-token') {
      return sendJson(
        res,
        403,
        { status: 403, code: 'FORBIDDEN', detail: 'Invalid CSRF token' },
        'application/problem+json; charset=utf-8',
      );
    }
    const body = await readJsonBody(req);
    if (body?.username !== 'e2e-admin' || body?.password !== 'e2e-test-pass-15ch') {
      return sendJson(
        res,
        401,
        { status: 401, code: 'UNAUTHORIZED', detail: 'Invalid credentials' },
        'application/problem+json; charset=utf-8',
      );
    }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Set-Cookie': 'JSESSIONID=e2e-admin-session; Path=/; HttpOnly; SameSite=Lax',
    });
    res.end(JSON.stringify({ username: 'e2e-admin', roles: ['ROLE_ADMIN'] }));
    return;
  }

  if (method === 'POST' && url.pathname === '/api/auth/logout') {
    res.writeHead(204, {
      'Set-Cookie': 'JSESSIONID=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax',
    });
    res.end();
    return;
  }

  if (method === 'GET' && url.pathname === '/api/auth/me') {
    if ((req.headers.cookie ?? '').includes('JSESSIONID=e2e-admin-session')) {
      return sendJson(res, 200, { username: 'e2e-admin', roles: ['ROLE_ADMIN'] });
    }
    return sendJson(
      res,
      401,
      { status: 401, code: 'UNAUTHORIZED', detail: 'Not authenticated' },
      'application/problem+json; charset=utf-8',
    );
  }

  if (url.pathname.startsWith('/api/admin/')) {
    if (!(req.headers.cookie ?? '').includes('JSESSIONID=e2e-admin-session')) {
      return sendJson(
        res,
        401,
        { status: 401, code: 'UNAUTHORIZED', detail: 'Not authenticated' },
        'application/problem+json; charset=utf-8',
      );
    }
    const sugRoute = /^\/api\/admin\/suggestions(?:\/([1-9]\d*)(?:\/(decision|obsolete))?)?$/.exec(url.pathname);
    if (sugRoute) {
      if (method === 'GET' && !sugRoute[1]) {
        const st = url.searchParams.get('status') ?? 'open';
        const kd = url.searchParams.get('kind');
        const filtered = [...mockSuggestions.values()]
          .filter((r) => r.status === st && (!kd || r.kind === kd))
          .sort((a, b) => st === 'open' ? (a.createdAt.localeCompare(b.createdAt) || a.id - b.id) : (b.createdAt.localeCompare(a.createdAt) || b.id - a.id));
        const sizeRaw = Number.parseInt(url.searchParams.get('size') ?? '20', 10);
        const size = Number.isInteger(sizeRaw) && sizeRaw >= 1 && sizeRaw <= 50 ? sizeRaw : 20;
        const cursor = url.searchParams.get('cursor');
        let startIdx = 0;
        if (cursor) {
          const decodedId = Number.parseInt(Buffer.from(cursor, 'base64url').toString('utf8'), 10);
          const idx = filtered.findIndex((x) => x.id === decodedId);
          startIdx = idx >= 0 ? idx + 1 : filtered.length;
        }
        const slice = filtered.slice(startIdx, startIdx + size);
        const hasMore = startIdx + size < filtered.length;
        const nextCursor = hasMore && slice.length > 0 ? Buffer.from(String(slice.at(-1).id), 'utf8').toString('base64url') : null;
        return sendJson(res, 200, { items: slice.map(toMockAdminSuggestionDto), nextCursor, hasMore });
      }
      const row = mockSuggestions.get(Number(sugRoute[1]));
      if (!row) return sendJson(res, 404, { status: 404, code: 'NOT_FOUND', detail: 'Không tìm thấy đề xuất.' }, 'application/problem+json; charset=utf-8');
      if (method === 'GET' && !sugRoute[2]) {
        let target = null;
        let stale = false;
        if (row.kind === 'new_ingredient') {
          stale = findCollidingIngredientId(row.proposedValue, row.proposedValueEn) !== null;
        } else {
          target = suggestionTargetSnapshot(row.kind, row.targetId);
          if (!target) stale = true;
          else {
            const cur = row.lang === 'vi' ? target.nameVi : target.nameEn;
            stale = row.baseVersion !== target.version || row.baseValue !== cur;
          }
        }
        return sendJson(res, 200, { ...toMockAdminSuggestionDto(row), target, stale });
      }
      if (method === 'POST' && sugRoute[2] === 'obsolete') {
        if (req.headers['x-xsrf-token'] !== 'e2e-csrf-token') return sendJson(res, 403, { code: 'FORBIDDEN' }, 'application/problem+json; charset=utf-8');
        if (row.status !== 'open') return sendJson(res, 409, { status: 409, code: 'ALREADY_DECIDED', detail: 'Đã xử lý' }, 'application/problem+json; charset=utf-8');
        row.status = 'obsolete';
        row.resolvedAt = new Date().toISOString();
        return sendJson(res, 200, { id: row.id, status: 'obsolete', approvedValue: null, createdTargetId: null, resolvedAt: row.resolvedAt });
      }
      if (method === 'POST' && sugRoute[2] === 'decision') {
        if (req.headers['x-xsrf-token'] !== 'e2e-csrf-token') return sendJson(res, 403, { code: 'FORBIDDEN' }, 'application/problem+json; charset=utf-8');
        const input = await readJsonBody(req);
        if (input?.decision !== 'accept' && input?.decision !== 'reject') return sendJson(res, 400, { code: 'INVALID_PARAMETER' }, 'application/problem+json; charset=utf-8');
        if (input.decision === 'reject' && (typeof input?.note !== 'string' || !input.note.trim() || Array.from(input.note.trim()).length > 500 || input.note.includes('<') || input.note.includes('>'))) {
          return sendJson(res, 400, { status: 400, code: 'INVALID_PARAMETER', detail: 'Lý do từ chối không hợp lệ' }, 'application/problem+json; charset=utf-8');
        }
        if (row.status !== 'open') return sendJson(res, 409, { status: 409, code: 'ALREADY_DECIDED', detail: 'Đã xử lý' }, 'application/problem+json; charset=utf-8');
        row.resolvedAt = new Date().toISOString();
        if (input.decision === 'reject') {
          row.status = 'rejected';
          row.decisionNote = input.note.trim();
          return sendJson(res, 200, { id: row.id, status: 'rejected', approvedValue: null, createdTargetId: null, resolvedAt: row.resolvedAt });
        }
        if (row.kind === 'new_ingredient') {
          const collidingId = findCollidingIngredientId(row.proposedValue, row.proposedValueEn);
          if (collidingId) {
            return sendJson(res, 409, { status: 409, code: 'ALREADY_EXISTS', detail: 'Nguyên liệu đã tồn tại', current: suggestionTargetSnapshot('rename_ingredient', collidingId) }, 'application/problem+json; charset=utf-8');
          }
          const slug = `ing-${row.id}`;
          INGREDIENTS.push({ id: slug, name: { vi: row.proposedValue, en: row.proposedValueEn }, aliases: [], defaultAvailable: false });
          ingredientVersions.set(slug, 0);
          row.status = 'accepted';
          row.approvedValue = `${row.proposedValue} / ${row.proposedValueEn}`;
          return sendJson(res, 200, { id: row.id, status: 'accepted', approvedValue: row.approvedValue, createdTargetId: slug, resolvedAt: row.resolvedAt });
        }
        const snap = suggestionTargetSnapshot(row.kind, row.targetId);
        if (!snap || row.baseVersion !== snap.version) {
          return sendJson(res, 409, { status: 409, code: 'STALE', detail: 'Dữ liệu mục tiêu đã thay đổi', current: snap }, 'application/problem+json; charset=utf-8');
        }
        if (row.kind === 'rename_ingredient') {
          const ing = INGREDIENTS.find((i) => i.id === row.targetId);
          if (row.lang === 'vi') ing.name.vi = row.proposedValue; else ing.name.en = row.proposedValue;
          ingredientVersions.set(ing.id, snap.version + 1);
        } else {
          const u = UNITS.find((item) => item.id === row.targetId);
          if (row.lang === 'vi') u.name.vi = row.proposedValue; else u.name.en = row.proposedValue;
          unitVersions.set(u.id, snap.version + 1);
        }
        row.status = 'accepted';
        row.approvedValue = row.proposedValue;
        return sendJson(res, 200, { id: row.id, status: 'accepted', approvedValue: row.approvedValue, createdTargetId: null, resolvedAt: row.resolvedAt });
      }
    }

    const reportRoute = /^\/api\/admin\/reports(?:\/([1-9]\d*)(?:\/(decision))?)?$/.exec(url.pathname);
    const unhideRoute = /^\/api\/admin\/(posts|comments)\/([1-9]\d*)\/unhide$/.exec(url.pathname);
    const target = r => {
      const post = mockPosts.get(r.postId);
      const comment = r.targetType === 'comment' ? post?.comments?.find(c => c.id === r.targetId) : null;
      return { post, content: comment ?? post };
    };
    const reportItem = r => {
      const { post, content } = target(r);
      return { id: r.id, targetType: r.targetType, reason: r.reason, createdAt: r.createdAt, status: r.status,
        reporterCount: [...mockReports.values()].filter(x => x.targetType === r.targetType && x.targetId === r.targetId && x.status === 'open').length,
        target: { postId: r.postId, commentId: r.targetType === 'comment' ? r.targetId : null, excerpt: [...(content?.body ?? '')].slice(0, 200).join(''), authorDisplayName: content?.author?.displayName ?? post?.authorDisplayName, visibility: post?.visibility, contentStatus: content?.status } };
    };
    if (reportRoute && method === 'GET') {
      if (!reportRoute[1]) {
        const items = [...mockReports.values()].filter(r => r.status === (url.searchParams.get('status') ?? 'open') && (!url.searchParams.has('type') || r.targetType === url.searchParams.get('type'))).map(reportItem);
        return sendJson(res, 200, { items, nextCursor: null, hasMore: false });
      }
      const r = mockReports.get(Number(reportRoute[1]));
      if (!r) return sendJson(res, 404, { code: 'NOT_FOUND' });
      return sendJson(res, 200, { report: reportItem(r), body: target(r).content?.body, reports: [...mockReports.values()].filter(x => x.targetType === r.targetType && x.targetId === r.targetId), decisions: mockReportDecisions.filter(x => x.targetType === r.targetType && x.targetId === r.targetId).map(({ actor, action, detail, createdAt }) => ({ actor, action, detail, createdAt })) });
    }
    if ((reportRoute?.[2] || unhideRoute) && method === 'POST') {
      if (req.headers['x-xsrf-token'] !== 'e2e-csrf-token') return sendJson(res, 403, { code: 'FORBIDDEN' });
      const input = await readJsonBody(req);
      const decision = unhideRoute ? 'unhide' : input?.decision;
      if (!['hide', 'dismiss', 'unhide'].includes(decision) || (decision !== 'dismiss' && (typeof input?.note !== 'string' || !input.note.trim())) || (input?.note != null && (typeof input.note !== 'string' || [...input.note].length > 500 || input.note.includes('<') || input.note.includes('>')))) return sendJson(res, 400, { code: 'INVALID_PARAMETER' });
      if (unhideRoute) {
        const id = Number(unhideRoute[2]);
        const content = unhideRoute[1] === 'posts' ? mockPosts.get(id) : [...mockPosts.values()].flatMap(p => p.comments ?? []).find(c => c.id === id);
        if (!content) return sendJson(res, 404, { code: 'NOT_FOUND' });
        if (content.status !== 'hidden') return sendJson(res, 409, { code: 'NOT_HIDDEN' });
        content.status = unhideRoute[1] === 'posts' ? 'published' : 'visible'; content.updatedAt = new Date().toISOString();
        mockReportDecisions.push({ targetType: unhideRoute[1] === 'posts' ? 'post' : 'comment', targetId: id, actor: 'admin', action: 'report.unhide', detail: input.note, createdAt: content.updatedAt });
      } else {
        const r = mockReports.get(Number(reportRoute[1]));
        if (!r) return sendJson(res, 404, { code: 'NOT_FOUND' });
        if (r.status !== 'open') return sendJson(res, 409, { code: 'ALREADY_DECIDED' });
        const { content } = target(r);
        mockReportDecisions.push({ targetType: r.targetType, targetId: r.targetId, actor: 'admin', action: `report.${decision === 'hide' && content?.status !== 'deleted' ? 'hide' : 'dismiss'}`, detail: input.note ?? null, createdAt: new Date().toISOString() });
        if (decision === 'hide' && content && content.status !== 'deleted') { content.status = 'hidden'; content.updatedAt = new Date().toISOString(); }
        for (const row of mockReports.values()) if (row.targetType === r.targetType && row.targetId === r.targetId && row.status === 'open') Object.assign(row, { status: decision === 'hide' && content?.status !== 'deleted' ? 'actioned' : 'dismissed', resolvedAt: new Date().toISOString(), resolvedBy: 'admin', decisionNote: input.note ?? null });
      }
      res.writeHead(200, { 'Cache-Control': 'no-store' }); return res.end();
    }
    const adminRecipe = {
      ...RECIPES[0],
      status: 'approved',
      reviewNotes: ['Mock note'],
      version: 1,
    };
    const dailyBuckets = [
      { date: '2026-12-15', periodStartUtc: '2026-12-14T17:00:00Z', views: 5 },
      { date: '2026-12-16', periodStartUtc: '2026-12-15T17:00:00Z', views: 12 },
    ];
    if (method === 'GET' && url.pathname === '/api/admin/dashboard') {
      return sendJson(res, 200, {
        generatedAt: '2026-12-21T04:00:00Z',
        timezone: 'Asia/Ho_Chi_Minh',
        recipes: {
          status: 'ok',
          data: { draft: 0, pendingReview: 0, approved: 3, rejected: 0, withdrawn: 0, total: 3, pendingCount: 0 },
        },
        catalog: { status: 'ok', data: { ingredients: 10, units: 6, cuisines: 3 } },
        recentEdits: {
          status: 'ok',
          data: [{ id: adminRecipe.id, title: adminRecipe.title, status: 'approved', cuisine: adminRecipe.cuisine, updatedAt: adminRecipe.updatedAt }],
        },
        views: {
          status: 'ok',
          windowDays: 7,
          timezone: 'Asia/Ho_Chi_Minh',
          totalViews: 17,
          topRecipes: [{ id: adminRecipe.id, title: adminRecipe.title, status: 'approved', views: 17 }],
        },
      });
    }
    if (method === 'GET' && (url.pathname === '/api/admin/recipes' || url.pathname === '/api/admin/review-queue')) {
      return sendJson(res, 200, {
        items: [{ id: adminRecipe.id, title: adminRecipe.title, status: 'approved', cuisine: adminRecipe.cuisine, updatedAt: adminRecipe.updatedAt, version: 1, views7d: 17 }],
        total: 1,
      });
    }
    if (method === 'GET' && url.pathname === `/api/admin/recipes/${adminRecipe.id}`) {
      return sendJson(res, 200, adminRecipe);
    }
    if (method === 'GET' && url.pathname === '/api/admin/ingredients') {
      return sendJson(res, 200, {
        items: INGREDIENTS.map((ing) => ({ ...ing, recipeCount: 1, version: 1 })),
        total: INGREDIENTS.length,
      });
    }
    if (method === 'GET' && url.pathname === '/api/admin/units') {
      return sendJson(res, 200, {
        items: UNITS.map((u) => ({ ...u, recipeCount: 1, version: 1 })),
        total: UNITS.length,
      });
    }
    if (method === 'GET' && url.pathname === '/api/admin/cuisines') {
      return sendJson(res, 200, {
        items: CUISINES.map((c) => ({ ...c, recipeCount: 1, version: 1 })),
        total: CUISINES.length,
      });
    }
    if (method === 'GET' && url.pathname === '/api/admin/audit') {
      return sendJson(res, 200, {
        items: [{
          id: 1,
          actor: 'e2e-admin',
          action: 'RECIPE_APPROVE',
          targetType: 'recipe',
          targetId: adminRecipe.id,
          reason: null,
          before: null,
          after: null,
          changedFields: ['status'],
          summary: 'Approved recipe',
          createdAt: '2026-12-20T10:00:00Z',
        }],
        total: 1,
      });
    }
    if (method === 'GET' && url.pathname === '/api/admin/analytics/recipes') {
      return sendJson(res, 200, {
        generatedAt: '2026-12-21T04:00:00Z',
        timezone: 'Asia/Ho_Chi_Minh',
        from: '2026-12-15',
        to: '2026-12-21',
        rangeStartUtc: '2026-12-14T17:00:00Z',
        rangeEndUtcExclusive: '2026-12-21T17:00:00Z',
        measurementStatus: 'ok',
        totalViews: 17,
        daily: dailyBuckets,
        topRecipes: [{ id: adminRecipe.id, title: adminRecipe.title, status: 'approved', cuisine: adminRecipe.cuisine, views: 17, measurementStatus: 'ok' }],
      });
    }
    if (method === 'GET' && url.pathname === `/api/admin/analytics/recipes/${adminRecipe.id}`) {
      return sendJson(res, 200, {
        generatedAt: '2026-12-21T04:00:00Z',
        timezone: 'Asia/Ho_Chi_Minh',
        from: '2026-12-15',
        to: '2026-12-21',
        rangeStartUtc: '2026-12-14T17:00:00Z',
        rangeEndUtcExclusive: '2026-12-21T17:00:00Z',
        recipe: { id: adminRecipe.id, title: adminRecipe.title, status: 'approved', cuisine: adminRecipe.cuisine, updatedAt: adminRecipe.updatedAt },
        measurementStatus: 'ok',
        totalViews: 17,
        daily: dailyBuckets,
      });
    }
    if (method === 'GET' && url.pathname === '/api/admin/policies') {
      return sendJson(res, 200, {
        items: ['terms', 'privacy'].map((t) => {
          const pub = getPolicyLatestByStatus(t, 'published');
          const drf = getPolicyLatestByStatus(t, 'draft');
          return {
            type: t,
            pageVersion: policyState[t].pageVersion,
            published: pub
              ? {
                  id: pub.id,
                  title: pub.title,
                  versionNumber: pub.versionNumber,
                  effectiveFrom: pub.effectiveFrom,
                  publishedBy: pub.publishedBy,
                  publishedAt: pub.publishedAt,
                }
              : null,
            draft: drf
              ? {
                  id: drf.id,
                  title: drf.title,
                  updatedAt: drf.updatedAt,
                  createdBy: drf.createdBy,
                }
              : null,
          };
        }),
      });
    }
    const policyAdminMatch = /^\/api\/admin\/policies\/(terms|privacy)(?:\/(versions|draft|publish)(?:\/(\d+))?)?$/.exec(
      url.pathname,
    );
    if (policyAdminMatch) {
      const pType = policyAdminMatch[1];
      const sub = policyAdminMatch[2] ?? '';
      const verIdStr = policyAdminMatch[3] ?? '';
      const page = policyState[pType];
      if (method === 'GET' && !sub) {
        if (faultMode === 'admin-policy-detail-503') {
          return sendJson(
            res,
            503,
            { status: 503, code: 'UNAVAILABLE', detail: 'Mock admin policy unavailable' },
            'application/problem+json; charset=utf-8',
          );
        }
        return sendJson(res, 200, buildAdminPolicyDetail(pType));
      }
      if (method === 'GET' && sub === 'versions' && !verIdStr) {
        const p = Number.parseInt(url.searchParams.get('page') ?? '0', 10) || 0;
        const s = Number.parseInt(url.searchParams.get('size') ?? '10', 10) || 10;
        const sorted = [...page.versions].sort((a, b) => b.id - a.id);
        return sendJson(res, 200, {
          items: sorted.slice(p * s, p * s + s),
          total: sorted.length,
        });
      }
      if (method === 'GET' && sub === 'versions' && verIdStr) {
        if (faultMode === 'admin-policy-version-503') {
          return sendJson(
            res,
            503,
            { status: 503, code: 'UNAVAILABLE', detail: 'Mock admin policy version unavailable' },
            'application/problem+json; charset=utf-8',
          );
        }
        const vid = Number.parseInt(verIdStr, 10);
        const found = page.versions.find((v) => v.id === vid);
        if (!found) {
          return sendJson(res, 404, { status: 404, code: 'NOT_FOUND', detail: 'Version not found' });
        }
        return sendJson(res, 200, found);
      }
      if ((method === 'PUT' && sub === 'draft') || (method === 'POST' && sub === 'publish')) {
        if (req.headers['x-xsrf-token'] !== 'e2e-csrf-token') {
          return sendJson(
            res,
            403,
            { status: 403, code: 'FORBIDDEN', detail: 'Invalid CSRF token' },
            'application/problem+json; charset=utf-8',
          );
        }
        const body = await readJsonBody(req);
        if (body?.version !== page.pageVersion) {
          return sendJson(
            res,
            409,
            { status: 409, code: 'STALE_VERSION', detail: 'Nội dung đã thay đổi. Hãy xem lại trước khi tiếp tục.' },
            'application/problem+json; charset=utf-8',
          );
        }
        const now = new Date().toISOString();
        page.pageVersion += 1;
        const existingDraft = getPolicyLatestByStatus(pType, 'draft');
        if (sub === 'draft') {
          if (existingDraft) {
            existingDraft.title = String(body.title ?? '').trim();
            existingDraft.bodyMarkdown = String(body.bodyMarkdown ?? '');
            existingDraft.changeSummary = body.changeSummary ? String(body.changeSummary).trim() : null;
            existingDraft.updatedAt = now;
            existingDraft.version += 1;
          } else {
            page.versions.push({
              id: policyNextVersionId++,
              type: pType,
              locale: 'vi',
              title: String(body.title ?? '').trim(),
              bodyMarkdown: String(body.bodyMarkdown ?? ''),
              changeSummary: body.changeSummary ? String(body.changeSummary).trim() : null,
              status: 'draft',
              versionNumber: null,
              effectiveFrom: null,
              createdBy: 'e2e-admin',
              publishedBy: null,
              publishedAt: null,
              createdAt: now,
              updatedAt: now,
              version: 0,
            });
          }
          return sendJson(res, 200, buildAdminPolicyDetail(pType));
        }

        const prevPub = getPolicyLatestByStatus(pType, 'published');
        const nextNum =
          page.versions.reduce((max, v) => (v.versionNumber && v.versionNumber > max ? v.versionNumber : max), 0) + 1;
        if (prevPub) {
          prevPub.status = 'superseded';
          prevPub.updatedAt = now;
          prevPub.version += 1;
        }
        if (existingDraft) {
          existingDraft.title = String(body.title ?? '').trim();
          existingDraft.bodyMarkdown = String(body.bodyMarkdown ?? '');
          existingDraft.changeSummary = body.changeSummary ? String(body.changeSummary).trim() : null;
          existingDraft.status = 'published';
          existingDraft.versionNumber = nextNum;
          existingDraft.effectiveFrom = now;
          existingDraft.publishedBy = 'e2e-admin';
          existingDraft.publishedAt = now;
          existingDraft.updatedAt = now;
          existingDraft.version += 1;
        } else {
          page.versions.push({
            id: policyNextVersionId++,
            type: pType,
            locale: 'vi',
            title: String(body.title ?? '').trim(),
            bodyMarkdown: String(body.bodyMarkdown ?? ''),
            changeSummary: body.changeSummary ? String(body.changeSummary).trim() : null,
            status: 'published',
            versionNumber: nextNum,
            effectiveFrom: now,
            createdBy: 'e2e-admin',
            publishedBy: 'e2e-admin',
            publishedAt: now,
            createdAt: now,
            updatedAt: now,
            version: 0,
          });
        }
        return sendJson(res, 200, buildAdminPolicyDetail(pType));
      }
    }
  }

  if (method === 'GET' && url.pathname === '/api/public/policies') {
    if (faultMode === 'policy-503') {
      return sendJson(
        res,
        503,
        { status: 503, code: 'UNAVAILABLE', detail: 'Mock policy unavailable' },
        'application/problem+json; charset=utf-8',
      );
    }
    const items = ['terms', 'privacy']
      .map((t) => getPolicyLatestByStatus(t, 'published'))
      .filter(Boolean)
      .map((pub) => ({
        type: pub.type,
        title: pub.title,
        versionNumber: pub.versionNumber,
        effectiveFrom: pub.effectiveFrom,
      }));
    return sendJson(res, 200, { items });
  }

  if (method === 'GET' && url.pathname.startsWith('/api/public/policies/')) {
    const pType = decodeURIComponent(url.pathname.slice('/api/public/policies/'.length));
    if (consumeOneShot('policy-503')) {
      return sendJson(
        res,
        503,
        { status: 503, code: 'UNAVAILABLE', detail: 'Mock policy unavailable' },
        'application/problem+json; charset=utf-8',
      );
    }
    if (pType !== 'terms' && pType !== 'privacy') {
      return sendJson(res, 404, { status: 404, code: 'NOT_FOUND', detail: 'Policy not found' });
    }
    const pub = getPolicyLatestByStatus(pType, 'published');
    if (!pub) {
      return sendJson(res, 404, { status: 404, code: 'NOT_FOUND', detail: 'Policy not published' });
    }
    return sendJson(res, 200, {
      type: pub.type,
      locale: pub.locale,
      title: pub.title,
      bodyMarkdown: pub.bodyMarkdown,
      versionNumber: pub.versionNumber,
      effectiveFrom: pub.effectiveFrom,
    });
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

  if (method === 'GET' && url.pathname === '/api/public/recipes/ids') {
    return sendJson(res, 200, RECIPES.map((recipe) => ({ id: recipe.id })));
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
        WEB_ORIGIN: `http://${HOST}:${WEB_PORT}`,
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
