import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { IncomingQuantitySuggestionsClient } from '@/components/suggestions/IncomingQuantitySuggestionsClient';
import { getMessages, isLocale } from '@/lib/i18n';
import { getServerMemberSession } from '@/lib/member/serverAuth';
import { MemberGateFallback } from '@/lib/posts/serverGate';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);
  return {
    title: `${m.quantitySuggestions.incoming.metaTitle} · ${m.app.name}`,
    description: m.quantitySuggestions.incoming.metaDescription,
    robots: { index: false, follow: false },
  };
}

export default async function IncomingSuggestionsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = getMessages(locale);
  const session = await getServerMemberSession();

  if (session.status === 'forbidden' || session.status === 'error') {
    return (
      <MemberGateFallback
        kind={session.status}
        locale={locale}
        m={m}
        retryHref={`/${locale}/suggestions/incoming`}
      />
    );
  }

  return (
    <IncomingQuantitySuggestionsClient
      locale={locale}
      m={m}
      member={session.status === 'authenticated' ? session.member : null}
    />
  );
}
