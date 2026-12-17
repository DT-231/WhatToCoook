import { notFound } from 'next/navigation';
import { KitchenPicker } from '@/components/kitchen/KitchenPicker';
import { apiGet } from '@/lib/api/client';
import { getMessages, isLocale } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';

export const dynamic = 'force-dynamic';

async function loadPublicCatalog(): Promise<PublicCatalog | null> {
  try {
    const data = await apiGet<PublicCatalog>('/api/public/catalog');
    return Array.isArray(data?.ingredients) ? data : null;
  } catch {
    return null;
  }
}

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = getMessages(locale);
  const catalog = await loadPublicCatalog();
  return <KitchenPicker locale={locale} m={m} catalog={catalog} />;
}
