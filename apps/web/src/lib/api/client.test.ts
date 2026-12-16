import { afterEach, expect, it, vi } from 'vitest';
import { ApiError, apiGet, apiPost } from './client';

const mockFetch = (status: number, body: unknown) =>
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));

afterEach(() => vi.unstubAllGlobals());

it('throws ApiError with code and errors on a 400 ProblemDetail', async () => {
  const errors = [{ field: 'title', code: 'NotBlank', message: 'must not be blank' }];
  mockFetch(400, { code: 'VALIDATION_FAILED', detail: 'bad', errors });
  const err = await apiPost('/api/x', {}).catch((e) => e);
  expect(err).toBeInstanceOf(ApiError);
  expect(err).toMatchObject({ status: 400, code: 'VALIDATION_FAILED', errors });
});

it('falls back to UNKNOWN when the error body is not JSON', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 502 })));
  await expect(apiGet('/api/x')).rejects.toMatchObject({ status: 502, code: 'UNKNOWN' });
});

it('preserves status, UNKNOWN, and errors [] when a 502 body is null', async () => {
  for (const body of ['null', null]) {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status: 502 })));
    const err = await apiGet('/api/x').catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 502, code: 'UNKNOWN', errors: [] });
  }
});

it('sends no-store and returns parsed JSON', async () => {
  mockFetch(200, { ok: 1 });
  expect(await apiGet('/api/x')).toEqual({ ok: 1 });
  expect(vi.mocked(fetch).mock.calls[0][1]).toMatchObject({ cache: 'no-store' });
});
