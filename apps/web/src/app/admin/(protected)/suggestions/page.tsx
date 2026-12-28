import { redirect } from 'next/navigation';
import { AdminSuggestionsClient } from '@/components/admin/AdminSuggestionsClient';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';

export const dynamic = 'force-dynamic';

export default async function AdminSuggestionsPage() {
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref('/admin/suggestions', session.hadSessionCookie));
  }
  if (session.status !== 'authenticated') return null;
  return <AdminSuggestionsClient />;
}
