import { redirect } from 'next/navigation';
import { AdminReportsClient } from '@/components/admin/AdminReportsClient';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';
export const dynamic = 'force-dynamic';
export default async function ReportsPage() {
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') redirect(buildAdminLoginHref('/admin/reports', session.hadSessionCookie));
  if (session.status !== 'authenticated') return null;
  return <AdminReportsClient />;
}
