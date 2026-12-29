'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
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
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);
  const accountToggleRef = useRef<HTMLButtonElement>(null);
  const accountMenuListRef = useRef<HTMLDivElement>(null);
  const accountMenuFocusTargetRef = useRef<'first' | 'last' | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  function getAccountMenuItems(): HTMLElement[] {
    return Array.from(
      accountMenuListRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
  }

  function closeAccountMenu(returnFocus = false) {
    accountMenuFocusTargetRef.current = null;
    setAccountMenuOpen(false);
    if (returnFocus) {
      accountToggleRef.current?.focus();
    }
  }

  useEffect(() => {
    if (!accountMenuOpen) return;
    if (accountMenuFocusTargetRef.current) {
      const target = accountMenuFocusTargetRef.current;
      accountMenuFocusTargetRef.current = null;
      const items = getAccountMenuItems();
      const el = target === 'last' ? items[items.length - 1] : items[0];
      el?.focus();
    }
    const onPointerDown = (event: MouseEvent) => {
      if (!accountMenuRef.current?.contains(event.target as Node)) {
        closeAccountMenu(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeAccountMenu(true);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [accountMenuOpen]);

  function handleAccountToggleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!accountMenuOpen) {
        accountMenuFocusTargetRef.current = 'first';
        setAccountMenuOpen(true);
      } else {
        getAccountMenuItems()[0]?.focus();
      }
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!accountMenuOpen) {
        accountMenuFocusTargetRef.current = 'last';
        setAccountMenuOpen(true);
      } else {
        const items = getAccountMenuItems();
        items[items.length - 1]?.focus();
      }
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (!accountMenuOpen) {
        accountMenuFocusTargetRef.current = 'first';
        setAccountMenuOpen(true);
      } else {
        closeAccountMenu(false);
      }
      return;
    }
    if (event.key === 'Tab' && accountMenuOpen) {
      closeAccountMenu(false);
    }
  }

  function handleAccountMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const items = getAccountMenuItems();
    if (items.length === 0) return;
    const currentIndex = items.findIndex((item) => item === document.activeElement);

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[currentIndex < 0 ? 0 : (currentIndex + 1) % items.length]?.focus();
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[
        currentIndex < 0 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length
      ]?.focus();
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
      return;
    }
    if (event.key === 'Tab') {
      closeAccountMenu(false);
      return;
    }
    if (event.key === ' ') {
      const active = items[currentIndex];
      if (active) {
        event.preventDefault();
        active.click();
      }
    }
  }

  const isFindRecipesActive =
    pathname === `/${locale}` ||
    pathname === `/${locale}/` ||
    pathname.startsWith(`/${locale}/results`) ||
    pathname.startsWith(`/${locale}/recipes/`);
  const isCommunityActive =
    pathname === `/${locale}/community` ||
    pathname.startsWith(`/${locale}/members/`);
  const isMyPostsActive =
    pathname === `/${locale}/my-posts` ||
    pathname.startsWith(`/${locale}/posts/`);
  const isLoginActive = pathname === `/${locale}/login`;
  const isAccountActive = pathname === `/${locale}/account`;

  const menuButtonLabel = isMyPostsActive
    ? m.nav.menuMyPosts
    : isCommunityActive
      ? m.nav.menuCommunity
      : m.nav.menu;
  const openMenuAria = isMyPostsActive
    ? m.nav.openMenuMyPosts
    : isCommunityActive
      ? m.nav.openMenuCommunity
      : m.nav.openMenu;
  const closeMenuAria = isMyPostsActive
    ? m.nav.closeMenuMyPosts
    : isCommunityActive
      ? m.nav.closeMenuCommunity
      : m.nav.closeMenu;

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
      <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-2 px-4 py-3 md:gap-1.5 md:px-3 md:py-3.5 lg:gap-4 lg:px-8 lg:py-4">
        <div className="flex shrink-0 items-center gap-1.5 lg:gap-8">
          <Link
            href={`/${locale}`}
            className="inline-flex min-h-11 shrink-0 items-center rounded-nb border-3 border-black bg-orange px-2.5 py-1.5 font-body text-[15px] leading-[20px] font-bold whitespace-nowrap text-ink no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)] motion-reduce:transition-none md:px-2.5 md:py-1.5 md:text-[17px] md:leading-[22px] md:shadow-nb lg:px-4 lg:py-2 lg:text-[22px] lg:leading-[28px]"
          >
            {m.app.logoBadge}
          </Link>

          <nav aria-label={m.nav.findRecipes} className="hidden shrink-0 items-center gap-1 md:flex lg:gap-5">
            <Link
              href={`/${locale}`}
              aria-current={isFindRecipesActive ? 'page' : undefined}
              className={`inline-flex min-h-11 items-center rounded-nb border-3 px-1.5 py-1.5 font-mono text-xs leading-5 whitespace-nowrap text-black no-underline lg:px-3 lg:text-sm ${
                isFindRecipesActive
                  ? 'border-ink bg-yellow font-bold'
                  : 'border-transparent bg-transparent font-medium hover:border-ink'
              }`}
            >
              {isFindRecipesActive ? `✓ ${m.nav.findRecipes}` : m.nav.findRecipes}
            </Link>
            <Link
              href={`/${locale}/community`}
              aria-current={isCommunityActive ? 'page' : undefined}
              data-testid="header-community"
              className={`inline-flex min-h-11 items-center rounded-nb border-3 px-1.5 py-1.5 font-mono text-xs leading-5 whitespace-nowrap text-black no-underline lg:px-3 lg:text-sm ${
                isCommunityActive
                  ? 'border-ink bg-yellow font-bold'
                  : 'border-transparent bg-transparent font-medium hover:border-ink'
              }`}
            >
              {isCommunityActive ? `✓ ${m.nav.community}` : m.nav.community}
            </Link>
            <Link
              href={`/${locale}/my-posts`}
              aria-current={isMyPostsActive ? 'page' : undefined}
              data-testid="header-my-posts"
              className={`inline-flex min-h-11 items-center rounded-nb border-3 px-1.5 py-1.5 font-mono text-xs leading-5 whitespace-nowrap text-black no-underline lg:px-3 lg:text-sm ${
                isMyPostsActive
                  ? 'border-ink bg-yellow font-bold'
                  : 'border-transparent bg-transparent font-medium hover:border-ink'
              }`}
            >
              {isMyPostsActive ? `✓ ${m.nav.myPosts}` : m.nav.myPosts}
            </Link>
          </nav>
        </div>

        <div className="hidden shrink-0 items-center gap-1 md:flex lg:gap-3">
          <Link
            href={`/${locale}/posts/new`}
            data-testid="header-create-post"
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-orange px-2 py-1.5 font-mono text-xs leading-[18px] font-bold whitespace-nowrap text-black no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)] motion-reduce:transition-none lg:px-4 lg:text-[13px]"
          >
            {m.nav.createPostCta}
          </Link>
          {member ? (
            <div
              ref={accountMenuRef}
              onBlur={(event) => {
                if (
                  accountMenuOpen &&
                  !event.currentTarget.contains(event.relatedTarget as Node | null)
                ) {
                  closeAccountMenu(false);
                }
              }}
              className="relative flex items-center gap-1"
            >
              <Link
                href={`/${locale}/account`}
                aria-current={isAccountActive ? 'page' : undefined}
                data-testid="header-member-account"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-nb border-3 border-black bg-yellow px-2 py-1.5 font-mono text-xs leading-[18px] font-bold text-black no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)] motion-reduce:transition-none lg:gap-2 lg:px-3 lg:text-[13px]"
              >
                <span
                  aria-hidden="true"
                  className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-black bg-white font-mono text-xs font-bold text-black"
                >
                  {initialLetter(member.displayName)}
                </span>
                <span className="sr-only">{m.nav.account} </span>
                <span className="sr-only lg:not-sr-only lg:max-w-[140px] lg:truncate">
                  {member.displayName}
                </span>
              </Link>
              <button
                ref={accountToggleRef}
                type="button"
                data-testid="header-account-menu-toggle"
                aria-label={m.nav.accountMenuAria}
                aria-haspopup="menu"
                aria-expanded={accountMenuOpen}
                onKeyDown={handleAccountToggleKeyDown}
                onClick={(event) => {
                  if (!accountMenuOpen && event.detail === 0) {
                    accountMenuFocusTargetRef.current = 'first';
                  } else {
                    accountMenuFocusTargetRef.current = null;
                  }
                  setAccountMenuOpen((prev) => !prev);
                }}
                className="inline-flex size-11 cursor-pointer items-center justify-center rounded-nb border-3 border-black bg-white font-mono text-xs font-bold text-black shadow-nb-sm"
              >
                ▾
              </button>
              {accountMenuOpen && (
                <div
                  ref={accountMenuListRef}
                  role="menu"
                  aria-label={m.nav.accountMenuAria}
                  onKeyDown={handleAccountMenuKeyDown}
                  className="absolute top-full right-0 z-40 mt-2 flex min-w-[200px] flex-col gap-1.5 rounded-nb border-3 border-black bg-white p-2 shadow-nb"
                >
                  <Link
                    href={`/${locale}/account`}
                    role="menuitem"
                    tabIndex={-1}
                    data-testid="header-menu-account"
                    onClick={() => closeAccountMenu(false)}
                    className="inline-flex min-h-11 items-center rounded-nb px-3 py-2 font-mono text-xs font-bold text-black no-underline hover:bg-yellow focus-visible:bg-yellow"
                  >
                    {m.nav.account}
                  </Link>
                  <Link
                    href={`/${locale}/suggestions`}
                    role="menuitem"
                    tabIndex={-1}
                    data-testid="header-member-suggestions"
                    onClick={() => closeAccountMenu(false)}
                    className="inline-flex min-h-11 items-center rounded-nb px-3 py-2 font-mono text-xs font-bold text-black no-underline hover:bg-yellow focus-visible:bg-yellow"
                  >
                    {m.nav.mySuggestions}
                  </Link>
                  <Link
                    href={`/${locale}/suggestions/incoming`}
                    role="menuitem"
                    tabIndex={-1}
                    data-testid="header-member-incoming-suggestions"
                    onClick={() => closeAccountMenu(false)}
                    className="inline-flex min-h-11 items-center rounded-nb px-3 py-2 font-mono text-xs font-bold text-black no-underline hover:bg-yellow focus-visible:bg-yellow"
                  >
                    {m.nav.incomingSuggestions}
                  </Link>
                </div>
              )}
            </div>
          ) : (
            <Link
              href={`/${locale}/login`}
              aria-current={isLoginActive ? 'page' : undefined}
              data-testid="header-member-signin"
              className={`inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black px-2.5 py-1.5 font-mono text-xs leading-[18px] font-bold whitespace-nowrap text-black no-underline shadow-nb-sm transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb motion-safe:hover:[transform:translate(-1px,-1px)] motion-reduce:transition-none lg:px-4 lg:text-[13px] ${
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
            aria-label={menuOpen ? closeMenuAria : openMenuAria}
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
            <span>{menuButtonLabel}</span>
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
              {isFindRecipesActive ? `✓ ${m.nav.findRecipes}` : m.nav.findRecipes}
            </Link>
            <Link
              href={`/${locale}/community`}
              aria-current={isCommunityActive ? 'page' : undefined}
              onClick={closeMenu}
              data-testid="mobile-header-community"
              className={`inline-flex min-h-11 items-center rounded-nb border-3 border-black px-3 py-2 font-mono text-sm font-bold text-black no-underline ${
                isCommunityActive ? 'bg-yellow' : 'bg-white'
              }`}
            >
              {isCommunityActive ? `✓ ${m.nav.community}` : m.nav.community}
            </Link>
            <Link
              href={`/${locale}/my-posts`}
              aria-current={isMyPostsActive ? 'page' : undefined}
              onClick={closeMenu}
              data-testid="mobile-header-my-posts"
              className={`inline-flex min-h-11 items-center rounded-nb border-3 border-black px-3 py-2 font-mono text-sm font-bold text-black no-underline ${
                isMyPostsActive ? 'bg-yellow' : 'bg-white'
              }`}
            >
              {isMyPostsActive ? `✓ ${m.nav.myPosts}` : m.nav.myPosts}
            </Link>
            <Link
              href={`/${locale}/posts/new`}
              onClick={closeMenu}
              data-testid="mobile-header-create-post"
              className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-orange px-3 py-2 font-mono text-sm font-bold text-black no-underline shadow-nb-sm"
            >
              {m.nav.createPostCta}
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
                <Link
                  href={`/${locale}/suggestions`}
                  onClick={closeMenu}
                  data-testid="mobile-header-member-suggestions"
                  className="inline-flex min-h-11 items-center rounded-nb border-3 border-black bg-white px-3 py-2 font-mono text-sm font-bold text-black no-underline"
                >
                  {m.nav.mySuggestions}
                </Link>
                <Link
                  href={`/${locale}/suggestions/incoming`}
                  onClick={closeMenu}
                  data-testid="mobile-header-member-incoming-suggestions"
                  className="inline-flex min-h-11 items-center rounded-nb border-3 border-black bg-white px-3 py-2 font-mono text-sm font-bold text-black no-underline"
                >
                  {m.nav.incomingSuggestions}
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
