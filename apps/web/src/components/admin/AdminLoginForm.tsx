'use client';

import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { AdminApiError, loginAdmin } from '@/lib/admin/clientAuth';
import { hasAnyAdminDraft, subscribeAdminDrafts } from '@/lib/admin/draftStore';
import { sanitizeAdminNextPath } from '@/lib/admin/navigation';

type Props = {
  nextPath: string;
  initialExpired?: boolean;
  initialUpstreamError?: boolean;
};

export function AdminLoginForm({
  nextPath,
  initialExpired = false,
  initialUpstreamError = false,
}: Props) {
  const router = useRouter();
  const safeNext = sanitizeAdminNextPath(nextPath);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [usernameError, setUsernameError] = useState<string | undefined>();
  const [passwordError, setPasswordError] = useState<string | undefined>();
  const [submitError, setSubmitError] = useState<string | null>(
    initialUpstreamError ? 'Không kết nối được máy chủ quản trị. Vui lòng thử lại.' : null,
  );
  const [submitting, setSubmitting] = useState(false);
  const hasStoredDraft = useSyncExternalStore(
    subscribeAdminDrafts,
    hasAnyAdminDraft,
    () => false,
  );

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitError(null);

    const trimmedUser = username.trim();
    let hasValidationError = false;
    if (!trimmedUser) {
      setUsernameError('Vui lòng nhập tài khoản quản trị.');
      hasValidationError = true;
    } else {
      setUsernameError(undefined);
    }

    if (!password) {
      setPasswordError('Vui lòng nhập mật khẩu.');
      hasValidationError = true;
    } else {
      setPasswordError(undefined);
    }

    if (hasValidationError) return;

    setSubmitting(true);
    try {
      await loginAdmin(trimmedUser, password);
      router.replace(safeNext);
      router.refresh();
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.status === 429 && err.retryAfterSeconds) {
          setSubmitError(`${err.detail} (Thử lại sau ${err.retryAfterSeconds} giây.)`);
        } else {
          setSubmitError(err.detail);
        }
      } else {
        setSubmitError('Không kết nối được máy chủ quản trị. Vui lòng thử lại.');
      }
      setSubmitting(false);
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-[560px] flex-col gap-6 md:max-w-[720px] lg:max-w-[560px]">
      <div className="flex flex-col gap-1.5">
        <h1 className="!m-0 font-display text-xl leading-tight font-extrabold text-ink md:text-2xl">
          Đăng nhập quản trị
        </h1>
        <p className="!m-0 font-mono text-xs text-ink-muted">
          Chỉ dành cho PO / người được phân quyền
        </p>
      </div>

      <Card className="flex flex-col gap-4 shadow-nb-lg">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center rounded-nb border-2 border-ink bg-yellow px-2.5 py-0.5 font-mono text-xs font-bold text-ink shadow-nb-sm">
            ADMIN
          </span>
          <span className="font-mono text-xs text-ink-muted">
            Khu vực này ghi lại mọi thao tác
          </span>
        </div>

        {(initialExpired || hasStoredDraft) && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-nb border-3 border-ink bg-paper px-3 py-2.5 text-sm text-ink"
          >
            <span
              aria-hidden="true"
              className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-mono text-xs font-bold text-ink"
            >
              !
            </span>
            <p className="!m-0 min-w-0 flex-1 break-words">
              {hasStoredDraft
                ? 'Phiên đã hết hạn. Nội dung đang soạn vẫn được giữ lại — đăng nhập lại để tiếp tục.'
                : 'Phiên quản trị đã hết hạn. Vui lòng đăng nhập lại để tiếp tục.'}
            </p>
          </div>
        )}

        {submitError && (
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
            <p className="!m-0 min-w-0 flex-1 break-words">{submitError}</p>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
          <Input
            id="admin-username"
            name="username"
            type="text"
            autoComplete="username"
            label="Tài khoản quản trị"
            placeholder="po@whattocook.vn"
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              if (usernameError) setUsernameError(undefined);
            }}
            error={usernameError}
            disabled={submitting}
          />

          <Input
            id="admin-password"
            name="password"
            type="password"
            autoComplete="current-password"
            label="Mật khẩu"
            placeholder="••••••••"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (passwordError) setPasswordError(undefined);
            }}
            error={passwordError}
            disabled={submitting}
          />

          <Button
            type="submit"
            disabled={submitting}
            aria-busy={submitting || undefined}
            className="w-full enabled:!bg-orange"
          >
            {submitting ? 'Đang đăng nhập…' : 'Đăng nhập quản trị'}
          </Button>
        </form>
      </Card>
    </section>
  );
}
