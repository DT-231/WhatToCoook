'use client';

import { usePathname, useRouter } from 'next/navigation';
import { getMessages, type Locale } from '@/lib/i18n';

function isHomePickerPath(pathname: string): boolean {
  return /^\/?[^/]*\/?$/.test(pathname);
}

export function buildLocaleSwitchHref(pathname: string, to: Locale, search = ''): string {
  const nextPath = pathname.replace(/^\/?[^/]*/, `/${to}`);
  if (!search || search === '?') return nextPath;
  if (isHomePickerPath(pathname)) {
    const params = new URLSearchParams(search);
    params.delete('i');
    params.delete('off');
    const remaining = params.toString();
    return remaining ? `${nextPath}?${remaining}` : nextPath;
  }
  return search.startsWith('?') ? `${nextPath}${search}` : `${nextPath}?${search}`;
}

// Nút (không phải link) để dùng được bằng cả Enter và Space.
export function LocaleSwitch({
  locale,
  label,
  buttonText,
  ariaLabel,
}: {
  locale: Locale;
  label: string;
  buttonText?: string;
  ariaLabel?: string;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const nextLocale: Locale = locale === 'vi' ? 'en' : 'vi';
  const text = buttonText ?? getMessages(locale).nav.localeSwitchLabel;

  const go = (to: Locale) => {
    const search = typeof window === 'undefined' ? '' : window.location.search;
    router.push(buildLocaleSwitchHref(pathname, to, search));
  };

  return (
    <button
      type="button"
      data-locale-switch={nextLocale}
      aria-label={ariaLabel ?? label}
      onClick={() => go(nextLocale)}
      className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-black bg-white px-2.5 py-2 font-mono text-xs leading-4 font-medium tracking-[0.02em] whitespace-nowrap text-black shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb active:shadow-nb-none motion-safe:hover:[transform:translate(-1px,-1px)] motion-safe:active:[transform:translate(2px,2px)] motion-reduce:transition-none lg:px-4"
    >
      {text}
    </button>
  );
}
