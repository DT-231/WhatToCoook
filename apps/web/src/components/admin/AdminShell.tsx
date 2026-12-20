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

export function AdminPublicFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <header className="border-b-3 border-black bg-paper">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-8">
          <div className="flex items-center gap-4">
            <Link
              href="/vi"
              className="inline-flex min-h-11 items-center rounded-nb border-3 border-black bg-orange px-3.5 py-1.5 font-body text-lg leading-[normal] font-bold text-ink no-underline shadow-nb"
            >
              WhatToCook.
            </Link>
            <Link
              href="/vi"
              className="hidden min-h-11 items-center font-mono text-sm font-bold text-black no-underline hover:underline hover:decoration-[3px] hover:underline-offset-4 sm:inline-flex"
            >
              Tìm món
            </Link>
          </div>
          <Link
            href="/vi"
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-1.5 font-mono text-xs font-bold text-black no-underline shadow-nb-sm"
          >
            Về trang công khai
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1280px] flex-1 flex-col justify-center px-4 py-8 md:px-8 md:py-12">
        {children}
      </main>

      <footer className="border-t-3 border-black bg-white">
        <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-3 px-4 py-4 font-mono text-xs text-ink-muted md:px-8">
          <span>© 2026 WhatToCook · Khu vực quản trị PO</span>
          <span>Không cần tài khoản để tìm món.</span>
        </div>
      </footer>
    </div>
  );
}

type NavItem =
  | { kind: 'link'; key: string; label: string; href: string; matchPrefix?: boolean }
  | { kind: 'coming_soon'; key: string; label: string };

const ADMIN_NAV_ITEMS: readonly NavItem[] = [
  { kind: 'link', key: 'overview', label: 'Tổng quan', href: '/admin' },
  { kind: 'link', key: 'recipes', label: 'Công thức', href: '/admin/recipes', matchPrefix: true },
  { kind: 'link', key: 'catalog', label: 'Danh mục', href: '/admin/catalog', matchPrefix: true },
  { kind: 'coming_soon', key: 'history', label: 'Lịch sử' },
];

function isNavItemActive(pathname: string, item: Extract<NavItem, { kind: 'link' }>): boolean {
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
              : 'Chưa đăng xuất được. Nội dung đang soạn vẫn được giữ lại — vui lòng thử lại.',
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
      setReauthPasswordError('Vui lòng nhập mật khẩu.');
      return;
    }
    setReauthPasswordError(undefined);
    setReauthing(true);
    try {
      const refreshed = await loginAdmin(activeUsername, reauthPassword);
      setActiveUsername(refreshed.username);
      setReauthPassword('');
      setExpiredOpen(false);
      setRestoredToast('Đã đăng nhập lại. Nội dung đang soạn vẫn được giữ nguyên trên màn.');
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.status === 429 && err.retryAfterSeconds) {
          setReauthSubmitError(`${err.detail} (Thử lại sau ${err.retryAfterSeconds} giây.)`);
        } else {
          setReauthSubmitError(err.detail);
        }
      } else {
        setReauthSubmitError('Không kết nối được máy chủ quản trị. Vui lòng thử lại.');
      }
    } finally {
      setReauthing(false);
    }
  }

  return (
      <div className="flex min-h-screen flex-col bg-paper text-ink">
        <header className="sticky top-0 z-20 border-b-3 border-black bg-paper">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 md:px-6">
            <div className="flex min-w-0 items-center gap-2.5 md:gap-4">
              <Link
                href="/admin"
                className="inline-flex min-h-11 items-center rounded-nb border-3 border-black bg-orange px-3 py-1.5 font-body text-base leading-[normal] font-bold text-ink no-underline shadow-nb md:px-4 md:text-lg"
              >
                WhatToCook.
              </Link>
              <span className="inline-flex items-center rounded-nb border-2 border-black bg-yellow px-2 py-0.5 font-mono text-xs font-bold text-black">
                ADMIN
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
                  'Đang xuất…'
                ) : (
                  <>
                    <span className="hidden sm:inline">{activeUsername} · </span>
                    <span>Đăng xuất</span>
                  </>
                )}
              </Button>
            </div>
          </div>
        </header>

        <div className="flex flex-1 flex-col md:flex-row">
          <nav
            aria-label="Điều hướng quản trị"
            className="flex flex-wrap gap-2 border-b-3 border-black bg-paper px-4 py-3 md:w-[184px] md:shrink-0 md:flex-col md:border-r-3 md:border-b-0 md:bg-white md:px-2.5 md:py-5 lg:w-[240px] lg:px-4"
          >
            {ADMIN_NAV_ITEMS.map((item) => {
              if (item.kind === 'link') {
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
              }
              return (
                <span
                  key={item.key}
                  aria-disabled="true"
                  className="inline-flex min-h-11 items-center justify-between gap-2 rounded-nb border-2 border-black/35 bg-disabled-bg/60 px-3.5 py-2 font-mono text-sm font-bold text-ink-muted md:w-full md:border-transparent md:bg-transparent"
                >
                  <span>{item.label}</span>
                  <span className="inline-flex items-center rounded-nb border-2 border-black/40 bg-paper px-2 py-0.5 font-mono text-xs font-bold text-ink-muted">
                    Sắp có
                  </span>
                </span>
              );
            })}
          </nav>

          <main className="min-w-0 flex-1 p-4 md:p-5 lg:p-8">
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
              WhatToCook Admin · Mọi thay đổi được ghi vào Lịch sử
            </p>
            <Link
              href="/vi"
              className="inline-flex min-h-11 items-center font-body text-sm font-bold text-ink underline"
            >
              Về trang công khai →
            </Link>
          </div>
        </footer>

        <AdminModal
          open={expiredOpen}
          titleId="admin-session-expired-title"
          title="Phiên quản trị đã hết hạn"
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
              Phiên đã hết hạn. Đăng nhập lại để tiếp tục; nội dung đang soạn được giữ lại trên màn.
            </p>
          </div>

          <p className="!m-0 font-body text-sm font-bold break-words text-ink">
            Tài khoản quản trị: {activeUsername}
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
              label="Mật khẩu"
              placeholder="••••••••"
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
              {reauthing ? 'Đang đăng nhập lại…' : 'Đăng nhập lại'}
            </Button>
          </form>
        </AdminModal>
      </div>
  );
}
