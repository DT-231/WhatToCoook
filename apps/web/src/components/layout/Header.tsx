'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { useMemberSession } from '@/components/member/MemberSessionProvider';
import { MemberStatusBanner } from '@/components/member/MemberUiParts';
import type { Locale, Messages } from '@/lib/i18n';
import { formatMemberErrorMessage, logoutMember } from '@/lib/member/client';
import { LocaleSwitch } from './LocaleSwitch';

function initialLetter(displayName: string): string {
  const first = Array.from(displayName.trim())[0];
  return first ? first.toUpperCase() : '?';
}

export function Header({ locale, m }: { locale: Locale; m: Messages }) {
  const pathname = usePathname() ?? `/${locale}`;
  const router = useRouter();
  const { member, setMember } = useMemberSession();
  const [menuOpen, setMenuOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  const isFindRecipesActive =
    pathname === `/${locale}` ||
    pathname === `/${locale}/` ||
    pathname.startsWith(`/${locale}/results`) ||
    pathname.startsWith(`/${locale}/recipes/`);
  const isLoginActive = pathname === `/${locale}/login`;
  const isAccountActive = pathname === `/${locale}/account`;

  function closeMenu() {
    setLogoutError(null);
    setMenuOpen(false);
  }

  async function handleMobileSignOut() {
    if (loggingOut) return;
    setLogoutError(null);
    setLoggingOut(true);
    try {
      await logoutMember(locale);
      setMember(null);
      setMenuOpen(false);
      router.push(`/${locale}/login`);
      router.refresh();
    } catch (err) {
      setLogoutError(formatMemberErrorMessage(err, locale));
    } finally {
      setLoggingOut(false);
    }
  }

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
              aria-current={isFindRecipesActive ? 'page' : undefined}
              className={`inline-flex min-h-11 items-center rounded-nb border-3 px-2.5 py-1.5 font-mono text-sm leading-5 whitespace-nowrap text-black no-underline lg:px-3 ${
                isFindRecipesActive
                  ? 'border-ink bg-yellow font-bold'
                  : 'border-transparent bg-transparent font-medium hover:border-ink'
              }`}
            >
              {isFindRecipesActive ? `✓ ${m.nav.findRecipes}` : m.nav.findRecipes}
            </Link>
          </nav>
        </div>

        <div className="hidden items-center gap-3 md:flex">
          {member ? (
            <Link
              href={`/${locale}/account`}
              aria-current={isAccountActive ? 'page' : undefined}
              data-testid="header-member-account"
              className="inline-flex min-h-11 items-center gap-2 rounded-nb border-3 border-black bg-yellow px-3 py-1.5 font-mono text-[13px] leading-[18px] font-bold text-black no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)] motion-reduce:transition-none"
            >
              <span
                aria-hidden="true"
                className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-black bg-white font-mono text-xs font-bold text-black"
              >
                {initialLetter(member.displayName)}
              </span>
              <span className="sr-only">{m.nav.account} </span>
              <span className="max-w-[140px] truncate">{member.displayName}</span>
            </Link>
          ) : (
            <Link
              href={`/${locale}/login`}
              aria-current={isLoginActive ? 'page' : undefined}
              data-testid="header-member-signin"
              className={`inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black px-4 py-1.5 font-mono text-[13px] leading-[18px] font-bold whitespace-nowrap text-black no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)] motion-reduce:transition-none ${
                isLoginActive ? 'bg-yellow' : 'bg-white'
              }`}
            >
              {m.nav.signIn}
            </Link>
          )}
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
            onClick={() => {
              setLogoutError(null);
              setMenuOpen((prev) => !prev);
            }}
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
              aria-current={isFindRecipesActive ? 'page' : undefined}
              onClick={closeMenu}
              className={`inline-flex min-h-11 items-center rounded-nb border-3 border-black px-3 py-2 font-mono text-sm font-bold text-black no-underline ${
                isFindRecipesActive ? 'bg-yellow' : 'bg-white'
              }`}
            >
              ✓ {m.nav.findRecipes}
            </Link>

            {member ? (
              <>
                <Link
                  href={`/${locale}/account`}
                  aria-current={isAccountActive ? 'page' : undefined}
                  onClick={closeMenu}
                  data-testid="mobile-header-member-account"
                  className="inline-flex min-h-11 items-center justify-between gap-2 rounded-nb border-3 border-black bg-yellow px-3 py-2 font-mono text-sm font-bold text-black no-underline"
                >
                  <span className="truncate">{member.displayName}</span>
                  <span>{m.nav.account}</span>
                </Link>
                {logoutError && (
                  <MemberStatusBanner
                    id="mobile-header-logout-error"
                    tone="error"
                    message={logoutError}
                  />
                )}
                <button
                  type="button"
                  disabled={loggingOut}
                  aria-busy={loggingOut || undefined}
                  onClick={handleMobileSignOut}
                  className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-black bg-white px-3 py-2 font-mono text-sm font-bold text-black shadow-nb-sm disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
                >
                  {loggingOut ? m.nav.signingOut : m.nav.signOut}
                </button>
              </>
            ) : (
              <>
                <Link
                  href={`/${locale}/login`}
                  aria-current={isLoginActive ? 'page' : undefined}
                  onClick={closeMenu}
                  data-testid="mobile-header-member-signin"
                  className={`inline-flex min-h-11 items-center rounded-nb border-3 border-black px-3 py-2 font-mono text-sm font-bold text-black no-underline ${
                    isLoginActive ? 'bg-yellow' : 'bg-white'
                  }`}
                >
                  {m.nav.signIn}
                </Link>
                <Link
                  href={`/${locale}/register`}
                  onClick={closeMenu}
                  className="inline-flex min-h-11 items-center rounded-nb border-3 border-black bg-white px-3 py-2 font-mono text-sm font-bold text-black no-underline"
                >
                  {m.nav.signUp}
                </Link>
              </>
            )}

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
