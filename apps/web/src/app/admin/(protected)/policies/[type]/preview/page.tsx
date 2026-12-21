import { forbidden, notFound, redirect } from 'next/navigation';
import { AdminPolicyPreviewClient } from '@/components/admin/AdminPolicyPreviewClient';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';
import { getServerAdminPolicy, getServerAdminPolicyVersion } from '@/lib/policy/serverApi';
import { isPolicyType } from '@/lib/policy/types';

export const dynamic = 'force-dynamic';

export default async function AdminPolicyPreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ type: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { type } = await params;
  if (!isPolicyType(type)) {
    notFound();
  }

  const rawSearch = (await searchParams) ?? {};
  const rawVersionId = typeof rawSearch.versionId === 'string' ? rawSearch.versionId.trim() : '';
  const hasVersionIdParam = rawVersionId.length > 0;
  let parsedVersionId: number | null = null;
  if (hasVersionIdParam) {
    if (!/^\d+$/.test(rawVersionId)) {
      notFound();
    }
    parsedVersionId = Number.parseInt(rawVersionId, 10);
    if (!Number.isSafeInteger(parsedVersionId) || parsedVersionId <= 0) {
      notFound();
    }
  }

  const nextPath = hasVersionIdParam
    ? `/admin/policies/${type}/preview?versionId=${parsedVersionId}`
    : `/admin/policies/${type}/preview`;

  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref(nextPath, session.hadSessionCookie));
  }
  if (session.status === 'forbidden') {
    forbidden();
  }
  if (session.status !== 'authenticated') {
    throw new Error('ADMIN_SESSION_UPSTREAM_ERROR');
  }

  const detailRes = await getServerAdminPolicy(type);
  if (detailRes.status === 'unauthenticated') {
    redirect(buildAdminLoginHref(nextPath, detailRes.hadSessionCookie));
  }
  if (detailRes.status === 'forbidden') {
    forbidden();
  }
  if (detailRes.status === 'not_found') {
    notFound();
  }
  if (detailRes.status !== 'ok') {
    throw new Error('ADMIN_POLICY_UPSTREAM_ERROR');
  }

  if (parsedVersionId !== null) {
    const versionRes = await getServerAdminPolicyVersion(type, parsedVersionId);
    if (versionRes.status === 'unauthenticated') {
      redirect(buildAdminLoginHref(nextPath, versionRes.hadSessionCookie));
    }
    if (versionRes.status === 'forbidden') {
      forbidden();
    }
    if (versionRes.status === 'not_found') {
      notFound();
    }
    if (versionRes.status !== 'ok') {
      throw new Error('ADMIN_POLICY_VERSION_UPSTREAM_ERROR');
    }

    return (
      <AdminPolicyPreviewClient
        type={type}
        detail={detailRes.data}
        version={versionRes.data}
      />
    );
  }

  const version = detailRes.data.draft ?? detailRes.data.published;
  return <AdminPolicyPreviewClient type={type} detail={detailRes.data} version={version} />;
}
