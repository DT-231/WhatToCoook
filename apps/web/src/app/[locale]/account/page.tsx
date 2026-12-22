import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { MemberAccountClient } from '@/components/member/MemberAccountClient';
import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
import { getMessages, isLocale } from '@/lib/i18n';
import { getServerMemberSession } from '@/lib/member/serverAuth';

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
    title: `${m.member.account.metaTitle} · ${m.app.name}`,
    description: m.member.account.subtitle,
    robots: { index: false, follow: false },
  };
}

export default async function MemberAccountPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = getMessages(locale);
  const session = await getServerMemberSession();

  if (session.status === 'unauthenticated') {
    redirect(`/${locale}/login${session.hadSessionCookie ? '?expired=1' : ''}`);
  }

  if (session.status === 'forbidden') {
    return (
      <ErrorPageTemplate
        symbol="!"
        errorKind="403"
        title={m.member.account.forbiddenTitle}
        description={m.member.account.forbiddenDescription}
        primaryLink={{ href: `/${locale}/login`, label: m.member.common.goSignIn }}
        secondaryLink={{ href: `/${locale}`, label: m.member.common.goHome }}
      />
    );
  }

  if (session.status === 'error') {
    return (
      <ErrorPageTemplate
        symbol="!"
        errorKind="temporary"
        title={m.member.account.loadErrorTitle}
        description={m.member.account.loadErrorDescription}
        primaryLink={{ href: `/${locale}/account`, label: m.common.retry }}
        secondaryLink={{ href: `/${locale}`, label: m.member.common.goHome }}
      />
    );
  }

  return <MemberAccountClient locale={locale} m={m} initialProfile={session.member} />;
}
