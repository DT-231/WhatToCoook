import Link from 'next/link';
import type { Locale, Messages } from '@/lib/i18n';
import { LocaleSwitch } from './LocaleSwitch';
import s from './layout.module.css';

export function Header({ locale, m }: { locale: Locale; m: Messages }) {
  return (
    <header className={s.header}>
      <div className={s.bar}>
        <Link href={`/${locale}`} className={s.logo}>{m.app.name}</Link>
        <LocaleSwitch locale={locale} label={m.nav.language} />
      </div>
    </header>
  );
}
