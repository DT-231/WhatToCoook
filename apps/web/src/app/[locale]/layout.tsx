import type { Metadata } from 'next';
import { Be_Vietnam_Pro, JetBrains_Mono } from 'next/font/google';
import { Footer } from '@/components/layout/Footer';
import { Header } from '@/components/layout/Header';
import { MemberSessionProvider } from '@/components/member/MemberSessionProvider';
import { getMessages, isLocale, locales } from '@/lib/i18n';
import { getServerMemberSession } from '@/lib/member/serverAuth';
import { loadPublishedPoliciesSafe } from '@/lib/policy/serverApi';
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
  const m = getMessages(isLocale(locale) ? locale : 'vi');
  return { title: m.app.name, description: m.app.tagline };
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
  const [publishedPolicies, memberSession] = await Promise.all([
    loadPublishedPoliciesSafe(),
    getServerMemberSession(),
  ]);
  const initialMember = memberSession.status === 'authenticated' ? memberSession.member : null;
  const memberKey = initialMember ? `${initialMember.email}:${initialMember.displayName}` : 'guest';

  return (
    <html lang={locale} className={`${body.variable} ${mono.variable}`}>
      <body>
        <MemberSessionProvider key={memberKey} initialMember={initialMember}>
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-nb focus:border-3 focus:border-black focus:bg-yellow focus:px-4 focus:py-2 focus:font-mono focus:text-sm focus:font-bold focus:text-black focus:shadow-nb"
          >
            {m.nav.skipToContent}
          </a>
          <Header locale={locale} m={m} />
          <main
            id="main-content"
            tabIndex={-1}
            className="mx-auto w-full max-w-[1280px] flex-1 px-4 pt-4 pb-6 focus:outline-none md:px-6 md:py-8 lg:px-8 lg:py-12"
          >
            {children}
          </main>
          <Footer locale={locale} m={m} publishedPolicies={publishedPolicies} />
        </MemberSessionProvider>
      </body>
    </html>
  );
}
