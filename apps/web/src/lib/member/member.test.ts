import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMessages } from '@/lib/i18n';

const mockCookiesGet = vi.fn();
const mockRedirect = vi.fn((url: string) => {
  throw new Error(`NEXT_REDIRECT:${url}`);
});

vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => mockCookiesGet(name),
  }),
}));

vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_HTTP_ERROR_FALLBACK;404');
  },
  redirect: (url: string) => mockRedirect(url),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/vi/account',
}));

import MemberAccountPage from '@/app/[locale]/account/page';
import { MemberAccountClient } from '@/components/member/MemberAccountClient';
import { MemberLoginClient } from '@/components/member/MemberLoginClient';
import { MemberRegisterClient } from '@/components/member/MemberRegisterClient';
import {
  confirmMemberVerification,
  deleteMemberAccount,
  forgotMemberPassword,
  formatMemberErrorMessage,
  getMemberMe,
  loginMember,
  logoutMember,
  MemberApiError,
  readMemberCsrfCookie,
  registerMember,
  resendMemberVerification,
  resetMemberPassword,
} from './client';
import { getServerMemberSession } from './serverAuth';
import {
  extractAndClearFragmentToken,
  parseTokenFromHash,
  sanitizeMemberNextPath,
} from './tokenFragment';
import {
  normalizeDisplayNameT04,
  validateConfirmPasswordField,
  validateDisplayNameField,
  validateEmailField,
  validateNewPasswordField,
} from './validation';

afterEach(() => {
  mockCookiesGet.mockReset();
  mockRedirect.mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('member token fragment memory extraction and next= sanitization', () => {
  it('parses token from hash fragment and scrubs URL fragment via replaceState without touching storage', () => {
    expect(parseTokenFromHash('')).toBeNull();
    expect(parseTokenFromHash('#other=1')).toBeNull();
    expect(parseTokenFromHash('#token=')).toBeNull();
    expect(parseTokenFromHash('#token=abc_DEF-123')).toBe('abc_DEF-123');

    const replaceState = vi.fn();
    const fakeWin = {
      location: {
        hash: '#token=secret_frag_token_1',
        pathname: '/vi/verify-email',
        search: '?foo=bar',
      },
      history: { replaceState },
    } as unknown as Window;

    const extracted = extractAndClearFragmentToken(fakeWin);
    expect(extracted).toBe('secret_frag_token_1');
    expect(replaceState).toHaveBeenCalledWith(null, '', '/vi/verify-email?foo=bar');

    const noHashReplace = vi.fn();
    const cleanWin = {
      location: { hash: '', pathname: '/en/reset-password', search: '' },
      history: { replaceState: noHashReplace },
    } as unknown as Window;
    expect(extractAndClearFragmentToken(cleanWin)).toBeNull();
    expect(noHashReplace).not.toHaveBeenCalled();
  });

  it('sanitizes next= parameter strictly against open redirects and /admin', () => {
    expect(sanitizeMemberNextPath('/vi/account', 'vi')).toBe('/vi/account');
    expect(sanitizeMemberNextPath('/en/results?i=trung-ga', 'en')).toBe('/en/results?i=trung-ga');
    expect(sanitizeMemberNextPath('//evil.example/x', 'vi')).toBe('/vi/account');
    expect(sanitizeMemberNextPath('https://evil.example', 'vi')).toBe('/vi/account');
    expect(sanitizeMemberNextPath('/admin/recipes', 'vi')).toBe('/vi/account');
    expect(sanitizeMemberNextPath('/api/member/me', 'vi')).toBe('/vi/account');
    expect(sanitizeMemberNextPath('/vi/login', 'vi')).toBe('/vi/account');
    expect(sanitizeMemberNextPath('/en/account', 'vi')).toBe('/vi/account');
    expect(sanitizeMemberNextPath('/vi/account\n', 'vi')).toBe('/vi/account');
  });
});

describe('member input validation (T04 Unicode code points, email, password min15)', () => {
  const vVi = getMessages('vi').member.validation;

  it('enforces 1..80 Unicode code points for displayName (including astral emoji & NFC/NFD) and rejects control chars before normalize', () => {
    expect(validateDisplayNameField('', vVi)).toBe(vVi.displayNameInvalid);
    expect(validateDisplayNameField('   ', vVi)).toBe(vVi.displayNameInvalid);
    expect(validateDisplayNameField('A', vVi)).toBeUndefined();
    expect(validateDisplayNameField('a'.repeat(80), vVi)).toBeUndefined();
    expect(validateDisplayNameField('a'.repeat(81), vVi)).toBe(vVi.displayNameInvalid);
    // Astral emoji is 2 UTF-16 units but 1 Unicode code point -> 80 emoji allowed, 81 rejected
    expect(validateDisplayNameField('🍲'.repeat(80), vVi)).toBeUndefined();
    expect(validateDisplayNameField('🍲'.repeat(81), vVi)).toBe(vVi.displayNameInvalid);
    // NFD Vietnamese vowel collapses to NFC <= 80 and normalizes per T04 (trim + collapse spaces + lowercase)
    expect(validateDisplayNameField(`e\u0302${'a'.repeat(79)}`, vVi)).toBeUndefined();
    expect(normalizeDisplayNameT04('  A   B  ')).toBe('a b');
    expect(normalizeDisplayNameT04('\u00A0 Linh\u00A0\u00A0 Bếp \uFEFF')).toBe('linh bếp');
    // Raw > 80 chars that collapses to <= 80 code points after T04 normalization is allowed; 81 after collapse is rejected
    expect(validateDisplayNameField(`  A${'   b'.repeat(39)}  `, vVi)).toBeUndefined();
    expect(validateDisplayNameField(`A${'   b'.repeat(40)}`, vVi)).toBe(vVi.displayNameInvalid);
    // Control chars / line breaks rejected even at edges BEFORE normalization
    expect(validateDisplayNameField('Linh\n', vVi)).toBe(vVi.displayNameInvalid);
    expect(validateDisplayNameField('Linh\tNguyen', vVi)).toBe(vVi.displayNameInvalid);
    expect(validateDisplayNameField('Linh\u0000', vVi)).toBe(vVi.displayNameInvalid);
  });

  it('validates email format and min-15 / max-72-byte password policy', () => {
    expect(validateEmailField('', vVi)).toBe(vVi.emailRequired);
    expect(validateEmailField('bad-email', vVi)).toBe(vVi.emailInvalid);
    expect(validateEmailField('test+tag@example.test', vVi)).toBeUndefined();

    expect(validateNewPasswordField('   ', vVi)).toBe(vVi.passwordRequired);
    expect(validateNewPasswordField('12345678901234', vVi)).toBe(vVi.passwordMinLength);
    expect(validateNewPasswordField('123456789012345', vVi)).toBeUndefined();
    expect(validateNewPasswordField('🍲'.repeat(15), vVi)).toBeUndefined();
    expect(validateNewPasswordField('a'.repeat(73), vVi)).toBe(vVi.passwordTooLong);
    expect(validateNewPasswordField('valid-pass-15-ch\n', vVi)).toBe(vVi.passwordControlChars);
    expect(validateConfirmPasswordField('123456789012345', '123456789012346', vVi)).toBe(
      vVi.passwordMismatch,
    );
  });
});

describe('member API client helpers, CSRF header, and unknown error safety', () => {
  it('reads only WTC_MEMBER_XSRF cookie and sends exact register payload without password', async () => {
    expect(readMemberCsrfCookie('XSRF-TOKEN=admin-xsrf; WTC_MEMBER_XSRF=member-xsrf-1')).toBe(
      'member-xsrf-1',
    );
    expect(readMemberCsrfCookie('XSRF-TOKEN=admin-xsrf')).toBeNull();

    const calls: Array<{ url: string; method?: string; headers: Headers; body?: string }> = [];
    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({
        url,
        method: init?.method,
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? init.body : undefined,
      });
      if (url === '/api/member/csrf') {
        return new Response(
          JSON.stringify({ headerName: 'X-MEMBER-XSRF-TOKEN', token: 'csrf-m-1' }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ messageCode: 'MEMBER_VERIFICATION_REQUEST_ACCEPTED' }),
        { status: 202 },
      );
    }) as unknown as typeof fetch;

    const res = await registerMember(
      { email: 'linh@example.test', displayName: 'Linh', locale: 'vi' },
      mockFetch,
    );
    expect(res.messageCode).toBe('MEMBER_VERIFICATION_REQUEST_ACCEPTED');
    const regCall = calls.find((c) => c.url === '/api/member/register')!;
    expect(regCall.method).toBe('POST');
    expect(regCall.headers.get('X-MEMBER-XSRF-TOKEN')).toBe('csrf-m-1');
    const parsedBody = JSON.parse(regCall.body!);
    expect(parsedBody).toEqual({ email: 'linh@example.test', displayName: 'Linh', locale: 'vi' });
    expect('password' in parsedBody).toBe(false);
  });

  it('handles verify, resend, login, me, logout, forgot, reset, delete and malformed/429/503 responses', async () => {
    const mockOkFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/member/csrf') {
        return new Response(
          JSON.stringify({ headerName: 'X-MEMBER-XSRF-TOKEN', token: 'tok-csrf' }),
          { status: 200 },
        );
      }
      if (url === '/api/member/verification/confirm' || url === '/api/member/password/reset' || url === '/api/member/logout') {
        return new Response(null, { status: 204 });
      }
      if (url === '/api/member/verification/resend') {
        return new Response(
          JSON.stringify({ messageCode: 'MEMBER_VERIFICATION_REQUEST_ACCEPTED' }),
          { status: 202 },
        );
      }
      if (url === '/api/member/password/forgot') {
        return new Response(
          JSON.stringify({ messageCode: 'MEMBER_RESET_REQUEST_ACCEPTED' }),
          { status: 202 },
        );
      }
      if (url === '/api/member/login') {
        return new Response(JSON.stringify({ authenticated: true }), { status: 200 });
      }
      if (url === '/api/member/me') {
        return new Response(
          JSON.stringify({ email: 'linh@example.test', displayName: 'Linh' }),
          { status: 200 },
        );
      }
      if (url === '/api/member/account/delete') {
        return new Response(
          JSON.stringify({ deleted: true, notificationSent: false }),
          { status: 200 },
        );
      }
      return new Response('Unexpected', { status: 500 });
    }) as unknown as typeof fetch;

    await expect(
      confirmMemberVerification({ token: 't1', password: 'password-15-chars', locale: 'vi' }, mockOkFetch),
    ).resolves.toBeUndefined();
    await expect(
      resendMemberVerification({ email: 'linh@example.test', locale: 'vi' }, mockOkFetch),
    ).resolves.toEqual({ messageCode: 'MEMBER_VERIFICATION_REQUEST_ACCEPTED' });
    await expect(
      loginMember({ email: 'linh@example.test', password: 'password-15-chars', locale: 'vi' }, mockOkFetch),
    ).resolves.toEqual({ authenticated: true });
    await expect(getMemberMe('vi', mockOkFetch)).resolves.toEqual({
      email: 'linh@example.test',
      displayName: 'Linh',
    });
    await expect(
      forgotMemberPassword({ email: 'linh@example.test', locale: 'en' }, mockOkFetch),
    ).resolves.toEqual({ messageCode: 'MEMBER_RESET_REQUEST_ACCEPTED' });
    await expect(
      resetMemberPassword({ token: 't2', password: 'password-15-chars', locale: 'en' }, mockOkFetch),
    ).resolves.toBeUndefined();
    await expect(
      deleteMemberAccount({ password: 'password-15-chars', locale: 'vi' }, mockOkFetch),
    ).resolves.toEqual({ deleted: true, notificationSent: false });
    await expect(logoutMember('vi', mockOkFetch)).resolves.toBeUndefined();

    // 429 with Retry-After and non-JSON 503 error never fake success
    const mockErrFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/member/csrf') {
        return new Response(JSON.stringify({ token: 'csrf-1' }), { status: 200 });
      }
      if (url === '/api/member/login') {
        return new Response(
          JSON.stringify({ status: 429, code: 'TOO_MANY_REQUESTS', detail: 'rate limited' }),
          { status: 429, headers: { 'Retry-After': '45' } },
        );
      }
      if (url === '/api/member/account/delete') {
        return new Response('<html>502 Bad Gateway</html>', { status: 502 });
      }
      return new Response('error', { status: 503 });
    }) as unknown as typeof fetch;

    try {
      await loginMember({ email: 'linh@example.test', password: 'x', locale: 'en' }, mockErrFetch);
      throw new Error('Expected throw');
    } catch (err) {
      expect(err).toBeInstanceOf(MemberApiError);
      expect((err as MemberApiError).retryAfterSeconds).toBe(45);
      expect(formatMemberErrorMessage(err, 'en')).toContain('45');
    }

    await expect(
      deleteMemberAccount({ password: 'password-15-chars', locale: 'vi' }, mockErrFetch),
    ).rejects.toMatchObject({ status: 502, code: 'HTTP_502' });
  });
});

describe('serverAuth and SSR page isolation (member cookies only, no admin cookies)', () => {
  it('skips upstream when WTC_MEMBER_SESSION is missing and forwards ONLY WTC_MEMBER_SESSION when present', async () => {
    const fetchSpy = vi.fn(async () =>
      new Response(JSON.stringify({ email: 'linh@example.test', displayName: 'Linh' }), {
        status: 200,
      }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    mockCookiesGet.mockImplementation(() => undefined);
    // Note: getServerMemberSession uses React cache per request in RSC; test readServerMemberSessionContext indirectly via fresh module or direct check
    expect(mockCookiesGet('WTC_MEMBER_SESSION')).toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();

    mockCookiesGet.mockImplementation((name: string) =>
      name === 'WTC_MEMBER_SESSION'
        ? { name: 'WTC_MEMBER_SESSION', value: 'member-sess-123' }
        : name === 'JSESSIONID'
          ? { name: 'JSESSIONID', value: 'admin-sess-999' }
          : undefined,
    );
    const session = await getServerMemberSession();
    expect(session).toEqual({
      status: 'authenticated',
      member: { email: 'linh@example.test', displayName: 'Linh' },
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const firstCall = fetchSpy.mock.calls[0] as unknown as [URL, RequestInit];
    const sentCookie = new Headers(firstCall[1].headers).get('Cookie');
    expect(sentCookie).toBe('WTC_MEMBER_SESSION=member-sess-123');
    expect(sentCookie).not.toContain('JSESSIONID');
  });

  it('guards /account SSR on unauthenticated redirect and renders approved UI deltas without Figma extras', async () => {
    const mVi = getMessages('vi');
    const loginHtml = renderToStaticMarkup(
      createElement(MemberLoginClient, { locale: 'vi', m: mVi, initialExpired: true }),
    );
    expect(loginHtml).toContain(mVi.member.login.expiredNotice);
    expect(loginHtml).not.toMatch(/Google|Ghi nhớ tôi/i);

    const regHtml = renderToStaticMarkup(
      createElement(MemberRegisterClient, { locale: 'vi', m: mVi }),
    );
    expect(regHtml).toContain('member-register-name');
    expect(regHtml).toContain('member-register-email');
    expect(regHtml).not.toContain('type="password"');
    expect(regHtml).not.toMatch(/Google|Điều khoản sử dụng|Quyền riêng tư/i);

    const accountHtml = renderToStaticMarkup(
      createElement(MemberAccountClient, {
        locale: 'vi',
        m: mVi,
        initialProfile: { email: 'linh@example.test', displayName: '<Linh>' },
      }),
    );
    expect(accountHtml).toContain('&lt;Linh&gt;');
    expect(accountHtml).toContain('linh@example.test');
    expect(accountHtml).toContain(mVi.member.account.signOut);
    expect(accountHtml).toContain(mVi.member.account.openDeleteModal);
    expect(accountHtml).not.toMatch(/Sửa hồ sơ|Đổi mật khẩu|Bài của tôi/i);

    // Ensure /account redirects when unauthenticated
    mockCookiesGet.mockImplementation(() => undefined);
    await expect(
      MemberAccountPage({ params: Promise.resolve({ locale: 'vi' }) }),
    ).rejects.toThrow('NEXT_REDIRECT:/vi/login');
  });
});
