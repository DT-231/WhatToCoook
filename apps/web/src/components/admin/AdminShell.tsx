'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AdminModal } from '@/components/admin/AdminModal';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Toast } from '@/components/ui/Toast';
import {
  AdminApiError,
  loginAdmin,
  logoutAndClearAdminDrafts,
  subscribeAdminSessionExpired,
} from '@/lib/admin/clientAuth';
import type { AdminUser } from '@/lib/admin/serverAuth';
import { UnsavedChangesProvider, useUnsavedNavigation } from '@/lib/admin/unsavedChanges';
import { formatMessage, getAdminMessages, getMessages } from '@/lib/i18n';

const SHELL_M = getMessages('vi');
const SHELL_ADM = getAdminMessages();

export function AdminPublicFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <a
        href="#admin-main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-nb focus:border-3 focus:border-black focus:bg-yellow focus:px-4 focus:py-2 focus:font-mono focus:text-sm focus:font-bold focus:text-black focus:shadow-nb"
      >
        {SHELL_M.nav.skipToContent}
      </a>
      <header className="border-b-3 border-black bg-paper">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-8">
          <div className="flex items-center gap-4">
            <Link
              href="/vi"
              className="inline-flex min-h-11 items-center rounded-nb border-3 border-black bg-orange px-3.5 py-1.5 font-body text-lg leading-[normal] font-bold text-ink no-underline shadow-nb"
            >
              {SHELL_M.app.logoBadge}
            </Link>
            <Link
              href="/vi"
              className="hidden min-h-11 items-center font-mono text-sm font-bold text-black no-underline hover:underline hover:decoration-[3px] hover:underline-offset-4 sm:inline-flex"
            >
              {SHELL_M.nav.findRecipes}
            </Link>
          </div>
          <Link
            href="/vi"
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-1.5 font-mono text-xs font-bold text-black no-underline shadow-nb-sm"
          >
            {SHELL_ADM.common.backToPublic}
          </Link>
        </div>
      </header>

      <main
        id="admin-main-content"
        tabIndex={-1}
        className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col justify-center px-4 py-8 focus:outline-none md:px-8 md:py-12"
      >
        {children}
      </main>

      <footer className="border-t-3 border-black bg-white">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-4 font-mono text-xs text-ink-muted md:px-8">
          <span>{SHELL_ADM.shell.publicFooterNote}</span>
          <span>{SHELL_ADM.shell.publicFooterNoAccount}</span>
        </div>
      </footer>
    </div>
  );
}

type NavItem = {
  key: string;
  label: string;
  href: string;
  matchPrefix?: boolean;
};

const ADMIN_NAV_ITEMS: readonly NavItem[] = [
  { key: 'overview', label: SHELL_ADM.shell.navOverview, href: '/admin' },
  { key: 'analytics', label: SHELL_ADM.shell.navAnalytics, href: '/admin/analytics', matchPrefix: true },
  { key: 'reports', label: getMessages('vi').reports.admin.title, href: '/admin/reports', matchPrefix: true },
  { key: 'suggestions', label: SHELL_ADM.suggestions.navTitle, href: '/admin/suggestions', matchPrefix: true },
  { key: 'review', label: SHELL_ADM.shell.navReview, href: '/admin/review', matchPrefix: true },
  { key: 'recipes', label: SHELL_ADM.shell.navRecipes, href: '/admin/recipes', matchPrefix: true },
  { key: 'catalog', label: SHELL_ADM.shell.navCatalog, href: '/admin/catalog', matchPrefix: true },
  { key: 'policies', label: SHELL_ADM.shell.navPolicies, href: '/admin/policies', matchPrefix: true },
  { key: 'history', label: SHELL_ADM.shell.navHistory, href: '/admin/history', matchPrefix: true },
];

function isNavItemActive(pathname: string, item: NavItem): boolean {
  if (item.matchPrefix) {
    return pathname === item.href || pathname.startsWith(`${item.href}/`);
  }
  return pathname === item.href;
}

export function requestGuardedAdminLogout(deps: {
  requestLeave: (
    proceed: () => void,
    returnFocusTo?: HTMLElement | null,
    options?: { clearDirtyOnConfirm?: boolean },
  ) => void;
  returnFocusTo?: HTMLElement | null;
  logout?: () => Promise<void>;
  onStart: () => void;
  onSuccess: () => void;
  onError: (message: string) => void;
}): void {
  deps.requestLeave(
    () => {
      deps.onStart();
      const performLogout = deps.logout ?? logoutAndClearAdminDrafts;
      void performLogout()
        .then(() => {
          deps.onSuccess();
        })
        .catch((err) => {
          deps.onError(
            err instanceof AdminApiError
              ? err.detail
              : getAdminMessages().shell.logoutErrorFallback,
          );
        });
    },
    deps.returnFocusTo,
    { clearDirtyOnConfirm: false },
  );
}

export function AdminShell({
  user,
  children,
}: {
  user: AdminUser;
  children: React.ReactNode;
}) {
  return (
    <UnsavedChangesProvider>
      <AdminShellContent user={user}>{children}</AdminShellContent>
    </UnsavedChangesProvider>
  );
}

function AdminShellContent({
  user,
  children,
}: {
  user: AdminUser;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname() || '/admin';
  const { requestLeave, setRegistration } = useUnsavedNavigation();
  const [activeUsername, setActiveUsername] = useState(user.username);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [expiredOpen, setExpiredOpen] = useState(false);
  const [reauthPassword, setReauthPassword] = useState('');
  const [reauthPasswordError, setReauthPasswordError] = useState<string | undefined>();
  const [reauthSubmitError, setReauthSubmitError] = useState<string | null>(null);
  const [reauthing, setReauthing] = useState(false);
  const [restoredToast, setRestoredToast] = useState<string | null>(null);

  useEffect(() => {
    return subscribeAdminSessionExpired(() => {
      setReauthSubmitError(null);
      setReauthPasswordError(undefined);
      setExpiredOpen(true);
    });
  }, []);

  useEffect(() => {
    if (!restoredToast) return;
    const timer = window.setTimeout(() => setRestoredToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [restoredToast]);

  const closeExpiredModal = useCallback(() => {
    setExpiredOpen(false);
    setReauthPassword('');
    setReauthPasswordError(undefined);
    setReauthSubmitError(null);
  }, []);

  function handleLogout(triggerEl: HTMLElement | null) {
    if (loggingOut) return;
    requestGuardedAdminLogout({
      requestLeave,
      returnFocusTo: triggerEl,
      onStart: () => {
        setLogoutError(null);
        setLoggingOut(true);
      },
      onSuccess: () => {
        setRegistration({ dirty: false });
        router.replace('/admin/login');
        router.refresh();
      },
      onError: (message) => {
        setLogoutError(message);
        setLoggingOut(false);
      },
    });
  }

  async function handleReauthSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setReauthSubmitError(null);
    if (!reauthPassword) {
      setReauthPasswordError(SHELL_ADM.shell.passwordRequired);
      return;
    }
    setReauthPasswordError(undefined);
    setReauthing(true);
    try {
      const refreshed = await loginAdmin(activeUsername, reauthPassword);
      setActiveUsername(refreshed.username);
      setReauthPassword('');
      setExpiredOpen(false);
      setRestoredToast(SHELL_ADM.shell.reauthRestoredToast);
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.status === 429 && err.retryAfterSeconds) {
          setReauthSubmitError(
            formatMessage(SHELL_ADM.common.rateLimitRetry, {
              detail: err.detail,
              seconds: err.retryAfterSeconds,
            }),
          );
        } else {
          setReauthSubmitError(err.detail);
        }
      } else {
        setReauthSubmitError(SHELL_ADM.common.connectionFailed);
      }
    } finally {
      setReauthing(false);
    }
  }

  return (
      <div className="flex min-h-screen flex-col bg-paper text-ink">
        <a
          href="#admin-main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:inline-flex focus:min-h-11 focus:items-center focus:rounded-nb focus:border-3 focus:border-black focus:bg-yellow focus:px-4 focus:py-2 focus:font-mono focus:text-sm focus:font-bold focus:text-black focus:shadow-nb"
        >
          {SHELL_M.nav.skipToContent}
        </a>
        <header className="sticky top-0 z-20 border-b-3 border-black bg-paper">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 md:px-6">
            <div className="flex min-w-0 items-center gap-2.5 md:gap-4">
              <Link
                href="/admin"
                className="inline-flex min-h-11 items-center rounded-nb border-3 border-black bg-orange px-3 py-1.5 font-body text-base leading-[normal] font-bold text-ink no-underline shadow-nb md:px-4 md:text-lg"
              >
                {SHELL_M.app.logoBadge}
              </Link>
              <span className="inline-flex items-center rounded-nb border-2 border-black bg-yellow px-2 py-0.5 font-mono text-xs font-bold text-black">
                {SHELL_ADM.common.brandBadge}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                onClick={(e) => handleLogout(e.currentTarget)}
                disabled={loggingOut}
                aria-busy={loggingOut || undefined}
                className="px-3.5 py-2 font-mono text-xs"
              >
                {loggingOut ? (
                  SHELL_ADM.shell.loggingOut
                ) : (
                  <>
                    <span className="hidden sm:inline">{activeUsername} · </span>
                    <span>{SHELL_ADM.shell.logout}</span>
                  </>
                )}
              </Button>
            </div>
          </div>
        </header>

        <div className="flex flex-1 flex-col md:flex-row">
          <nav
            aria-label={SHELL_ADM.shell.navLabel}
            className="flex flex-wrap gap-2 border-b-3 border-black bg-paper px-4 py-3 md:w-[184px] md:shrink-0 md:flex-col md:border-r-3 md:border-b-0 md:bg-white md:px-2.5 md:py-5 lg:w-[240px] lg:px-4"
          >
            {ADMIN_NAV_ITEMS.map((item) => {
              const active = isNavItemActive(pathname, item);
              return (
                <Link
                  key={item.key}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={[
                    'inline-flex min-h-11 items-center rounded-nb px-3.5 py-2 font-mono text-sm font-bold text-black no-underline md:w-full',
                    active
                      ? 'border-2 border-black bg-yellow shadow-nb-sm'
                      : 'border-2 border-black bg-white hover:bg-paper md:border-transparent md:bg-transparent md:hover:border-black md:hover:bg-paper',
                  ].join(' ')}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <main id="admin-main-content" tabIndex={-1} className="min-w-0 flex-1 p-4 focus:outline-none md:p-5 lg:p-8">
            {logoutError && (
              <div className="mb-4" role="alert">
                <Toast tone="error" message={logoutError} />
              </div>
            )}
            {restoredToast && (
              <div className="mb-4">
                <Toast tone="success" message={restoredToast} />
              </div>
            )}
            {children}
          </main>
        </div>

        <footer className="border-t-3 border-black bg-paper">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4 md:px-6">
            <p className="!m-0 font-mono text-xs text-ink-muted">
              {SHELL_ADM.shell.footerNote}
            </p>
            <div className="flex flex-wrap items-center gap-5">
              <Link
                href="/vi"
                className="inline-flex min-h-11 items-center font-body text-sm font-bold text-ink underline"
              >
                {SHELL_ADM.common.backToPublicArrow}
              </Link>
              <Link
                href="/admin/history"
                className="inline-flex min-h-11 items-center font-body text-sm font-bold text-ink underline"
              >
                {SHELL_ADM.shell.navHistory}
              </Link>
            </div>
          </div>
        </footer>

        <AdminModal
          open={expiredOpen}
          titleId="admin-session-expired-title"
          title={SHELL_ADM.shell.expiredTitle}
          onClose={closeExpiredModal}
          initialFocusId="admin-reauth-password"
        >
          <div className="flex items-start gap-2.5 rounded-nb border-3 border-ink bg-white px-3 py-2.5 text-sm text-ink">
            <span
              aria-hidden="true"
              className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-mono text-xs font-bold text-ink"
            >
              !
            </span>
            <p className="!m-0 min-w-0 flex-1 break-words">
              {SHELL_ADM.shell.expiredBody}
            </p>
          </div>

          <p className="!m-0 font-body text-sm font-bold break-words text-ink">
            {formatMessage(SHELL_ADM.shell.accountPrefix, { username: activeUsername })}
          </p>

          {reauthSubmitError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-nb border-3 border-red bg-error-bg px-3 py-2.5 text-sm text-ink"
            >
              <span
                aria-hidden="true"
                className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-red font-mono text-xs font-bold text-ink"
              >
                !
              </span>
              <p className="!m-0 min-w-0 flex-1 break-words">{reauthSubmitError}</p>
            </div>
          )}

          <form onSubmit={handleReauthSubmit} noValidate className="flex flex-col gap-4">
            <Input
              id="admin-reauth-password"
              name="password"
              type="password"
              autoComplete="current-password"
              label={SHELL_ADM.shell.passwordLabel}
              placeholder={SHELL_ADM.shell.passwordPlaceholder}
              value={reauthPassword}
              onChange={(e) => {
                setReauthPassword(e.target.value);
                if (reauthPasswordError) setReauthPasswordError(undefined);
              }}
              error={reauthPasswordError}
              disabled={reauthing}
            />

            <Button
              type="submit"
              disabled={reauthing}
              aria-busy={reauthing || undefined}
              className="w-full enabled:!bg-orange"
            >
              {reauthing ? SHELL_ADM.shell.reauthing : SHELL_ADM.shell.reauthButton}
            </Button>
          </form>
        </AdminModal>
      </div>
  );
}
