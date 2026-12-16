'use client';

import { usePathname, useRouter } from 'next/navigation';
import { locales, type Locale } from '@/lib/i18n';
import s from './layout.module.css';

// Nút (không phải link) để dùng được bằng cả Enter và Space.
export function LocaleSwitch({ locale, label }: { locale: Locale; label: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const go = (to: Locale) => router.push(pathname.replace(/^\/?[^/]*/, `/${to}`));
  return (
    <div className={s.switch} role="group" aria-label={label}>
      {locales.map((l) => (
        <button key={l} type="button" className={s.lang} aria-pressed={l === locale} onClick={() => go(l)}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
