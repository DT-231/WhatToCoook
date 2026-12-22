import { type NextRequest } from 'next/server';

export const dynamic = 'force-dynamic';

const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ALLOWED_PREFIXES = new Set(['auth', 'admin']);

const FORWARDED_REQ_HEADERS = [
  'cookie',
  'x-xsrf-token',
  'content-type',
  'accept',
  'accept-language',
  'if-match',
  'user-agent',
] as const;

const MEMBER_FORWARDED_REQ_HEADERS = [
  'x-member-xsrf-token',
  'content-type',
  'accept',
  'accept-language',
  'user-agent',
] as const;

const ALLOWED_MEMBER_ENDPOINTS = new Set([
  'GET:csrf',
  'POST:register',
  'POST:verification/resend',
  'POST:verification/confirm',
  'POST:login',
  'GET:me',
  'POST:logout',
  'POST:password/forgot',
  'POST:password/reset',
  'POST:account/delete',
]);

const MEMBER_COOKIE_NAMES = new Set(['WTC_MEMBER_SESSION', 'WTC_MEMBER_XSRF']);

function isExactAllowedMemberEndpoint(method: string, segments: string[]): boolean {
  if (segments.length < 2 || segments[0] !== 'member') {
    return false;
  }
  const subPath = segments.slice(1).join('/');
  return ALLOWED_MEMBER_ENDPOINTS.has(`${method}:${subPath}`);
}

function filterMemberCookieHeader(rawCookie: string | null): string | null {
  if (!rawCookie) return null;
  const kept: string[] = [];
  for (const part of rawCookie.split(';')) {
    const trimmed = part.trim();
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const name = trimmed.slice(0, eq).trim();
    if (MEMBER_COOKIE_NAMES.has(name)) {
      kept.push(trimmed);
    }
  }
  return kept.length > 0 ? kept.join('; ') : null;
}

function isMemberSetCookie(headerValue: string): boolean {
  const eq = headerValue.indexOf('=');
  if (eq <= 0) return false;
  const name = headerValue.slice(0, eq).trim();
  return MEMBER_COOKIE_NAMES.has(name);
}

const VIEW_EVENT_PREFETCH_HEADERS = [
  'purpose',
  'sec-purpose',
  'x-moz',
  'next-router-prefetch',
  'x-nextjs-data',
] as const;

function isExactPublicViewEvent(method: string, segments: string[]): boolean {
  return (
    method === 'POST' &&
    segments.length === 3 &&
    segments[0] === 'public' &&
    segments[1] === 'events' &&
    segments[2] === 'view'
  );
}

const FORWARDED_RES_HEADERS = [
  'content-type',
  'retry-after',
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
] as const;

function problemResponse(
  status: number,
  title: string,
  code: string,
  detail: string,
  instance = '/api',
  extraHeaders?: Record<string, string>,
): Response {
  const headers = new Headers({
    'Content-Type': 'application/problem+json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  return new Response(
    JSON.stringify({
      type: 'about:blank',
      title,
      status,
      detail,
      instance,
      code,
    }),
    { status, headers },
  );
}

function buildAllowedWebOriginsAndHosts(listenPort?: string): {
  origins: Set<string>;
  hosts: Set<string>;
} {
  const origins = new Set<string>();
  const hosts = new Set<string>();

  const addOriginUrl = (u: URL) => {
    origins.add(u.origin.toLowerCase());
    hosts.add(u.host.toLowerCase());
    const portSuffix = u.port ? `:${u.port}` : '';
    if (u.hostname === 'localhost') {
      origins.add(`${u.protocol}//127.0.0.1${portSuffix}`);
      hosts.add(`127.0.0.1${portSuffix}`);
    } else if (u.hostname === '127.0.0.1') {
      origins.add(`${u.protocol}//localhost${portSuffix}`);
      hosts.add(`localhost${portSuffix}`);
    }
  };

  const rawWebOrigin = process.env.WEB_ORIGIN?.trim();
  if (rawWebOrigin) {
    try {
      addOriginUrl(new URL(rawWebOrigin));
    } catch {
      // Fallback to local defaults below if env is malformed
    }
  }

  if (origins.size === 0) {
    addOriginUrl(new URL('http://localhost:3000'));
    const envPort = process.env.PORT?.trim();
    if (envPort && /^\d+$/.test(envPort) && envPort !== '3000') {
      addOriginUrl(new URL(`http://localhost:${envPort}`));
    }
    if (listenPort && /^\d+$/.test(listenPort) && listenPort !== '3000' && listenPort !== envPort) {
      addOriginUrl(new URL(`http://localhost:${listenPort}`));
    }
  }

  return { origins, hosts };
}

function extractRawPathBeforeQuery(rawUrl: string): string | null {
  const schemeIdx = rawUrl.indexOf('://');
  if (schemeIdx < 0) return null;
  const slashAfterHost = rawUrl.indexOf('/', schemeIdx + 3);
  if (slashAfterHost < 0) return '/';
  let end = rawUrl.length;
  const qIdx = rawUrl.indexOf('?', slashAfterHost);
  if (qIdx >= 0 && qIdx < end) end = qIdx;
  const hIdx = rawUrl.indexOf('#', slashAfterHost);
  if (hIdx >= 0 && hIdx < end) end = hIdx;
  return rawUrl.slice(slashAfterHost, end);
}

function hasUnsafeRawPath(rawPath: string): boolean {
  if (!rawPath.startsWith('/api/')) return true;
  if (rawPath.includes('//') || rawPath.includes('\\') || rawPath.includes('@')) return true;
  if (/%2f|%5c|%00|%0a|%0d|%09|%7f/i.test(rawPath)) return true;
  for (let i = 0; i < rawPath.length; i++) {
    const code = rawPath.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x20) return true;
  }
  return false;
}

function isSafeSegment(seg: string): boolean {
  if (!seg || seg === '.' || seg === '..') return false;
  if (seg.includes('/') || seg.includes('\\') || seg.includes('@')) return false;
  for (let i = 0; i < seg.length; i++) {
    const code = seg.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

function isValidHostHeaderSyntax(host: string): boolean {
  if (!host || host.length > 255) return false;
  if (/[\s/\\@,]/.test(host)) return false;
  return true;
}

async function handleProxy(
  request: NextRequest,
  context: { params: Promise<{ path?: string[] }> },
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    return problemResponse(
      405,
      'Method Not Allowed',
      'METHOD_NOT_ALLOWED',
      'Phương thức HTTP không được phép qua proxy.',
      '/api',
      { Allow: 'GET, POST, PUT, PATCH, DELETE' },
    );
  }

  let incomingUrl: URL;
  try {
    incomingUrl = new URL(request.url);
  } catch {
    return problemResponse(400, 'Bad Request', 'BAD_REQUEST', 'URL yêu cầu không hợp lệ.');
  }

  const { origins: allowedOrigins, hosts: allowedHosts } = buildAllowedWebOriginsAndHosts(
    incomingUrl.port,
  );
  const rawHostHeader = request.headers.get('host');
  if (rawHostHeader !== null) {
    const trimmedHost = rawHostHeader.trim().toLowerCase();
    if (!isValidHostHeaderSyntax(trimmedHost) || !allowedHosts.has(trimmedHost)) {
      return problemResponse(400, 'Bad Request', 'INVALID_HOST', 'Header Host không hợp lệ.');
    }
  } else if (!allowedHosts.has(incomingUrl.host.toLowerCase())) {
    return problemResponse(400, 'Bad Request', 'INVALID_HOST', 'Đích Host không hợp lệ.');
  }

  const forwardedHost = request.headers.get('x-forwarded-host');
  if (forwardedHost !== null) {
    const firstFwdHost = forwardedHost.split(',')[0]?.trim().toLowerCase() ?? '';
    if (!firstFwdHost || !allowedHosts.has(firstFwdHost)) {
      return problemResponse(400, 'Bad Request', 'INVALID_HOST', 'Header chuyển tiếp Host không hợp lệ.');
    }
  }

  // SEC-33: kiểm Origin / Referer cho mọi request thay đổi trạng thái
  if (MUTATING_METHODS.has(method)) {
    const originHeader = request.headers.get('origin');
    const refererHeader = request.headers.get('referer');
    if (originHeader !== null) {
      let parsedOrigin: string;
      try {
        parsedOrigin = new URL(originHeader).origin.toLowerCase();
      } catch {
        return problemResponse(403, 'Forbidden', 'FORBIDDEN', 'Origin không hợp lệ.');
      }
      if (!allowedOrigins.has(parsedOrigin)) {
        return problemResponse(403, 'Forbidden', 'FORBIDDEN', 'Origin không được phép.');
      }
    } else if (refererHeader !== null) {
      let parsedRefererOrigin: string;
      try {
        parsedRefererOrigin = new URL(refererHeader).origin.toLowerCase();
      } catch {
        return problemResponse(403, 'Forbidden', 'FORBIDDEN', 'Referer không hợp lệ.');
      }
      if (!allowedOrigins.has(parsedRefererOrigin)) {
        return problemResponse(403, 'Forbidden', 'FORBIDDEN', 'Referer không được phép.');
      }
    }
  }

  const rawPath = extractRawPathBeforeQuery(request.url);
  if (!rawPath || hasUnsafeRawPath(rawPath)) {
    return problemResponse(400, 'Bad Request', 'BAD_REQUEST', 'Đường dẫn proxy không hợp lệ.');
  }

  const resolvedParams = await context.params;
  const segments = resolvedParams?.path;
  if (!Array.isArray(segments) || segments.length === 0) {
    return problemResponse(404, 'Not Found', 'NOT_FOUND', 'Không tìm thấy endpoint.');
  }

  for (const seg of segments) {
    if (!isSafeSegment(seg)) {
      return problemResponse(400, 'Bad Request', 'BAD_REQUEST', 'Đoạn đường dẫn không hợp lệ.');
    }
  }

  const exactPublicViewEvent = isExactPublicViewEvent(method, segments);
  const exactMemberEndpoint = isExactAllowedMemberEndpoint(method, segments);
  const isAllowedRoute =
    (segments.length >= 2 && ALLOWED_PREFIXES.has(segments[0])) ||
    exactPublicViewEvent ||
    exactMemberEndpoint;
  if (!isAllowedRoute) {
    return problemResponse(404, 'Not Found', 'NOT_FOUND', 'Không tìm thấy endpoint.');
  }

  let upstreamBase: URL;
  try {
    upstreamBase = new URL(process.env.API_BASE_URL ?? 'http://localhost:8080');
  } catch {
    return problemResponse(
      500,
      'Internal Server Error',
      'INTERNAL_ERROR',
      'Cấu hình máy chủ quản trị không hợp lệ.',
    );
  }
  if (upstreamBase.protocol !== 'http:' && upstreamBase.protocol !== 'https:') {
    return problemResponse(
      500,
      'Internal Server Error',
      'INTERNAL_ERROR',
      'Giao thức máy chủ quản trị không hợp lệ.',
    );
  }

  const safePathname = `/api/${segments.map((s) => encodeURIComponent(s)).join('/')}`;
  const upstreamUrl = new URL(`${safePathname}${incomingUrl.search}`, upstreamBase.origin);
  const isAllowedUpstreamPath =
    upstreamUrl.pathname.startsWith('/api/auth/') ||
    upstreamUrl.pathname.startsWith('/api/admin/') ||
    (exactMemberEndpoint && upstreamUrl.pathname.startsWith('/api/member/')) ||
    (method === 'POST' && upstreamUrl.pathname === '/api/public/events/view');
  if (upstreamUrl.origin !== upstreamBase.origin || !isAllowedUpstreamPath) {
    return problemResponse(400, 'Bad Request', 'BAD_REQUEST', 'Đích proxy không hợp lệ.');
  }

  // SEC-31 & SEC-55: chỉ chuyển allowlist header cần thiết; KHÔNG chuyển Host hay X-Forwarded-* do client đặt
  const upstreamHeaders = new Headers();
  if (exactMemberEndpoint) {
    for (const name of MEMBER_FORWARDED_REQ_HEADERS) {
      const val = request.headers.get(name);
      if (val !== null) {
        upstreamHeaders.set(name, val);
      }
    }
    const filteredMemberCookie = filterMemberCookieHeader(request.headers.get('cookie'));
    if (filteredMemberCookie !== null) {
      upstreamHeaders.set('cookie', filteredMemberCookie);
    }
  } else {
    for (const name of FORWARDED_REQ_HEADERS) {
      const val = request.headers.get(name);
      if (val !== null) {
        upstreamHeaders.set(name, val);
      }
    }
  }
  if (exactPublicViewEvent) {
    for (const name of VIEW_EVENT_PREFETCH_HEADERS) {
      const val = request.headers.get(name);
      if (val !== null) {
        upstreamHeaders.set(name, val);
      }
    }
  }
  if (!upstreamHeaders.has('accept')) {
    upstreamHeaders.set('accept', 'application/json, application/problem+json');
  }

  let bodyBuffer: ArrayBuffer | undefined;
  if (MUTATING_METHODS.has(method)) {
    const buf = await request.arrayBuffer();
    if (buf.byteLength > 0) {
      bodyBuffer = buf;
    }
  }

  let upstreamRes: Response;
  try {
    upstreamRes = await fetch(upstreamUrl, {
      method,
      headers: upstreamHeaders,
      body: bodyBuffer,
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch {
    return problemResponse(
      502,
      'Bad Gateway',
      'UPSTREAM_UNAVAILABLE',
      'Không kết nối được máy chủ quản trị. Vui lòng thử lại.',
      safePathname,
    );
  }

  if (upstreamRes.status >= 300 && upstreamRes.status < 400) {
    return problemResponse(
      502,
      'Bad Gateway',
      'UPSTREAM_REDIRECT_BLOCKED',
      'Phản hồi chuyển hướng từ máy chủ quản trị không được phép.',
      safePathname,
    );
  }

  const responseHeaders = new Headers();
  for (const name of FORWARDED_RES_HEADERS) {
    const val = upstreamRes.headers.get(name);
    if (val !== null) {
      responseHeaders.set(name, val);
    }
  }
  const setCookies =
    typeof upstreamRes.headers.getSetCookie === 'function'
      ? upstreamRes.headers.getSetCookie()
      : [];
  if (setCookies.length > 0) {
    for (const cookie of setCookies) {
      if (!exactMemberEndpoint || isMemberSetCookie(cookie)) {
        responseHeaders.append('Set-Cookie', cookie);
      }
    }
  } else {
    const rawSetCookie = upstreamRes.headers.get('set-cookie');
    if (rawSetCookie && (!exactMemberEndpoint || isMemberSetCookie(rawSetCookie))) {
      responseHeaders.append('Set-Cookie', rawSetCookie);
    }
  }
  responseHeaders.set('Cache-Control', 'no-store');
  responseHeaders.set('X-Robots-Tag', 'noindex, nofollow');

  if (upstreamRes.status === 204 || upstreamRes.status === 205) {
    return new Response(null, { status: upstreamRes.status, headers: responseHeaders });
  }

  const responseBody = await upstreamRes.arrayBuffer();
  return new Response(responseBody, {
    status: upstreamRes.status,
    headers: responseHeaders,
  });
}

export const GET = handleProxy;
export const POST = handleProxy;
export const PUT = handleProxy;
export const PATCH = handleProxy;
export const DELETE = handleProxy;
export const HEAD = handleProxy;
export const OPTIONS = handleProxy;
