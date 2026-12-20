import { redirect } from 'next/navigation';
import { AdminReviewQueueClient } from '@/components/admin/AdminReviewQueueClient';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';
import { apiGet } from '@/lib/api/client';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { isValidPublicCatalog } from '@/lib/results/match';

export const dynamic = 'force-dynamic';

export default async function AdminReviewQueuePage() {
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref('/admin/review', session.hadSessionCookie));
  }
  if (session.status !== 'authenticated') {
    return null;
  }

  let catalog: PublicCatalog | null = null;
  try {
    const raw = await apiGet<unknown>('/api/public/catalog');
    if (isValidPublicCatalog(raw)) {
      catalog = raw;
    }
  } catch {
    catalog = null;
  }

  return <AdminReviewQueueClient catalog={catalog} />;
}
