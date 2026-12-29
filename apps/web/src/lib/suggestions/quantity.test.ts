import { describe, expect, it, vi } from 'vitest';
import { MemberApiError } from '@/lib/member/client';
import {
  MAX_QUANTITY_AMOUNT_LENGTH,
  decideIncomingQuantitySuggestion,
  formatQuantityValue,
  getIncomingQuantitySuggestionDetail,
  isIncomingQuantitySuggestionDetail,
  isMyQuantitySuggestionPage,
  listIncomingQuantitySuggestions,
  listMyQuantitySuggestions,
  mapQuantityFieldError,
  pickQuantityRefName,
  submitQuantitySuggestion,
  validateQuantityAmountInput,
} from './quantity';
import { getMessages } from '@/lib/i18n';

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

describe('quantity suggestion client helpers & API contracts (T40d)', () => {
  it('validates amountText using NFC + collapsed whitespace and preserves verbatim baseAmountText comparison', () => {
    expect(validateQuantityAmountInput('   ', '2', 'qua', 'qua')).toEqual({
      ok: false,
      reason: 'empty',
    });
    expect(
      validateQuantityAmountInput('😀'.repeat(MAX_QUANTITY_AMOUNT_LENGTH + 1), '2', 'qua', 'qua'),
    ).toEqual({ ok: false, reason: 'too_long' });
    expect(validateQuantityAmountInput('1\u0000', '2', 'qua', 'qua')).toEqual({
      ok: false,
      reason: 'invalid_chars',
    });
    // Exact match -> blocked
    expect(validateQuantityAmountInput(' 2 ', '2', 'qua', 'qua')).toEqual({
      ok: false,
      reason: 'no_change',
    });
    // QA-04: Base with extra whitespace or NFD compared against collapsed+NFC user input -> blocked
    expect(validateQuantityAmountInput('2  quả to', '2  quả to', 'qua', 'qua')).toEqual({
      ok: false,
      reason: 'no_change',
    });
    expect(validateQuantityAmountInput('2 quả to', '2  quả to', 'qua', 'qua')).toEqual({
      ok: false,
      reason: 'no_change',
    });
    expect(validateQuantityAmountInput('2 qua\u0309', '2 quả', 'qua', 'qua')).toEqual({
      ok: false,
      reason: 'no_change',
    });
    expect(validateQuantityAmountInput('2 quả', '2 qua\u0309', 'qua', 'qua')).toEqual({
      ok: false,
      reason: 'no_change',
    });
    // Same amount but different unit (including null "Không đơn vị") -> allowed
    expect(validateQuantityAmountInput('2', '2', null, 'qua')).toEqual({
      ok: true,
      collapsedAmountText: '2',
    });
    // Numeric zero/negative NOT blocked on client (server validates positive rule)
    expect(validateQuantityAmountInput('0', '2', 'qua', 'qua')).toEqual({
      ok: true,
      collapsedAmountText: '0',
    });
    // 100 emoji code points allowed
    expect(
      validateQuantityAmountInput('😀'.repeat(MAX_QUANTITY_AMOUNT_LENGTH), '2', 'qua', 'qua'),
    ).toEqual({
      ok: true,
      collapsedAmountText: '😀'.repeat(MAX_QUANTITY_AMOUNT_LENGTH),
    });
  });

  it('sends exact 7 keys verbatim on submitQuantitySuggestion and parses 201/200/409/429', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(200, { headerName: 'X-MEMBER-XSRF-TOKEN', token: 'tok' }))
      .mockResolvedValueOnce(jsonResponse(201, { id: 12, status: 'open' }))
      .mockResolvedValueOnce(jsonResponse(200, { headerName: 'X-MEMBER-XSRF-TOKEN', token: 'tok' }))
      .mockResolvedValueOnce(jsonResponse(200, { id: 12, status: 'open' }));

    const body = {
      position: 1,
      ingredientId: 'ca-chua',
      baseAmountText: '2  ',
      baseUnitId: 'qua',
      servings: 4,
      amountText: '3',
      unitId: null,
    };

    const res1 = await submitQuantitySuggestion(99, body, 'vi', fetchMock);
    expect(res1).toEqual({ created: true, receipt: { id: 12, status: 'open' } });
    const postInit = fetchMock.mock.calls[1]?.[1];
    expect(JSON.parse(String(postInit?.body))).toEqual(body);

    const res2 = await submitQuantitySuggestion(99, body, 'vi', fetchMock);
    expect(res2).toEqual({ created: false, receipt: { id: 12, status: 'open' } });

    const futureHttpDate = new Date(Date.now() + 45_000).toUTCString();
    fetchMock
      .mockResolvedValueOnce(jsonResponse(200, { headerName: 'X-MEMBER-XSRF-TOKEN', token: 'tok' }))
      .mockResolvedValueOnce(
        jsonResponse(
          429,
          { code: 'TOO_MANY_OPEN_SUGGESTIONS', detail: 'limit' },
          { 'Retry-After': futureHttpDate },
        ),
      );
    await expect(submitQuantitySuggestion(99, body, 'vi', fetchMock)).rejects.toMatchObject({
      status: 429,
      code: 'TOO_MANY_OPEN_SUGGESTIONS',
      retryAfterSeconds: expect.any(Number),
    });
  });

  it('never sends note on accept and omits empty note on reject', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(200, { headerName: 'X-MEMBER-XSRF-TOKEN', token: 'tok' }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          id: 5,
          status: 'accepted',
          decisionNote: null,
          resolvedAt: '2026-12-28T10:00:00Z',
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { headerName: 'X-MEMBER-XSRF-TOKEN', token: 'tok' }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          id: 5,
          status: 'rejected',
          decisionNote: null,
          resolvedAt: '2026-12-28T10:00:00Z',
        }),
      )
      .mockResolvedValueOnce(jsonResponse(200, { headerName: 'X-MEMBER-XSRF-TOKEN', token: 'tok' }))
      .mockResolvedValueOnce(
        jsonResponse(200, {
          id: 5,
          status: 'rejected',
          decisionNote: 'Giữ nguyên',
          resolvedAt: '2026-12-28T10:00:00Z',
        }),
      );

    await decideIncomingQuantitySuggestion(5, { decision: 'accept' }, 'vi', fetchMock);
    const acceptPayload = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body));
    expect(acceptPayload).toEqual({ decision: 'accept' });
    expect('note' in acceptPayload).toBe(false);

    await decideIncomingQuantitySuggestion(5, { decision: 'reject', note: '   ' }, 'vi', fetchMock);
    const emptyRejectPayload = JSON.parse(String(fetchMock.mock.calls[3]?.[1]?.body));
    expect(emptyRejectPayload).toEqual({ decision: 'reject' });
    expect('note' in emptyRejectPayload).toBe(false);

    await decideIncomingQuantitySuggestion(
      5,
      { decision: 'reject', note: '  Giữ nguyên  ' },
      'vi',
      fetchMock,
    );
    const noteRejectPayload = JSON.parse(String(fetchMock.mock.calls[5]?.[1]?.body));
    expect(noteRejectPayload).toEqual({ decision: 'reject', note: 'Giữ nguyên' });
  });

  it('validates list/detail DTO guards and formatting helpers', async () => {
    const sampleMyPage = {
      items: [
        {
          id: 1,
          postId: 7,
          recipeTitle: null,
          ingredient: { id: 'duong', nameVi: 'Đường', nameEn: 'Sugar' },
          base: { amountText: '2', unit: null, servings: 4 },
          proposed: { amountText: '1', unit: { id: 'thia', nameVi: 'thìa', nameEn: 'tbsp' } },
          status: 'rejected',
          decisionNote: 'Cần ngọt',
          createdAt: '2026-12-28T08:00:00Z',
          resolvedAt: '2026-12-28T09:00:00Z',
          postAvailable: false,
        },
      ],
      nextCursor: null,
      hasMore: false,
    };
    expect(isMyQuantitySuggestionPage(sampleMyPage)).toBe(true);

    const sampleDetail = {
      id: 2,
      postId: 7,
      postHidden: false,
      recipeTitle: 'Canh',
      linePosition: 1,
      ingredient: { id: 'duong', nameVi: 'Đường', nameEn: 'Sugar' },
      base: { amountText: '2', unit: null, servings: 4 },
      proposed: { amountText: '1', unit: null },
      status: 'open',
      decisionNote: null,
      createdAt: '2026-12-28T08:00:00Z',
      resolvedAt: null,
      submitter: { id: null, displayName: null },
      current: null,
      applicable: false,
    };
    expect(isIncomingQuantitySuggestionDetail(sampleDetail)).toBe(true);

    expect(pickQuantityRefName({ id: 'a', nameVi: 'Cà chua', nameEn: 'Tomato' }, 'en')).toBe(
      'Tomato',
    );
    expect(formatQuantityValue('2', null, 'vi', 'Không đơn vị')).toBe('2 (Không đơn vị)');

    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(200, sampleMyPage))
      .mockResolvedValueOnce(jsonResponse(200, { items: [], nextCursor: null, hasMore: false }))
      .mockResolvedValueOnce(jsonResponse(404, { code: 'NOT_FOUND' }));

    await expect(listMyQuantitySuggestions({}, 'vi', fetchMock)).resolves.toEqual(sampleMyPage);
    await expect(
      listIncomingQuantitySuggestions({ status: 'open' }, 'vi', fetchMock),
    ).resolves.toEqual({ items: [], nextCursor: null, hasMore: false });
    await expect(getIncomingQuantitySuggestionDetail(999, 'vi', undefined, fetchMock)).rejects.toBeInstanceOf(
      MemberApiError,
    );
  });

  it('QA-03: maps all RecipeValidator / QuantitySuggestionService FieldError codes to VI/EN strings and falls back safely for unknown codes', () => {
    for (const locale of ['vi', 'en'] as const) {
      const m = getMessages(locale);
      const qs = m.quantitySuggestions;
      expect(
        mapQuantityFieldError({ field: 'amountText', code: 'REQUIRED', message: 'raw vi' }, m),
      ).toBe(qs.errors.emptyAmount);
      expect(
        mapQuantityFieldError({ field: 'amountText', code: 'TOO_LONG', message: 'raw vi' }, m),
      ).toContain('100');
      expect(
        mapQuantityFieldError(
          { field: 'amountText', code: 'INVALID_QUANTITY', message: 'raw vi' },
          m,
        ),
      ).toBe(qs.errors.invalidQuantity);
      expect(
        mapQuantityFieldError(
          { field: 'amountText', code: 'INVALID_PARAMETER', message: 'raw vi' },
          m,
        ),
      ).toBe(qs.errors.invalidAmount);
      expect(
        mapQuantityFieldError({ field: 'amountText', code: 'UNKNOWN_XYZ', message: 'raw vi' }, m),
      ).toBe(qs.errors.invalidAmount);

      expect(
        mapQuantityFieldError({ field: 'unitId', code: 'UNKNOWN_UNIT', message: 'raw vi' }, m),
      ).toBe(qs.errors.unknownUnit);
      expect(
        mapQuantityFieldError({ field: 'unitId', code: 'INVALID_PARAMETER', message: 'raw vi' }, m),
      ).toBe(qs.errors.invalidUnit);

      expect(
        mapQuantityFieldError({ field: 'note', code: 'TOO_LONG', message: 'raw vi' }, m),
      ).toBe(qs.detail.rejectNoteTooLong);
      expect(
        mapQuantityFieldError({ field: 'note', code: 'INVALID_PARAMETER', message: 'raw vi' }, m),
      ).toBe(qs.detail.rejectNoteInvalid);

      for (const code of [
        'LIMIT_EXCEEDED',
        'DUPLICATE_ID',
        'UNKNOWN_CUISINE',
        'UNKNOWN_INGREDIENT',
        'INVALID_ID',
        'INVALID_LANGUAGE',
        'INVALID_SERVINGS',
        'INVALID_STATUS',
        'INVALID_SOURCE_URL',
        'UNRESOLVED_REVIEW',
        'INVALID_ROLE',
        'INVALID_PARAMETER',
        'MYSTERY_CODE',
      ]) {
        const mapped = mapQuantityFieldError({ field: 'body', code, message: 'Lỗi gốc' }, m);
        expect(mapped).toBe(qs.errors.invalidRequest);
        expect(mapped).not.toContain('Lỗi gốc');
      }
    }
  });
});
