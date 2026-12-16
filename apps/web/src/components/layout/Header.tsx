import Link from 'next/link';
import type { Locale, Messages } from '@/lib/i18n';
import { LocaleSwitch } from './LocaleSwitch';

export function Header({ locale, m }: { locale: Locale; m: Messages }) {
  return (
    <header className="sticky top-0 z-10 border-b-3 border-ink bg-yellow">
      <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-3 px-4 py-2 md:px-6">
        <Link
          href={`/${locale}`}
          className="inline-flex min-h-11 items-center font-display text-lg leading-[normal] font-extrabold no-underline hover:underline hover:decoration-[3px] hover:underline-offset-4"
        >
          {m.app.name}
        </Link>
        <LocaleSwitch locale={locale} label={m.nav.language} />
      </div>
    </header>
  );
}
