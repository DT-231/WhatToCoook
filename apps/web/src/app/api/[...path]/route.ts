import { type NextRequest } from 'next/server';
import { RAW_API_QUERY_HEADER } from '@/proxy';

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
  'if-none-match',
  'user-agent',
] as const;

const MEMBER_FORWARDED_REQ_HEADERS = [
  'if-none-match',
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

type QueryParamSpec = readonly [key: string, validate: (value: string) => boolean];

const ALLOWED_MEMBER_POST_ID_METHODS = new Set(['GET', 'PUT', 'DELETE']);
const ALLOWED_MEMBER_FOLLOW_METHODS = new Set(['PUT', 'DELETE']);
const EMPTY_QUERY_CONTRACT: readonly QueryParamSpec[] = [];
const MEMBER_POSTS_LIST_QUERY_CONTRACT: readonly QueryParamSpec[] = [
  ['mine', (value) => value === 'true'],
  ['size', (value) => /^[1-9][0-9]{0,2}$/.test(value) && Number(value) <= 100],
  // Base64url không đệm khớp PostValidator.encodeCursor trong T32
  ['cursor', (value) => /^[A-Za-z0-9_-]{1,256}$/.test(value)],
];
const FEED_QUERY_CONTRACT: readonly QueryParamSpec[] = [
  ['size', (value) => /^[1-9][0-9]{0,2}$/.test(value) && Number(value) <= 100],
  // Base64url không đệm khớp PostValidator.encodeCursor trong T32/T35
  ['cursor', (value) => /^[A-Za-z0-9_-]{1,256}$/.test(value)],
];
const PUBLIC_FEED_FORWARDED_REQ_HEADERS = ['accept', 'accept-language', 'user-agent', 'if-none-match'] as const;
const MAX_EXACT_QUERY_LENGTH = 512;
const MAX_EXACT_QUERY_KEY_LENGTH = 64;
const MAX_EXACT_QUERY_VALUE_LENGTH = 256;

function isPositiveIntegerSegment(seg: string): boolean {
  if (!/^[1-9]\d{0,18}$/.test(seg)) return false;
  try {
    return BigInt(seg) <= 9_223_372_036_854_775_807n;
  } catch {
    return false;
  }
}

function isCatalogSlugSegment(seg: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,63}$/.test(seg);
}

function suggestionMethods(s: string[]): string[] | null {
  if ((s[0] !== 'member' && s[0] !== 'admin') || s[1] !== 'suggestions') return null;
  if (s[0] === 'member') {
    if (s.length === 2) return ['GET'];
    if (s.length === 3 && s[2] === 'ingredients') return ['POST'];
    if (s.length === 5 && (s[2] === 'ingredients' || s[2] === 'units') && isCatalogSlugSegment(s[3]) && s[4] === 'rename') {
      return ['POST'];
    }
    return [];
  }
  if (s.length === 2) return ['GET'];
  if (!isPositiveIntegerSegment(s[2] ?? '')) return [];
  if (s.length === 3) return ['GET'];
  return s.length === 4 && (s[3] === 'decision' || s[3] === 'obsolete') ? ['POST'] : [];
}
const MEMBER_SUGGESTION_QUERY: readonly QueryParamSpec[] = [
  ['cursor', value => /^[A-Za-z0-9_-]{1,256}$/.test(value)],
  ['size', value => /^[1-9][0-9]?$/.test(value) && Number(value) <= 50],
];
const ADMIN_SUGGESTION_QUERY: readonly QueryParamSpec[] = [
  ['status', value => ['open', 'accepted', 'rejected', 'obsolete'].includes(value)],
  ['kind', value => ['new_ingredient', 'rename_ingredient', 'rename_unit'].includes(value)],
  ['cursor', value => /^[A-Za-z0-9_-]{1,256}$/.test(value)],
  ['size', value => /^[1-9][0-9]?$/.test(value) && Number(value) <= 50],
];

function quantitySuggestionMethods(s: string[]): string[] | null {
  if (s[0] !== 'member') return null;
  if (s[1] === 'posts' && s[3] === 'quantity-suggestions') {
    return s.length === 4 && isPositiveIntegerSegment(s[2]) ? ['POST'] : [];
  }
  if (s[1] === 'quantity-suggestions') {
    if (s.length === 2) return ['GET'];
    if (s[2] !== 'incoming') return [];
    if (s.length === 3) return ['GET'];
    if (!isPositiveIntegerSegment(s[3] ?? '')) return [];
    if (s.length === 4) return ['GET'];
    return s.length === 5 && s[4] === 'decision' ? ['POST'] : [];
  }
  return null;
}
const QUANTITY_INCOMING_QUERY: readonly QueryParamSpec[] = [
  ['status', value => ['open', 'accepted', 'rejected', 'obsolete'].includes(value)],
  ['cursor', value => /^[A-Za-z0-9_-]{1,256}$/.test(value)],
  ['size', value => /^[1-9][0-9]?$/.test(value) && Number(value) <= 50],
];

function reportMethods(s: string[]): string[] | null {
  const member = s[0] === 'member' && (s[1] === 'posts' || s[1] === 'comments') && s[3] === 'report';
  const admin = s[0] === 'admin' && (s[1] === 'reports' || ((s[1] === 'posts' || s[1] === 'comments') && s[3] === 'unhide'));
  if (!member && !admin) return null;
  if (member) return s.length === 4 && isPositiveIntegerSegment(s[2]) ? ['POST'] : [];
  if (s[1] !== 'reports') return s.length === 4 && isPositiveIntegerSegment(s[2]) ? ['POST'] : [];
  if (s.length === 2) return ['GET'];
  if (!isPositiveIntegerSegment(s[2] ?? '')) return [];
  if (s.length === 3) return ['GET'];
  return s.length === 4 && s[3] === 'decision' ? ['POST'] : [];
}
const REPORT_QUERY: readonly QueryParamSpec[] = [
  ['status', value => ['open', 'dismissed', 'actioned'].includes(value)],
  ['type', value => ['post', 'comment'].includes(value)],
  ['cursor', value => /^[A-Za-z0-9_-]{1,256}$/.test(value)],
  ['size', value => /^[1-9][0-9]?$/.test(value) && Number(value) <= 50],
];

function isCommentRoute(method: string, s: string[]): boolean {
  if (s[0] !== 'public' && s[0] !== 'member') return false;
  if (s[0] === 'member' && s.length === 3 && s[1] === 'comments' && isPositiveIntegerSegment(s[2])) return method === 'PATCH' || method === 'DELETE';
  if (s[1] !== 'posts' || !isPositiveIntegerSegment(s[2] ?? '')) return false;
  if (s.length === 5 && s[3] === 'comments' && s[4] === 'changes') return method === 'GET';
  if (s.length !== 4) return false;
  if (s[3] === 'comments') return method === 'GET' || (s[0] === 'member' && method === 'POST');
  return s[0] === 'member' && s[3] === 'typing' && method === 'POST';
}
const COMMENT_QUERY: readonly QueryParamSpec[] = [
  ['cursor', value => /^[A-Za-z0-9_-]{1,256}$/.test(value)],
  ['size', value => /^[1-9][0-9]{0,2}$/.test(value) && Number(value) <= 50],
];
const CHANGES_QUERY: readonly QueryParamSpec[] = [['since', value => /^[A-Za-z0-9_-]{1,256}$/.test(value)]];

function isExactAllowedMemberEndpoint(method: string, segments: string[]): boolean {
  if (segments[0] === 'member' && suggestionMethods(segments)?.includes(method)) return true;
  if (segments[0] === 'member' && quantitySuggestionMethods(segments)?.includes(method)) return true;
  if (segments[0] === 'member' && reportMethods(segments)?.includes(method)) return true;
  if (segments[0] === 'member' && isCommentRoute(method, segments)) return true;
  if (segments.length < 2 || segments[0] !== 'member') {
    return false;
  }
  if (segments[1] === 'posts') {
    if (segments.length === 4 && isPositiveIntegerSegment(segments[2])) {
      return segments[3] === 'reactions' ? method === 'GET' : segments[3] === 'reaction' && (method === 'PUT' || method === 'DELETE');
    }
    if (segments.length === 2) {
      return method === 'GET' || method === 'POST';
    }
    if (segments.length === 3) {
      return ALLOWED_MEMBER_POST_ID_METHODS.has(method) && isPositiveIntegerSegment(segments[2]);
    }
    return false;
  }
  if (segments[1] === 'feed') {
    return segments.length === 2 && method === 'GET';
  }
  if (segments[1] === 'members') {
    if (segments.length !== 4 || !isPositiveIntegerSegment(segments[2])) {
      return false;
    }
    if (segments[3] === 'posts' || segments[3] === 'relation') {
      return method === 'GET';
    }
    if (segments[3] === 'follow') {
      return ALLOWED_MEMBER_FOLLOW_METHODS.has(method);
    }
    return false;
  }
  const subPath = segments.slice(1).join('/');
  return ALLOWED_MEMBER_ENDPOINTS.has(`${method}:${subPath}`);
}

function isExactPublicFeedEndpoint(method: string, segments: string[]): boolean {
  if (segments[0] === 'public' && isCommentRoute(method, segments)) return true;
  if (method !== 'GET' || segments[0] !== 'public') {
    return false;
  }
  if (segments.length === 4 && segments[1] === 'posts' && isPositiveIntegerSegment(segments[2]) && segments[3] === 'reactions') return true;
  if (segments.length === 2 && segments[1] === 'feed') {
    return true;
  }
  return (
    segments.length === 4 &&
    segments[1] === 'members' &&
    isPositiveIntegerSegment(segments[2]) &&
    segments[3] === 'posts'
  );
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
  'etag',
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

async function readBoundedBody(request: NextRequest, maxBytes: number): Promise<ArrayBuffer | Response> {
  const tooLarge = () => problemResponse(413, 'Payload Too Large', 'PAYLOAD_TOO_LARGE', 'Request body exceeds the byte limit.');
  const length = request.headers.get('content-length');
  if (length !== null) {
    if (!/^[0-9]+$/.test(length)) {
      return problemResponse(400, 'Bad Request', 'BAD_REQUEST', 'Invalid Content-Length.');
    }
    if (BigInt(length) > BigInt(maxBytes)) return tooLarge();
  }
  const reader = request.body?.getReader();
  const buffer = new Uint8Array(maxBytes);
  let size = 0;
  if (reader) {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value.byteLength > maxBytes - size) {
          void reader.cancel().catch(() => {});
          return tooLarge();
        }
        buffer.set(value, size);
        size += value.byteLength;
      }
    } catch {
      return problemResponse(400, 'Bad Request', 'BAD_REQUEST', 'Unable to read request body.');
    } finally {
      reader.releaseLock();
    }
  }
  return buffer.buffer.slice(0, size);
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

function extractRawQuery(rawUrl: string): string | null {
  const hIdx = rawUrl.indexOf('#');
  const beforeHash = hIdx >= 0 ? rawUrl.slice(0, hIdx) : rawUrl;
  const qIdx = beforeHash.indexOf('?');
  return qIdx >= 0 ? beforeHash.slice(qIdx + 1) : null;
}

function invalidQueryResponse(detail: string): Response {
  return problemResponse(400, 'Bad Request', 'INVALID_QUERY', detail);
}

function validateExactRouteQuery(
  request: NextRequest,
  contract: readonly QueryParamSpec[],
): { ok: true; search: string } | { ok: false; response: Response } {
  const headerRawSearch = request.headers.get(RAW_API_QUERY_HEADER);
  const rawQueryFromUrl = extractRawQuery(request.url);

  // Fail-closed: nếu proxy gắn raw-query header thì phải khớp query thô của request.url (không tin header đơn lẻ).
  if (headerRawSearch !== null) {
    const expectedHeaderFromUrl = rawQueryFromUrl ? `?${rawQueryFromUrl}` : '';
    if (headerRawSearch !== expectedHeaderFromUrl) {
      return {
        ok: false,
        response: invalidQueryResponse('Chuỗi truy vấn không khớp giữa URL và proxy.'),
      };
    }
  }

  if (contract.length === 0) {
    if (rawQueryFromUrl !== null) {
      return {
        ok: false,
        response: invalidQueryResponse('Endpoint này không nhận tham số truy vấn.'),
      };
    }
    return { ok: true, search: '' };
  }

  const rawQueryBody = rawQueryFromUrl ?? '';
  if (rawQueryBody.length === 0) {
    return { ok: true, search: '' };
  }

  if (rawQueryBody.length > MAX_EXACT_QUERY_LENGTH) {
    return {
      ok: false,
      response: invalidQueryResponse('Chuỗi truy vấn vượt quá giới hạn cho phép.'),
    };
  }

  for (let i = 0; i < rawQueryBody.length; i++) {
    const code = rawQueryBody.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f || code === 0x20) {
      return {
        ok: false,
        response: invalidQueryResponse('Chuỗi truy vấn không hợp lệ.'),
      };
    }
  }

  const validators = new Map<string, (value: string) => boolean>(contract);
  const parsedValues = new Map<string, string>();

  for (const segment of rawQueryBody.split('&')) {
    const eqIdx = segment.indexOf('=');
    if (eqIdx < 0) {
      return {
        ok: false,
        response: invalidQueryResponse('Tham số truy vấn thiếu dấu =.'),
      };
    }
    if (eqIdx === 0 || eqIdx === segment.length - 1) {
      return {
        ok: false,
        response: invalidQueryResponse('Tên hoặc giá trị tham số truy vấn không được rỗng.'),
      };
    }

    const rawKey = segment.slice(0, eqIdx);
    const rawValue = segment.slice(eqIdx + 1);
    if (rawKey.length > MAX_EXACT_QUERY_KEY_LENGTH || rawValue.length > MAX_EXACT_QUERY_VALUE_LENGTH) {
      return {
        ok: false,
        response: invalidQueryResponse('Tham số truy vấn vượt quá giới hạn cho phép.'),
      };
    }
    if (/[%+#\u0000]/.test(rawKey) || /[%+#\u0000]/.test(rawValue)) {
      return {
        ok: false,
        response: invalidQueryResponse('Giá trị tham số truy vấn không hợp lệ.'),
      };
    }

    const validateValue = validators.get(rawKey);
    if (!validateValue) {
      return {
        ok: false,
        response: invalidQueryResponse('Tham số truy vấn không thuộc hợp đồng endpoint.'),
      };
    }
    if (parsedValues.has(rawKey)) {
      return {
        ok: false,
        response: invalidQueryResponse('Tham số truy vấn không được lặp lại.'),
      };
    }
    if (!validateValue(rawValue)) {
      return {
        ok: false,
        response: invalidQueryResponse('Giá trị tham số truy vấn không hợp lệ.'),
      };
    }
    parsedValues.set(rawKey, rawValue);
  }

  const canonicalPairs: string[] = [];
  for (const [key] of contract) {
    const val = parsedValues.get(key);
    if (val !== undefined) {
      canonicalPairs.push(`${encodeURIComponent(key)}=${encodeURIComponent(val)}`);
    }
  }
  return {
    ok: true,
    search: canonicalPairs.length > 0 ? `?${canonicalPairs.join('&')}` : '',
  };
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

  const suggestionAllowed = suggestionMethods(segments);
  if (suggestionAllowed !== null) {
    if (suggestionAllowed.length === 0) return problemResponse(404, 'Not Found', 'NOT_FOUND', 'Không tìm thấy endpoint.');
    if (!suggestionAllowed.includes(method)) return problemResponse(405, 'Method Not Allowed', 'METHOD_NOT_ALLOWED', 'Phương thức không hợp lệ.', rawPath, { Allow: suggestionAllowed.join(', ') });
  }
  const quantitySuggestionAllowed = quantitySuggestionMethods(segments);
  if (quantitySuggestionAllowed !== null) {
    if (quantitySuggestionAllowed.length === 0) return problemResponse(404, 'Not Found', 'NOT_FOUND', 'Không tìm thấy endpoint.');
    if (!quantitySuggestionAllowed.includes(method)) return problemResponse(405, 'Method Not Allowed', 'METHOD_NOT_ALLOWED', 'Phương thức không hợp lệ.', rawPath, { Allow: quantitySuggestionAllowed.join(', ') });
  }
  const reportAllowed = reportMethods(segments);
  if (reportAllowed !== null) {
    if (reportAllowed.length === 0) return problemResponse(404, 'Not Found', 'NOT_FOUND', 'Không tìm thấy endpoint.');
    if (!reportAllowed.includes(method)) return problemResponse(405, 'Method Not Allowed', 'METHOD_NOT_ALLOWED', 'Phương thức không hợp lệ.', rawPath, { Allow: reportAllowed.join(', ') });
  }
  const allowed = [...ALLOWED_METHODS].filter(m =>
    (m !== 'PATCH' && segments.length >= 2 && ALLOWED_PREFIXES.has(segments[0])) ||
    isExactAllowedMemberEndpoint(m, segments) || isExactPublicFeedEndpoint(m, segments) ||
    isExactPublicViewEvent(m, segments));
  if (!ALLOWED_METHODS.has(method) || (method === 'PATCH' && !(
    allowed.includes('PATCH') && rawPath === `/api/member/comments/${segments[2]}`
  ))) {
    return problemResponse(405, 'Method Not Allowed', 'METHOD_NOT_ALLOWED',
      'Phương thức HTTP không được phép qua proxy.', rawPath,
      { Allow: allowed.filter(m => m !== 'PATCH' || rawPath === `/api/member/comments/${segments[2]}`).join(', ') });
  }

  const exactPublicViewEvent = isExactPublicViewEvent(method, segments);
  const exactPublicFeed = isExactPublicFeedEndpoint(method, segments);
  const exactMemberEndpoint = isExactAllowedMemberEndpoint(method, segments);
  const isAuthPrefix = segments.length >= 2 && segments[0] === 'auth';
  const isAdminPrefix = segments.length >= 2 && segments[0] === 'admin';
  const isAllowedRoute =
    isAuthPrefix || isAdminPrefix || exactPublicViewEvent || exactPublicFeed || exactMemberEndpoint;
  if (!isAllowedRoute) {
    return problemResponse(404, 'Not Found', 'NOT_FOUND', 'Không tìm thấy endpoint.');
  }

  let forwardSearch = '';
  if (suggestionAllowed !== null || quantitySuggestionAllowed !== null || reportAllowed !== null || exactMemberEndpoint || exactPublicViewEvent || exactPublicFeed || isAuthPrefix) {
    const isMemberPostsList =
      exactMemberEndpoint &&
      method === 'GET' &&
      segments.length === 2 &&
      segments[1] === 'posts';
    const isCursorFeedList =
      (exactPublicFeed && segments[3] !== 'reactions') ||
      (exactMemberEndpoint &&
        method === 'GET' &&
        ((segments.length === 2 && segments[1] === 'feed') ||
          (segments.length === 4 && segments[1] === 'members' && segments[3] === 'posts')));
    const queryContract = suggestionAllowed !== null
      ? segments.length === 2 ? (segments[0] === 'admin' ? ADMIN_SUGGESTION_QUERY : MEMBER_SUGGESTION_QUERY) : EMPTY_QUERY_CONTRACT
      : quantitySuggestionAllowed !== null
      ? segments.length === 2 ? MEMBER_SUGGESTION_QUERY : segments.length === 3 ? QUANTITY_INCOMING_QUERY : EMPTY_QUERY_CONTRACT
      : reportAllowed !== null
      ? segments[0] === 'admin' && segments[1] === 'reports' && segments.length === 2 ? REPORT_QUERY : EMPTY_QUERY_CONTRACT
      : isCommentRoute(method, segments)
      ? method !== 'GET' ? EMPTY_QUERY_CONTRACT : segments[4] === 'changes' ? CHANGES_QUERY : COMMENT_QUERY
      : isMemberPostsList
      ? MEMBER_POSTS_LIST_QUERY_CONTRACT
      : isCursorFeedList
        ? FEED_QUERY_CONTRACT
        : EMPTY_QUERY_CONTRACT;
    const queryCheck = validateExactRouteQuery(request, queryContract);
    if (!queryCheck.ok) {
      return queryCheck.response;
    }
    forwardSearch = queryCheck.search;
  } else {
    forwardSearch = incomingUrl.search;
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
  const upstreamUrl = new URL(`${safePathname}${forwardSearch}`, upstreamBase.origin);
  const isAllowedUpstreamPath =
    upstreamUrl.pathname.startsWith('/api/auth/') ||
    upstreamUrl.pathname.startsWith('/api/admin/') ||
    (exactMemberEndpoint && upstreamUrl.pathname.startsWith('/api/member/')) ||
    (exactPublicFeed &&
      (isCommentRoute(method, segments) || segments[3] === 'reactions' || upstreamUrl.pathname === '/api/public/feed' ||
        /^\/api\/public\/members\/[1-9]\d{0,18}\/posts$/.test(upstreamUrl.pathname))) ||
    (method === 'POST' && upstreamUrl.pathname === '/api/public/events/view');
  if (upstreamUrl.origin !== upstreamBase.origin || !isAllowedUpstreamPath) {
    return problemResponse(400, 'Bad Request', 'BAD_REQUEST', 'Đích proxy không hợp lệ.');
  }

  // SEC-31 & SEC-55: chỉ chuyển allowlist header cần thiết; KHÔNG chuyển Host hay X-Forwarded-* do client đặt
  // Route public GET tuyệt đối không chuyển cookie hay Authorization.
  const upstreamHeaders = new Headers();
  if (exactPublicFeed) {
    for (const name of PUBLIC_FEED_FORWARDED_REQ_HEADERS) {
      const val = request.headers.get(name);
      if (val !== null) {
        upstreamHeaders.set(name, val);
      }
    }
  } else if (exactMemberEndpoint) {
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
    // Byte limits mirror PostReactionController, PostMemberController, ViewEventController and CatalogSuggestionMemberController.
    const maxBytes = (suggestionAllowed !== null || quantitySuggestionAllowed !== null) ? 4096 : reportAllowed !== null ? 2048 : isCommentRoute(method, segments) ? segments[3] === 'typing' ? 64 : 8192 : exactMemberEndpoint && segments[1] === 'posts'
      ? segments[3] === 'reaction' ? 1024 : 262144
      : exactPublicViewEvent ? 4096 : undefined;
    const buf = maxBytes === undefined ? await request.arrayBuffer() : await readBoundedBody(request, maxBytes);
    if (buf instanceof Response) return buf;
    if (buf.byteLength > 0) {
      bodyBuffer = buf;
    }
  }

  if (segments[1] === 'posts' && segments[3] === 'reaction' && method === 'PUT') {
    try {
      const value: unknown = JSON.parse(new TextDecoder().decode(bodyBuffer));
      if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 1 || !('kind' in value) || typeof value.kind !== 'string' || !['like', 'love', 'yum', 'wow'].includes(value.kind)) throw new Error();
    } catch {
      return problemResponse(400, 'Bad Request', 'INVALID_PARAMETER', 'Invalid reaction kind');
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

  if (upstreamRes.status >= 300 && upstreamRes.status < 400 && upstreamRes.status !== 304) {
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
  if (!exactPublicFeed) {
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
  }
  responseHeaders.set('Cache-Control', 'no-store');
  responseHeaders.set('X-Robots-Tag', 'noindex, nofollow');

  if (upstreamRes.status === 304 || upstreamRes.status === 204 || upstreamRes.status === 205) {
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
