import Link from 'next/link';
import { forbidden, notFound, redirect } from 'next/navigation';
import { AdminRecipePreviewClient } from '@/components/admin/AdminRecipePreviewClient';
import { Card } from '@/components/ui/Card';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { toPublicRecipePreview } from '@/lib/admin/recipes';
import { getServerAdminSession } from '@/lib/admin/serverAuth';
import { getServerAdminRecipe } from '@/lib/admin/serverRecipes';
import { getAdminMessages } from '@/lib/i18n';

export const dynamic = 'force-dynamic';

export default async function AdminPreviewRecipePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(
      buildAdminLoginHref(
        `/admin/recipes/${encodeURIComponent(id)}/preview`,
        session.hadSessionCookie,
      ),
    );
  }
  if (session.status !== 'authenticated') {
    return null;
  }

  const adminRes = await getServerAdminRecipe(id);

  if (adminRes.status === 'unauthenticated') {
    redirect(
      buildAdminLoginHref(
        `/admin/recipes/${encodeURIComponent(id)}/preview`,
        adminRes.hadSessionCookie,
      ),
    );
  }
  if (adminRes.status === 'forbidden') {
    forbidden();
  }
  if (adminRes.status === 'not_found') {
    notFound();
  }
  if (adminRes.status !== 'ok') {
    const adm = getAdminMessages();
    return (
      <Card className="mx-auto flex max-w-[720px] flex-col gap-3">
        <h1 className="!m-0 font-display text-xl font-extrabold text-ink">
          {adm.errors.previewLoadFailedTitle}
        </h1>
        <p className="!m-0 text-sm text-ink-muted">
          {adm.errors.previewLoadFailedDesc}
        </p>
        <div>
          <Link
            href={`/admin/recipes/${encodeURIComponent(id)}`}
            className="inline-flex min-h-11 items-center rounded-nb border-3 border-ink bg-white px-4 py-2 font-mono text-sm font-bold text-ink no-underline shadow-nb-sm"
          >
            {adm.errors.backToEditor}
          </Link>
        </div>
      </Card>
    );
  }

  return (
    <AdminRecipePreviewClient
      recipe={toPublicRecipePreview(adminRes.data)}
      initialStatus={adminRes.data.status}
      initialVersion={adminRes.data.version}
    />
  );
}
