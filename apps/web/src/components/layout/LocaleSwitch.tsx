'use client';

import { usePathname, useRouter } from 'next/navigation';
import { locales, type Locale } from '@/lib/i18n';

// Nút (không phải link) để dùng được bằng cả Enter và Space.
export function LocaleSwitch({ locale, label }: { locale: Locale; label: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const go = (to: Locale) => router.push(pathname.replace(/^\/?[^/]*/, `/${to}`));
  return (
    <div className="flex gap-2" role="group" aria-label={label}>
      {locales.map((l) => (
        <button
          key={l}
          type="button"
          className="min-h-11 min-w-11 cursor-pointer rounded-full border-3 border-ink bg-white px-1.5 font-display text-sm leading-[normal] font-bold text-ink aria-pressed:bg-ink aria-pressed:text-paper"
          aria-pressed={l === locale}
          onClick={() => go(l)}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
