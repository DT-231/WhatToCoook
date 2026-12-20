'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { Locale, Messages } from '@/lib/i18n';
import { LocaleSwitch } from './LocaleSwitch';

export function Header({ locale, m }: { locale: Locale; m: Messages }) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="border-b-3 border-black bg-paper">
      <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-2 px-4 py-3 md:gap-4 md:px-8 md:py-4">
        <div className="flex min-w-0 items-center gap-4 md:gap-8">
          <Link
            href={`/${locale}`}
            className="inline-flex min-h-11 shrink-0 items-center rounded-nb border-3 border-black bg-orange px-2.5 py-1.5 font-body text-[15px] leading-[20px] font-bold whitespace-nowrap text-ink no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)] motion-reduce:transition-none md:px-4 md:py-2 md:text-[22px] md:leading-[28px] md:shadow-nb"
          >
            {m.app.logoBadge}
          </Link>

          <nav aria-label={m.nav.findRecipes} className="hidden items-center gap-5 md:flex">
            <Link
              href={`/${locale}`}
              aria-current="page"
              className="inline-flex min-h-11 items-center rounded-nb border-3 border-ink bg-yellow px-2.5 py-1.5 font-mono text-sm leading-5 font-bold whitespace-nowrap text-black no-underline lg:px-3"
            >
              ✓ {m.nav.findRecipes}
            </Link>
          </nav>
        </div>

        <div className="hidden items-center gap-3 md:flex">
          <LocaleSwitch
            locale={locale}
            label={m.nav.language}
            buttonText={m.nav.localeSwitchLabel}
            ariaLabel={m.nav.localeSwitchAria}
          />
        </div>

        <div className="flex shrink-0 items-center md:hidden">
          <button
            type="button"
            aria-expanded={menuOpen}
            aria-controls="mobile-header-menu"
            aria-label={menuOpen ? m.nav.closeMenu : m.nav.openMenu}
            onClick={() => setMenuOpen((prev) => !prev)}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-nb border-3 border-black bg-white px-2.5 py-1.5 font-mono text-xs leading-5 font-bold whitespace-nowrap text-black shadow-nb-sm"
          >
            <span aria-hidden="true" className="flex flex-col gap-[3px]">
              <span className="block h-[3px] w-[18px] bg-black" />
              <span className="block h-[3px] w-[18px] bg-black" />
              <span className="block h-[3px] w-[18px] bg-black" />
            </span>
            <span>{m.nav.menu}</span>
          </button>
        </div>
      </div>

      {menuOpen && (
        <div
          id="mobile-header-menu"
          className="border-t-3 border-black bg-white px-4 py-4 md:hidden"
        >
          <div className="flex flex-col gap-3">
            <Link
              href={`/${locale}`}
              onClick={() => setMenuOpen(false)}
              className="inline-flex min-h-11 items-center rounded-nb border-3 border-black bg-yellow px-3 py-2 font-mono text-sm font-bold text-black no-underline"
            >
              ✓ {m.nav.findRecipes}
            </Link>
            <div className="pt-1">
              <LocaleSwitch
                locale={locale}
                label={m.nav.language}
                buttonText={m.nav.localeSwitchLabel}
                ariaLabel={m.nav.localeSwitchAria}
              />
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
