import { redirect } from 'next/navigation';
import { AdminRecipeFormClient } from '@/components/admin/RecipeForm/AdminRecipeFormClient';
import { Card } from '@/components/ui/Card';
import { buildAdminLoginHref } from '@/lib/admin/navigation';
import { getServerAdminSession } from '@/lib/admin/serverAuth';
import { apiGet } from '@/lib/api/client';
import { getAdminMessages } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { isValidPublicCatalog } from '@/lib/results/match';

export const dynamic = 'force-dynamic';

export default async function AdminNewRecipePage() {
  const session = await getServerAdminSession();
  if (session.status === 'unauthenticated') {
    redirect(buildAdminLoginHref('/admin/recipes/new', session.hadSessionCookie));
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
    const adm = getAdminMessages();
    return (
      <Card className="mx-auto flex max-w-[720px] flex-col gap-3">
        <h1 className="!m-0 font-display text-xl font-extrabold text-ink">
          {adm.errors.catalogCreateFailedTitle}
        </h1>
        <p className="!m-0 text-sm text-ink-muted">
          {adm.errors.catalogCreateFailedDesc}
        </p>
      </Card>
    );
  }

  return <AdminRecipeFormClient mode="create" catalog={catalog} />;
}
