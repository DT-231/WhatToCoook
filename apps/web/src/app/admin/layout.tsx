import type { Metadata } from 'next';
import { Be_Vietnam_Pro, JetBrains_Mono } from 'next/font/google';
import { headers } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AdminForbiddenView } from '@/components/admin/AdminForbiddenView';
import { AdminPublicFrame, AdminShell } from '@/components/admin/AdminShell';
import { Card } from '@/components/ui/Card';
import {
  buildAdminLoginHref,
  isAdminLoginPath,
  sanitizeAdminNextPath,
} from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';
import { ADMIN_PATH_HEADER } from '@/proxy';
import '@/styles/globals.css';

const body = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '700', '800'],
  variable: '--f-body',
});
const mono = JetBrains_Mono({
  subsets: ['latin', 'vietnamese'],
  weight: ['500', '700'],
  variable: '--f-mono',
});

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'WhatToCook Admin',
  robots: {
    index: false,
    follow: false,
  },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const reqHeaders = await headers();
  const currentAdminPath = reqHeaders.get(ADMIN_PATH_HEADER) ?? '/admin';
  const currentPathname = currentAdminPath.split('?')[0] ?? '/admin';

  if (isAdminLoginPath(currentPathname)) {
    return (
      <html lang="vi" className={`${body.variable} ${mono.variable}`}>
        <body>
          <AdminPublicFrame>{children}</AdminPublicFrame>
        </body>
      </html>
    );
  }

  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref(currentAdminPath, session.hadSessionCookie));
  }

  if (session.status === 'forbidden') {
    return (
      <html lang="vi" className={`${body.variable} ${mono.variable}`}>
        <body>
          <AdminPublicFrame>
            <AdminForbiddenView username={session.username} />
          </AdminPublicFrame>
        </body>
      </html>
    );
  }

  if (session.status === 'error') {
    return (
      <html lang="vi" className={`${body.variable} ${mono.variable}`}>
        <body>
          <AdminPublicFrame>
            <section className="mx-auto flex w-full max-w-[560px] flex-col gap-4">
              <Card className="flex flex-col gap-4 shadow-nb-lg">
                <h1 className="!m-0 font-display text-xl leading-tight font-extrabold text-ink">
                  Tạm thời chưa kết nối được máy chủ quản trị
                </h1>
                <p className="!m-0 text-sm text-ink-muted">
                  Chưa kiểm tra được phiên đăng nhập hiện tại. Nội dung nháp trên trình duyệt vẫn được giữ nguyên.
                </p>
                <div className="flex flex-wrap gap-2.5">
                  <Link
                    href={sanitizeAdminNextPath(currentAdminPath)}
                    className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-orange px-5 py-2.5 font-mono text-[15px] font-bold tracking-[0.02em] text-black no-underline shadow-nb"
                  >
                    Thử lại
                  </Link>
                  <Link
                    href="/vi"
                    className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-5 py-2.5 font-mono text-[15px] font-bold tracking-[0.02em] text-black no-underline shadow-nb"
                  >
                    Về trang công khai
                  </Link>
                </div>
              </Card>
            </section>
          </AdminPublicFrame>
        </body>
      </html>
    );
  }

  return (
    <html lang="vi" className={`${body.variable} ${mono.variable}`}>
      <body>
        <AdminShell user={session.user}>{children}</AdminShell>
      </body>
    </html>
  );
}
