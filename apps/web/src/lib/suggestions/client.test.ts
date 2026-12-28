import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminApiError } from '@/lib/admin/clientAuth';
import { MemberApiError } from '@/lib/member/client';
import {
  MAX_INGREDIENT_SUGGESTION_LENGTH,
  MAX_UNIT_SUGGESTION_LENGTH,
  SuggestionAdminError,
  buildSuggestIngredientHref,
  codePointLength,
  collapseWhitespaceNfc,
  decideAdminSuggestion,
  formatSuggestionRelativeTime,
  isAdminSuggestionDetail,
  isAdminSuggestionPage,
  isDecisionResult,
  isMemberSuggestionPage,
  isSuggestionReceipt,
  listMySuggestions,
  markAdminSuggestionObsolete,
  maxSuggestionLengthForKind,
  parseRetryAfterSecondsHeader,
  sanitizeIngredientPrefill,
  submitNewIngredientSuggestion,
  submitRenameSuggestion,
  validDecisionNote,
  validSuggestionName,
} from './client';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('catalog suggestions validation & helpers', () => {
  it('counts Unicode code points, normalizes NFC whitespace, and validates name limits', () => {
    expect(MAX_INGREDIENT_SUGGESTION_LENGTH).toBe(150);
    expect(MAX_UNIT_SUGGESTION_LENGTH).toBe(100);
    expect(maxSuggestionLengthForKind('new_ingredient')).toBe(150);
    expect(maxSuggestionLengthForKind('rename_ingredient')).toBe(150);
    expect(maxSuggestionLengthForKind('rename_unit')).toBe(100);

    expect(codePointLength('😀')).toBe(1);
    expect('😀'.repeat(100).length).toBe(200);
    expect(codePointLength('😀'.repeat(100))).toBe(100);
    expect(codePointLength('😀'.repeat(150))).toBe(150);
    expect(collapseWhitespaceNfc('  Ca\u0300\t\nchua  ')).toBe('Cà chua');

    expect(validSuggestionName('   ')).toEqual({ ok: false, reason: 'empty' });
    expect(validSuggestionName('  ' + '😀'.repeat(100) + '  ', MAX_UNIT_SUGGESTION_LENGTH)).toEqual({
      ok: true,
      collapsed: '😀'.repeat(100),
    });
    expect(validSuggestionName('😀'.repeat(101), MAX_UNIT_SUGGESTION_LENGTH)).toEqual({
      ok: false,
      reason: 'too_long',
    });
    expect(validSuggestionName('Ca\u0300'.repeat(50), MAX_UNIT_SUGGESTION_LENGTH)).toEqual({
      ok: true,
      collapsed: 'Cà'.repeat(50),
    });
    expect(validSuggestionName('😀'.repeat(150), MAX_INGREDIENT_SUGGESTION_LENGTH)).toEqual({
      ok: true,
      collapsed: '😀'.repeat(150),
    });
    expect(validSuggestionName('😀'.repeat(151), MAX_INGREDIENT_SUGGESTION_LENGTH)).toEqual({
      ok: false,
      reason: 'too_long',
    });
    expect(validSuggestionName('Rau\u0000ngổ')).toEqual({ ok: false, reason: 'invalid_chars' });
    expect(validSuggestionName('Rau\u200Bngổ')).toEqual({ ok: false, reason: 'invalid_chars' });
  });

  it('validates admin decision notes including 500 code-point boundary and forbidden chars', () => {
    expect(validDecisionNote('', false)).toBe(true);
    expect(validDecisionNote('   ', true)).toBe(false);
    expect(validDecisionNote('😀'.repeat(500), true)).toBe(true);
    expect(validDecisionNote('😀'.repeat(501), true)).toBe(false);
    expect(validDecisionNote('<script>', true)).toBe(false);
    expect(validDecisionNote('a>b', false)).toBe(false);
    expect(validDecisionNote('bad\u0007note', true)).toBe(false);
  });

  it('parses Retry-After integer seconds and HTTP-date headers accurately', () => {
    const now = Date.UTC(2026, 11, 28, 12, 0, 0);
    expect(parseRetryAfterSecondsHeader(null, now)).toBeUndefined();
    expect(parseRetryAfterSecondsHeader(' 73 ', now)).toBe(73);
    expect(parseRetryAfterSecondsHeader('0', now)).toBe(0);
    expect(parseRetryAfterSecondsHeader('Mon, 28 Dec 2026 12:01:13 GMT', now)).toBe(73);
    expect(parseRetryAfterSecondsHeader('Mon, 28 Dec 2026 11:59:00 GMT', now)).toBe(0);
    expect(parseRetryAfterSecondsHeader('invalid', now)).toBeUndefined();
  });

  it('sanitizes and clamps ?ingredient prefill URLs and formats relative time deterministically', () => {
    expect(sanitizeIngredientPrefill('  Rau\u0000  ngổ  ')).toBe('Rau ngổ');
    expect(codePointLength(sanitizeIngredientPrefill('😀'.repeat(200)))).toBe(150);
    expect(buildSuggestIngredientHref('vi', 'Rau ngổ')).toBe(
      '/vi/suggestions?ingredient=Rau%20ng%E1%BB%95',
    );
    expect(buildSuggestIngredientHref('en', '   ')).toBe('/en/suggestions');

    const base = Date.UTC(2026, 11, 28, 12, 0, 0);
    expect(formatSuggestionRelativeTime('2026-12-28T11:55:00Z', 'vi', null)).toBe(
      '2026-12-28T11:55:00Z',
    );
    expect(formatSuggestionRelativeTime('2026-12-28T11:55:00Z', 'vi', base)).toContain('5');
  });

  it('validates API response guards strictly', () => {
    expect(isSuggestionReceipt({ id: 1, status: 'open', kind: 'new_ingredient' })).toBe(true);
    expect(isSuggestionReceipt({ id: 0, status: 'open', kind: 'new_ingredient' })).toBe(false);
    expect(
      isMemberSuggestionPage({
        items: [
          {
            id: 10,
            kind: 'new_ingredient',
            targetId: null,
            lang: null,
            proposedValue: 'Rau ngổ',
            proposedValueEn: 'Rice paddy herb',
            status: 'open',
            decisionNote: null,
            resolvedAt: null,
            createdAt: '2026-12-28T10:00:00Z',
            approvedValue: null,
          },
        ],
        nextCursor: null,
        hasMore: false,
      }),
    ).toBe(true);
    expect(isMemberSuggestionPage({ items: [], nextCursor: null, hasMore: true })).toBe(false);
    expect(
      isAdminSuggestionPage({
        items: [
          {
            id: 10,
            kind: 'rename_ingredient',
            targetId: 'ca-chua',
            lang: 'vi',
            proposedValue: 'Cà chua bi',
            proposedValueEn: null,
            baseValue: 'Cà chua',
            baseVersion: 0,
            status: 'open',
            decisionNote: null,
            approvedValue: null,
            resolvedAt: null,
            createdAt: '2026-12-28T10:00:00Z',
            duplicateOpenCount: 2,
            submitter: { id: 5, displayName: 'Linh' },
          },
        ],
        nextCursor: null,
        hasMore: false,
      }),
    ).toBe(true);
    expect(
      isAdminSuggestionDetail({
        id: 10,
        kind: 'rename_ingredient',
        targetId: 'ca-chua',
        lang: 'vi',
        proposedValue: 'Cà chua bi',
        proposedValueEn: null,
        baseValue: 'Cà chua',
        baseVersion: 0,
        status: 'open',
        decisionNote: null,
        approvedValue: null,
        resolvedAt: null,
        createdAt: '2026-12-28T10:00:00Z',
        duplicateOpenCount: 2,
        submitter: null,
        target: { id: 'ca-chua', nameVi: 'Cà chua', nameEn: 'Tomato', version: 1 },
        stale: true,
      }),
    ).toBe(true);
    expect(
      isDecisionResult({
        id: 10,
        status: 'accepted',
        approvedValue: 'Cà chua bi',
        createdTargetId: null,
        resolvedAt: '2026-12-28T10:05:00Z',
      }),
    ).toBe(true);
  });
});

describe('catalog suggestions HTTP clients', () => {
  it('distinguishes 201 created vs 200 duplicate and preserves ALREADY_EXISTS existingId + 429 HTTP-date Retry-After', async () => {
    const fetchMock = vi
      .fn()
      // csrf
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ headerName: 'X-MEMBER-XSRF-TOKEN', token: 'tok' }), {
          status: 200,
        }),
      )
      // 201 created
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 1, status: 'open', kind: 'new_ingredient' }), {
          status: 201,
        }),
      )
      // csrf
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ headerName: 'X-MEMBER-XSRF-TOKEN', token: 'tok' }), {
          status: 200,
        }),
      )
      // 200 duplicate
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 1, status: 'open', kind: 'rename_unit' }), {
          status: 200,
        }),
      )
      // csrf
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ headerName: 'X-MEMBER-XSRF-TOKEN', token: 'tok' }), {
          status: 200,
        }),
      )
      // 400 ALREADY_EXISTS
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'ALREADY_EXISTS', existingId: 'ca-chua' }), {
          status: 400,
        }),
      )
      // csrf
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ headerName: 'X-MEMBER-XSRF-TOKEN', token: 'tok' }), {
          status: 200,
        }),
      )
      // 429 HTTP-date
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ code: 'TOO_MANY_OPEN_SUGGESTIONS' }), {
          status: 429,
          headers: { 'Retry-After': new Date(Date.now() + 73_000).toUTCString() },
        }),
      );

    vi.stubGlobal('fetch', fetchMock);

    await expect(
      submitNewIngredientSuggestion({ nameVi: 'Rau ngổ', nameEn: 'Rice paddy herb' }, 'vi'),
    ).resolves.toEqual({ created: true, receipt: { id: 1, status: 'open', kind: 'new_ingredient' } });

    await expect(
      submitRenameSuggestion(
        { kind: 'rename_unit', targetId: 'qua', lang: 'vi', value: 'trái' },
        'vi',
      ),
    ).resolves.toEqual({ created: false, receipt: { id: 1, status: 'open', kind: 'rename_unit' } });

    await expect(
      submitNewIngredientSuggestion({ nameVi: 'Cà chua', nameEn: 'Tomato' }, 'vi'),
    ).rejects.toMatchObject({
      status: 400,
      code: 'ALREADY_EXISTS',
      rawPayload: { code: 'ALREADY_EXISTS', existingId: 'ca-chua' },
    });

    try {
      await submitNewIngredientSuggestion({ nameVi: 'X', nameEn: 'Y' }, 'vi');
      expect.unreachable('should have thrown 429');
    } catch (err) {
      expect(err).toBeInstanceOf(MemberApiError);
      const me = err as MemberApiError;
      expect(me.status).toBe(429);
      expect(me.code).toBe('TOO_MANY_OPEN_SUGGESTIONS');
      expect(me.retryAfterSeconds).toBeGreaterThanOrEqual(72);
      expect(me.retryAfterSeconds).toBeLessThanOrEqual(74);
    }
  });

  it('throws MemberApiError on 401 listMySuggestions and SuggestionAdminError with current snapshot on 409', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ code: 'UNAUTHORIZED' }), { status: 401 }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 'adm-tok' }), {
            status: 200,
          }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              code: 'STALE',
              detail: 'Dữ liệu mục tiêu đã thay đổi.',
              current: { id: 'ca-chua', nameVi: 'Cà chua mới', nameEn: 'Tomato', version: 2 },
            }),
            { status: 409 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ headerName: 'X-XSRF-TOKEN', token: 'adm-tok' }), {
            status: 200,
          }),
        )
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              id: 5,
              status: 'obsolete',
              approvedValue: null,
              createdTargetId: null,
              resolvedAt: '2026-12-28T10:10:00Z',
            }),
            { status: 200 },
          ),
        ),
    );

    await expect(listMySuggestions({}, 'vi')).rejects.toMatchObject({ status: 401 });

    try {
      await decideAdminSuggestion(5, { decision: 'accept' });
      expect.unreachable('should throw 409');
    } catch (err) {
      expect(err).toBeInstanceOf(AdminApiError);
      expect(err).toBeInstanceOf(SuggestionAdminError);
      expect((err as SuggestionAdminError).code).toBe('STALE');
      expect((err as SuggestionAdminError).current).toEqual({
        id: 'ca-chua',
        nameVi: 'Cà chua mới',
        nameEn: 'Tomato',
        version: 2,
      });
    }

    await expect(markAdminSuggestionObsolete(5)).resolves.toMatchObject({
      id: 5,
      status: 'obsolete',
    });
  });
});
