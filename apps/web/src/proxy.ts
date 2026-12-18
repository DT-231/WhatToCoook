import { NextResponse, type NextRequest } from 'next/server';

export const ADMIN_PATH_HEADER = 'x-wtc-admin-path';

export function proxy(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  // Luôn xóa header do client tự chèn trước khi gắn đường dẫn nội bộ tin cậy cho layout SSR.
  requestHeaders.delete(ADMIN_PATH_HEADER);
  requestHeaders.set(ADMIN_PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });
  response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  return response;
}

export const config = {
  matcher: ['/admin', '/admin/:path*'],
};
