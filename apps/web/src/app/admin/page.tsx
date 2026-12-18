import { redirect } from 'next/navigation';
import { AdminOverview } from '@/components/admin/AdminOverview';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';

export const dynamic = 'force-dynamic';

export default async function AdminHomePage() {
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref('/admin', session.hadSessionCookie));
  }
  if (session.status !== 'authenticated') {
    return null;
  }
  return <AdminOverview username={session.user.username} />;
}
