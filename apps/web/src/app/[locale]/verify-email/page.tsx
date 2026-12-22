import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MemberVerifyEmailClient } from '@/components/member/MemberVerifyEmailClient';
import { getMessages, isLocale } from '@/lib/i18n';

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
    title: `${m.member.verifyEmail.metaTitle} · ${m.app.name}`,
    description: m.member.verifyEmail.subtitle,
    robots: { index: false, follow: false },
  };
}

export default async function MemberVerifyEmailPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = getMessages(locale);
  return <MemberVerifyEmailClient locale={locale} m={m} />;
}
