import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { MemberRegisterClient } from '@/components/member/MemberRegisterClient';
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
    title: `${m.member.register.metaTitle} · ${m.app.name}`,
    description: m.member.register.subtitle,
    robots: { index: false, follow: false },
  };
}

export default async function MemberRegisterPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const session = await getServerMemberSession();
  if (session.status === 'authenticated') {
    redirect(`/${locale}/account`);
  }
  const m = getMessages(locale);
  return <MemberRegisterClient locale={locale} m={m} />;
}
