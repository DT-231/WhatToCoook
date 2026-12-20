import type { Metadata } from 'next';
import { Be_Vietnam_Pro, JetBrains_Mono } from 'next/font/google';
import { Footer } from '@/components/layout/Footer';
import { Header } from '@/components/layout/Header';
import { getMessages, isLocale, locales } from '@/lib/i18n';
import '@/styles/globals.css';

const body = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '700', '800'],
  variable: '--f-body',
});
const mono = JetBrains_Mono({
  subsets: ['latin', 'vietnamese'],
  weight: ['500', '700'],
  variable: '--f-mono',
});

export const generateStaticParams = () => locales.map((locale) => ({ locale }));

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return { title: 'WhatToCook', description: getMessages(isLocale(locale) ? locale : 'vi').app.tagline };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale: raw } = await params;
  const locale = isLocale(raw) ? raw : 'vi';
  const m = getMessages(locale);
  return (
    <html lang={locale} className={`${body.variable} ${mono.variable}`}>
      <body>
        <Header locale={locale} m={m} />
        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 pt-4 pb-6 md:px-6 md:py-8 lg:px-8 lg:py-12">
          {children}
        </main>
        <Footer locale={locale} m={m} />
      </body>
    </html>
  );
}
