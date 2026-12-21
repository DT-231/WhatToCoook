import { redirect } from 'next/navigation';
import { AdminPolicyListClient } from '@/components/admin/AdminPolicyListClient';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';

export const dynamic = 'force-dynamic';

export default async function AdminPoliciesPage() {
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref('/admin/policies', session.hadSessionCookie));
  }
  if (session.status !== 'authenticated') {
    return null;
  }

  return <AdminPolicyListClient />;
}
