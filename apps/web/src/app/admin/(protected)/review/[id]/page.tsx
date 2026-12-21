import Link from 'next/link';
import { forbidden, notFound, redirect } from 'next/navigation';
import { AdminReviewDetailClient } from '@/components/admin/AdminReviewDetailClient';
import { Card } from '@/components/ui/Card';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';
import { getServerAdminRecipe } from '@/lib/admin/serverRecipes';
import { getAdminMessages } from '@/lib/i18n';

export const dynamic = 'force-dynamic';

export default async function AdminReviewDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(
      buildAdminLoginHref(
        `/admin/review/${encodeURIComponent(id)}`,
        session.hadSessionCookie,
      ),
    );
  }
  if (session.status !== 'authenticated') {
    return null;
  }

  const recipeRes = await getServerAdminRecipe(id);
  if (recipeRes.status === 'unauthenticated') {
    redirect(
      buildAdminLoginHref(
        `/admin/review/${encodeURIComponent(id)}`,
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
    const adm = getAdminMessages();
    return (
      <Card className="mx-auto flex max-w-[720px] flex-col gap-3">
        <h1 className="!m-0 font-display text-xl font-extrabold text-ink">
          {adm.errors.reviewLoadFailedTitle}
        </h1>
        <p className="!m-0 text-sm text-ink-muted">
          {adm.errors.reviewLoadFailedDesc}
        </p>
        <div>
          <Link
            href="/admin/review"
            className="inline-flex min-h-11 items-center rounded-nb border-3 border-ink bg-white px-4 py-2 font-mono text-sm font-bold text-ink no-underline shadow-nb-sm"
          >
            {adm.errors.reviewNotFoundPrimary}
          </Link>
        </div>
      </Card>
    );
  }

  return <AdminReviewDetailClient initialRecipe={recipeRes.data} />;
}
