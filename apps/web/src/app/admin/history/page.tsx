import { redirect } from 'next/navigation';
import { AdminHistoryClient } from '@/components/admin/AdminHistoryClient';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';

export const dynamic = 'force-dynamic';

export default async function AdminHistoryPage() {
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref('/admin/history', session.hadSessionCookie));
  }
  if (session.status !== 'authenticated') {
    return null;
  }

  return <AdminHistoryClient />;
}
