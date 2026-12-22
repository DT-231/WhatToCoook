import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { MemberLoginClient } from '@/components/member/MemberLoginClient';
import { getMessages, isLocale } from '@/lib/i18n';
import { getServerMemberSession } from '@/lib/member/serverAuth';
import { sanitizeMemberNextPath } from '@/lib/member/tokenFragment';

export const dynamic = 'force-dynamic';

type RawSearchParams = Record<string, string | string[] | undefined>;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);
  return {
    title: `${m.member.login.metaTitle} · ${m.app.name}`,
    description: m.member.login.subtitle,
    robots: { index: false, follow: false },
  };
}

export default async function MemberLoginPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<RawSearchParams>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const raw = (await searchParams) ?? {};
  const session = await getServerMemberSession();
  if (session.status === 'authenticated') {
    redirect(sanitizeMemberNextPath(raw.next, locale));
  }
  const m = getMessages(locale);
  return (
    <MemberLoginClient
      locale={locale}
      m={m}
      nextPath={raw.next}
      initialExpired={raw.expired === '1'}
    />
  );
}
