import { redirect } from 'next/navigation';
import { AdminAnalyticsOverviewClient } from '@/components/admin/AdminAnalyticsOverviewClient';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';

export const dynamic = 'force-dynamic';

export default async function AdminAnalyticsPage() {
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref('/admin/analytics', session.hadSessionCookie));
  }
  if (session.status !== 'authenticated') {
    return null;
  }
  return <AdminAnalyticsOverviewClient />;
}
