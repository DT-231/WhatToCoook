import { headers } from 'next/headers';
import { forbidden, redirect } from 'next/navigation';
import { AdminShell } from '@/components/admin/AdminShell';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';
import { ADMIN_PATH_HEADER } from '@/proxy';

export const dynamic = 'force-dynamic';

export default async function AdminProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const reqHeaders = await headers();
  const currentAdminPath = reqHeaders.get(ADMIN_PATH_HEADER) ?? '/admin';
  const session = await getServerAdminSession();

  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref(currentAdminPath, session.hadSessionCookie));
  }

  if (session.status === 'forbidden') {
    forbidden();
  }

  if (session.status === 'error') {
    throw new Error('ADMIN_SESSION_UPSTREAM_ERROR');
  }

  return <AdminShell user={session.user}>{children}</AdminShell>;
}
