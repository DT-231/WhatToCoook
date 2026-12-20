import { redirect } from 'next/navigation';
import { AdminRecipeListClient } from '@/components/admin/AdminRecipeListClient';
import { Card } from '@/components/ui/Card';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { parseAdminRecipeStatusFilter } from '@/lib/admin/recipes';
import { getServerAdminSession } from '@/lib/admin/serverAuth';
import { apiGet } from '@/lib/api/client';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { isValidPublicCatalog } from '@/lib/results/match';

export const dynamic = 'force-dynamic';

type RawSearchParams = Record<string, string | string[] | undefined>;

export default async function AdminRecipesPage({
  searchParams,
}: {
  searchParams?: Promise<RawSearchParams>;
}) {
  const rawSearch = (await searchParams) ?? {};
  const initialStatus = parseAdminRecipeStatusFilter(rawSearch.status);
  const nextPath = initialStatus
    ? `/admin/recipes?status=${initialStatus}`
    : '/admin/recipes';

  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref(nextPath, session.hadSessionCookie));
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

  if (!catalog) {
    return (
      <Card className="mx-auto max-w-[720px] flex flex-col gap-3">
        <h1 className="!m-0 font-display text-xl font-extrabold text-ink">
          Chưa tải được danh mục món ăn
        </h1>
        <p className="!m-0 text-sm text-ink-muted">
          Tạm thời không lấy được danh mục nhóm ẩm thực và nguyên liệu từ máy chủ. Vui lòng tải lại trang để thử lại.
        </p>
      </Card>
    );
  }

  return <AdminRecipeListClient catalog={catalog} initialStatus={initialStatus} />;
}
