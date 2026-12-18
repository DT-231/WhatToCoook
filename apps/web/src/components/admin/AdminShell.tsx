'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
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

export function AdminPublicFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <header className="border-b-3 border-ink bg-paper">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-4 py-3 md:px-6">
          <div className="flex items-center gap-4">
            <Link
              href="/vi"
              className="inline-flex min-h-11 items-center rounded-nb border-3 border-ink bg-orange px-3.5 py-1.5 font-display text-lg leading-[normal] font-extrabold text-ink no-underline shadow-nb-sm"
            >
              WhatToCook.
            </Link>
            <Link
              href="/vi"
              className="hidden min-h-11 items-center font-mono text-sm font-bold text-ink no-underline hover:underline hover:decoration-[3px] hover:underline-offset-4 sm:inline-flex"
            >
              Tìm món
            </Link>
          </div>
          <Link
            href="/vi"
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-ink bg-white px-4 py-1.5 font-mono text-xs font-bold text-ink no-underline shadow-nb-sm"
          >
            Về trang công khai
          </Link>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-[1200px] flex-1 flex-col justify-center px-4 py-8 md:px-6 md:py-12">
        {children}
      </main>

      <footer className="border-t-3 border-ink bg-white">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3 px-4 py-4 font-mono text-xs text-ink-muted md:px-6">
          <span>© 2026 WhatToCook · Khu vực quản trị PO</span>
          <span>Không cần tài khoản để tìm món.</span>
        </div>
      </footer>
    </div>
  );
}

export function AdminShell({
  user,
  children,
}: {
  user: AdminUser;
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [activeUsername, setActiveUsername] = useState(user.username);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);
  const [expiredOpen, setExpiredOpen] = useState(false);
  const [reauthPassword, setReauthPassword] = useState('');
  const [reauthPasswordError, setReauthPasswordError] = useState<string | undefined>();
  const [reauthSubmitError, setReauthSubmitError] = useState<string | null>(null);
  const [reauthing, setReauthing] = useState(false);
  const [restoredToast, setRestoredToast] = useState<string | null>(null);

  const modalRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    return subscribeAdminSessionExpired(() => {
      if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
        previousFocusRef.current = document.activeElement;
      }
      setReauthSubmitError(null);
      setReauthPasswordError(undefined);
      setExpiredOpen(true);
    });
  }, []);

  useEffect(() => {
    if (!expiredOpen) return;
    const input = document.getElementById('admin-reauth-password');
    if (input instanceof HTMLElement) {
      input.focus();
    }
  }, [expiredOpen]);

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
    previousFocusRef.current?.focus();
  }, []);

  function handleModalKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeExpiredModal();
      return;
    }
    if (e.key !== 'Tab' || !modalRef.current) return;
    const focusables = modalRef.current.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first?.focus();
    }
  }

  async function handleLogout() {
    setLogoutError(null);
    setLoggingOut(true);
    try {
      await logoutAndClearAdminDrafts();
      router.replace('/admin/login');
      router.refresh();
    } catch (err) {
      setLogoutError(
        err instanceof AdminApiError
          ? err.detail
          : 'Chưa đăng xuất được. Nội dung đang soạn vẫn được giữ lại — vui lòng thử lại.',
      );
      setLoggingOut(false);
    }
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
      previousFocusRef.current?.focus();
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
      <header className="sticky top-0 z-20 border-b-3 border-ink bg-paper">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 md:px-6">
          <div className="flex min-w-0 items-center gap-2.5 md:gap-4">
            <Link
              href="/admin"
              className="inline-flex min-h-11 items-center rounded-nb border-3 border-ink bg-orange px-3 py-1.5 font-display text-base leading-[normal] font-extrabold text-ink no-underline shadow-nb-sm md:px-4 md:text-lg"
            >
              WhatToCook.
            </Link>
            <span className="inline-flex items-center rounded-nb border-2 border-ink bg-yellow px-2 py-0.5 font-mono text-xs font-bold text-ink">
              ADMIN
            </span>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              onClick={handleLogout}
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
          className="flex flex-wrap gap-2 border-b-3 border-ink bg-paper px-4 py-3 md:w-[200px] md:shrink-0 md:flex-col md:border-r-3 md:border-b-0 md:bg-white md:px-3 md:py-5 lg:w-[240px] lg:px-4"
        >
          <Link
            href="/admin"
            aria-current="page"
            className="inline-flex min-h-11 items-center rounded-nb border-2 border-ink bg-yellow px-3.5 py-2 font-mono text-sm font-bold text-ink no-underline shadow-nb-sm md:w-full"
          >
            Tổng quan
          </Link>
        </nav>

        <main className="min-w-0 flex-1 p-4 md:p-6 lg:p-8">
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

      <footer className="border-t-3 border-ink bg-paper">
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

      {expiredOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4"
          onKeyDown={handleModalKeyDown}
        >
          <div
            ref={modalRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-session-expired-title"
            className="flex w-full max-w-[580px] flex-col gap-4 rounded-nb border-3 border-ink bg-white p-5 shadow-nb-lg md:p-7"
          >
            <div className="flex items-center justify-between gap-3">
              <h2
                id="admin-session-expired-title"
                className="!m-0 min-w-0 flex-1 font-display text-lg leading-tight font-extrabold text-ink md:text-xl"
              >
                Phiên quản trị đã hết hạn
              </h2>
              <button
                type="button"
                aria-label="Đóng hộp thoại"
                onClick={closeExpiredModal}
                className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-nb border-3 border-ink bg-white font-display text-lg font-bold text-ink shadow-nb-sm"
              >
                ×
              </button>
            </div>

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

            <p className="!m-0 font-body text-sm font-bold text-ink break-words">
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
          </div>
        </div>
      )}
    </div>
  );
}
