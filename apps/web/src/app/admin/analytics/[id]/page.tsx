import { redirect } from 'next/navigation';
import { AdminRecipeAnalyticsClient } from '@/components/admin/AdminRecipeAnalyticsClient';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';

export const dynamic = 'force-dynamic';

export default async function AdminRecipeAnalyticsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const nextPath = `/admin/analytics/${encodeURIComponent(id)}`;
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref(nextPath, session.hadSessionCookie));
  }
  if (session.status !== 'authenticated') {
    return null;
  }
  return <AdminRecipeAnalyticsClient recipeId={id} />;
}
