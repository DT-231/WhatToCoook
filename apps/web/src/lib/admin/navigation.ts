const DEFAULT_ADMIN_DEST = '/admin';
const INTERNAL_BASE = 'http://wtc.internal';
const MAX_NEXT_LENGTH = 512;

function hasUnsafePathChars(candidate: string): boolean {
  if (!candidate.startsWith('/')) return true;
  if (candidate.startsWith('//') || candidate.startsWith('/\\')) return true;
  if (candidate.includes('\\')) return true;
  for (let i = 0; i < candidate.length; i++) {
    const code = candidate.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function isAdminLoginPath(pathname: string): boolean {
  return pathname === '/admin/login' || pathname.startsWith('/admin/login/');
}

/**
 * Kiểm tra tham số `next=` chống open-redirect (SEC-46).
 * Chỉ chấp nhận đường dẫn nội bộ bắt đầu bằng đúng một dấu `/`;
 * loại bỏ `//evil.com`, `/\evil.com`, `https://evil.com`, `javascript:` và mọi biến thể mã hóa phần trăm tương đương.
 */
export function sanitizeAdminNextPath(raw: string | string[] | null | undefined): string {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_NEXT_LENGTH) {
    return DEFAULT_ADMIN_DEST;
  }
  if (/^\s|\s$/.test(raw) || hasUnsafePathChars(raw)) {
    return DEFAULT_ADMIN_DEST;
  }

  let current = raw;
  let stabilized = false;
  for (let pass = 0; pass < 3; pass++) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return DEFAULT_ADMIN_DEST;
    }
    if (hasUnsafePathChars(decoded)) {
      return DEFAULT_ADMIN_DEST;
    }
    if (decoded === current) {
      stabilized = true;
      break;
    }
    current = decoded;
  }
  if (!stabilized) {
    return DEFAULT_ADMIN_DEST;
  }

  try {
    const parsedRaw = new URL(raw, INTERNAL_BASE);
    const parsedDecoded = new URL(current, INTERNAL_BASE);
    if (
      parsedRaw.origin !== INTERNAL_BASE ||
      parsedDecoded.origin !== INTERNAL_BASE ||
      parsedRaw.username !== '' ||
      parsedRaw.password !== '' ||
      hasUnsafePathChars(parsedRaw.pathname) ||
      hasUnsafePathChars(parsedDecoded.pathname)
    ) {
      return DEFAULT_ADMIN_DEST;
    }
    if (isAdminLoginPath(parsedRaw.pathname) || isAdminLoginPath(parsedDecoded.pathname)) {
      return DEFAULT_ADMIN_DEST;
    }
    return `${parsedRaw.pathname}${parsedRaw.search}${parsedRaw.hash}`;
  } catch {
    return DEFAULT_ADMIN_DEST;
  }
}

export function buildAdminLoginHref(nextPath?: string | null, expired = false): string {
  const safeNext = sanitizeAdminNextPath(nextPath);
  const expiredParam = expired ? '&expired=1' : '';
  return `/admin/login?next=${encodeURIComponent(safeNext)}${expiredParam}`;
}
