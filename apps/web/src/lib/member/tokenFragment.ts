/**
 * Trích token từ URL fragment (#token=...) vào bộ nhớ và xóa ngay fragment khỏi lịch sử trình duyệt.
 * Tuyệt đối không đưa token vào query string, localStorage, sessionStorage hoặc log.
 */
export function parseTokenFromHash(hash: string): string | null {
  if (!hash || !hash.startsWith('#')) return null;
  const rawParams = hash.slice(1);
  if (!rawParams) return null;
  try {
    const params = new URLSearchParams(rawParams);
    const token = params.get('token')?.trim() ?? '';
    return token.length > 0 ? token : null;
  } catch {
    return null;
  }
}

export function extractAndClearFragmentToken(win: Window | undefined = typeof window !== 'undefined' ? window : undefined): string | null {
  if (!win) return null;
  const token = parseTokenFromHash(win.location.hash);
  if (win.location.hash) {
    win.history.replaceState(null, '', `${win.location.pathname}${win.location.search}`);
  }
  return token;
}

const DEFAULT_MEMBER_DEST_FALLBACK = (locale: string) => `/${locale}/account`;

/**
 * Làm sạch tham số next= nội bộ cho luồng member (SEC-46).
 * Chỉ cho phép đường dẫn bắt đầu bằng `/${locale}` (không `//`, `\`, ký tự điều khiển, hoặc `/admin`).
 */
export function sanitizeMemberNextPath(
  raw: string | string[] | null | undefined,
  locale: 'vi' | 'en',
): string {
  const fallback = DEFAULT_MEMBER_DEST_FALLBACK(locale);
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return fallback;
  if (/^\s|\s$/.test(raw) || raw.startsWith('//') || raw.startsWith('/\\') || raw.includes('\\')) {
    return fallback;
  }
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    if (c <= 0x1f || c === 0x7f) return fallback;
  }
  try {
    const parsed = new URL(raw, 'http://wtc.internal');
    if (parsed.origin !== 'http://wtc.internal' || parsed.username || parsed.password) {
      return fallback;
    }
    const p = parsed.pathname;
    if (p.startsWith('/admin') || p.startsWith('/api')) return fallback;
    if (p !== `/${locale}` && !p.startsWith(`/${locale}/`)) return fallback;
    if (p === `/${locale}/login` || p === `/${locale}/register`) return fallback;
    return `${p}${parsed.search}`;
  } catch {
    return fallback;
  }
}
