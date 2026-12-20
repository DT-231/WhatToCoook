import type { Metadata } from 'next';
import { locale as getLocale } from 'next/root-params';
import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
import { getMessages, isLocale } from '@/lib/i18n';

export async function generateMetadata(): Promise<Metadata> {
  const rawLocale = await getLocale();
  const locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);
  return {
    title: `${m.msg.m04} · ${m.app.name}`,
    description: m.msg.m04,
    robots: { index: false, follow: false },
  };
}

export default async function NotFound() {
  const rawLocale = await getLocale();
  const locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);

  return (
    <ErrorPageTemplate
      symbol="?"
      errorKind="404"
      title={m.msg.m04}
      description={m.errors.notFoundHint}
      primaryLink={{ href: `/${locale}`, label: m.errors.goHome }}
      secondaryLink={{ href: `/${locale}/results`, label: m.errors.browseRecipes }}
    />
  );
}
