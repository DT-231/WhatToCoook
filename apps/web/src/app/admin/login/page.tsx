import { redirect } from 'next/navigation';
import { AdminForbiddenView } from '@/components/admin/AdminForbiddenView';
import { AdminLoginForm } from '@/components/admin/AdminLoginForm';
import { sanitizeAdminNextPath } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';

export const dynamic = 'force-dynamic';

type RawSearchParams = Record<string, string | string[] | undefined>;

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams?: Promise<RawSearchParams>;
}) {
  const raw = (await searchParams) ?? {};
  const safeNext = sanitizeAdminNextPath(raw.next);
  const session = await getServerAdminSession();

  if (session.status === 'authenticated') {
    redirect(safeNext);
  }

  if (session.status === 'forbidden') {
    return <AdminForbiddenView username={session.username} />;
  }

  return (
    <AdminLoginForm
      nextPath={safeNext}
      initialExpired={raw.expired === '1'}
      initialUpstreamError={session.status === 'error'}
    />
  );
}
