import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MemberResetPasswordClient } from '@/components/member/MemberResetPasswordClient';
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
    title: `${m.member.resetPassword.metaTitle} · ${m.app.name}`,
    description: m.member.resetPassword.subtitle,
    robots: { index: false, follow: false },
  };
}

export default async function MemberResetPasswordPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = getMessages(locale);
  return <MemberResetPasswordClient locale={locale} m={m} />;
}
