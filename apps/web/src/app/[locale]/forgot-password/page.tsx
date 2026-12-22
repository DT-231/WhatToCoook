import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MemberForgotPasswordClient } from '@/components/member/MemberForgotPasswordClient';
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
    title: `${m.member.forgotPassword.metaTitle} · ${m.app.name}`,
    description: m.member.forgotPassword.subtitle,
    robots: { index: false, follow: false },
  };
}

export default async function MemberForgotPasswordPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = getMessages(locale);
  return <MemberForgotPasswordClient locale={locale} m={m} />;
}
