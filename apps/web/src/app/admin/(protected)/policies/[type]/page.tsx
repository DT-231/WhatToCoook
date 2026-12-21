import { forbidden, notFound, redirect } from 'next/navigation';
import { AdminPolicyEditorClient } from '@/components/admin/AdminPolicyEditorClient';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';
import { getServerAdminPolicy } from '@/lib/policy/serverApi';
import { isPolicyType } from '@/lib/policy/types';

export const dynamic = 'force-dynamic';

export default async function AdminPolicyEditorPage({
  params,
}: {
  params: Promise<{ type: string }>;
}) {
  const { type } = await params;
  if (!isPolicyType(type)) {
    notFound();
  }

  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref(`/admin/policies/${type}`, session.hadSessionCookie));
  }
  if (session.status === 'forbidden') {
    forbidden();
  }
  if (session.status !== 'authenticated') {
    throw new Error('ADMIN_SESSION_UPSTREAM_ERROR');
  }

  const policyRes = await getServerAdminPolicy(type);
  if (policyRes.status === 'unauthenticated') {
    redirect(buildAdminLoginHref(`/admin/policies/${type}`, policyRes.hadSessionCookie));
  }
  if (policyRes.status === 'forbidden') {
    forbidden();
  }
  if (policyRes.status === 'not_found') {
    notFound();
  }
  if (policyRes.status !== 'ok') {
    throw new Error('ADMIN_POLICY_UPSTREAM_ERROR');
  }

  return <AdminPolicyEditorClient type={type} initialDetail={policyRes.data} />;
}
