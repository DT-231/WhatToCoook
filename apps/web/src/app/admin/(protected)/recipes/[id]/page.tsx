import Link from 'next/link';
import { forbidden, notFound, redirect } from 'next/navigation';
import { AdminRecipeFormClient } from '@/components/admin/RecipeForm/AdminRecipeFormClient';
import { Card } from '@/components/ui/Card';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';
import { getServerAdminRecipe } from '@/lib/admin/serverRecipes';
import { apiGet } from '@/lib/api/client';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { isValidPublicCatalog } from '@/lib/results/match';

export const dynamic = 'force-dynamic';

export default async function AdminEditRecipePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(
      buildAdminLoginHref(
        `/admin/recipes/${encodeURIComponent(id)}`,
        session.hadSessionCookie,
      ),
    );
  }
  if (session.status !== 'authenticated') {
    return null;
  }

  const [recipeRes, rawSearch] = await Promise.all([
    getServerAdminRecipe(id),
    searchParams ?? Promise.resolve({} as Record<string, string | string[] | undefined>),
  ]);

  if (recipeRes.status === 'unauthenticated') {
    redirect(
      buildAdminLoginHref(
        `/admin/recipes/${encodeURIComponent(id)}`,
        recipeRes.hadSessionCookie,
      ),
    );
  }
  if (recipeRes.status === 'forbidden') {
    forbidden();
  }
  if (recipeRes.status === 'not_found') {
    notFound();
  }
  if (recipeRes.status !== 'ok') {
    return (
      <Card className="mx-auto flex max-w-[720px] flex-col gap-3">
        <h1 className="!m-0 font-display text-xl font-extrabold text-ink">
          Chưa tải được công thức
        </h1>
        <p className="!m-0 text-sm text-ink-muted">
          Tạm thời không kết nối được máy chủ quản trị. Vui lòng tải lại trang để thử lại.
        </p>
        <div>
          <Link
            href="/admin/recipes"
            className="inline-flex min-h-11 items-center rounded-nb border-3 border-ink bg-white px-4 py-2 font-mono text-sm font-bold text-ink no-underline shadow-nb-sm"
          >
            ← Quay lại danh sách
          </Link>
        </div>
      </Card>
    );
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
      <Card className="mx-auto flex max-w-[720px] flex-col gap-3">
        <h1 className="!m-0 font-display text-xl font-extrabold text-ink">
          Chưa tải được danh mục món ăn
        </h1>
        <p className="!m-0 text-sm text-ink-muted">
          Tạm thời không lấy được danh mục nguyên liệu, đơn vị và nhóm ẩm thực từ máy chủ. Vui lòng tải lại trang để thử lại.
        </p>
      </Card>
    );
  }

  const initialNotice =
    rawSearch?.submitted === '1'
      ? 'submitted'
      : rawSearch?.published === '1'
        ? 'published'
        : rawSearch?.saved === '1'
          ? 'saved'
          : null;

  return (
    <AdminRecipeFormClient
      mode="edit"
      catalog={catalog}
      initialRecipe={recipeRes.data}
      initialNotice={initialNotice}
    />
  );
}
