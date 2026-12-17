import type { Metadata } from 'next';
import { Be_Vietnam_Pro, Space_Grotesk } from 'next/font/google';
import { Footer } from '@/components/layout/Footer';
import { Header } from '@/components/layout/Header';
import { getMessages, isLocale, locales } from '@/lib/i18n';
import '@/styles/globals.css';

const display = Space_Grotesk({ subsets: ['latin', 'vietnamese'], weight: ['700'], variable: '--f-display' });
const body = Be_Vietnam_Pro({ subsets: ['latin', 'vietnamese'], weight: ['400', '700'], variable: '--f-body' });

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
    <html lang={locale} className={`${display.variable} ${body.variable}`}>
      <body>
        <Header locale={locale} m={m} />
        <main className="mx-auto w-full max-w-[1200px] flex-1 px-4 py-6 md:px-6">{children}</main>
        <Footer locale={locale} m={m} />
      </body>
    </html>
  );
}
