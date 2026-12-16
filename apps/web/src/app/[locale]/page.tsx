import { notFound } from 'next/navigation';
import { EmptyState } from '@/components/ui/EmptyState';
import { getMessages, isLocale } from '@/lib/i18n';

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = getMessages(locale);
  return (
    <>
      <h1>{m.app.name}</h1>
      <EmptyState message={m.home.placeholder} />
    </>
  );
}
