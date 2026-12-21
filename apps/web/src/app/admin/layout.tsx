import type { Metadata } from 'next';
import { Be_Vietnam_Pro, JetBrains_Mono } from 'next/font/google';
import { getAdminMessages } from '@/lib/i18n';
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

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: getAdminMessages().metaTitle,
  robots: {
    index: false,
    follow: false,
  },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" className={`${body.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
