import { NextResponse, type NextRequest } from 'next/server';

export const ADMIN_PATH_HEADER = 'x-wtc-admin-path';
export const RAW_API_QUERY_HEADER = 'x-wtc-raw-query';

function buildAdminPath(request: NextRequest): string {
  if (!request.nextUrl.searchParams.has('_rsc')) {
    return `${request.nextUrl.pathname}${request.nextUrl.search}`;
  }
  const cleanParams = new URLSearchParams(request.nextUrl.searchParams);
  cleanParams.delete('_rsc');
  const qs = cleanParams.toString();
  return qs ? `${request.nextUrl.pathname}?${qs}` : request.nextUrl.pathname;
}

export function proxy(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  // Luôn xóa header nội bộ do client tự chèn trước khi gắn giá trị tin cậy.
  requestHeaders.delete(ADMIN_PATH_HEADER);
  requestHeaders.delete(RAW_API_QUERY_HEADER);

  const { pathname } = request.nextUrl;
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    requestHeaders.set(RAW_API_QUERY_HEADER, request.nextUrl.search);
  } else {
    requestHeaders.set(ADMIN_PATH_HEADER, buildAdminPath(request));
  }

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return response;
}

export const config = {
  matcher: ['/admin', '/admin/:path*', '/api', '/api/:path*'],
};
