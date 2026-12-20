import { redirect } from 'next/navigation';
import { AdminCatalogClient } from '@/components/admin/AdminCatalogClient';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';

export const dynamic = 'force-dynamic';

export default async function AdminCatalogPage() {
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref('/admin/catalog', session.hadSessionCookie));
  }
  if (session.status !== 'authenticated') {
    return null;
  }

  return <AdminCatalogClient />;
}
