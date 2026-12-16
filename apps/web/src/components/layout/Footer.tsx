import Link from 'next/link';
import type { Locale, Messages } from '@/lib/i18n';

export function Footer({ locale, m }: { locale: Locale; m: Messages }) {
  return (
    <footer className="border-t-3 border-ink bg-white">
      <div className="mx-auto flex max-w-[1200px] flex-wrap justify-between gap-4 p-4 text-sm md:px-6">
        <span>{m.app.tagline}</span>
        {/* Link tạm: trang chính sách làm ở T19 */}
        <Link href={`/${locale}`} className="inline-flex min-h-11 items-center font-bold underline">
          {m.nav.policy}
        </Link>
      </div>
    </footer>
  );
}
