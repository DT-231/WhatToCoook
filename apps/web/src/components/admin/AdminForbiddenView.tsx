'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { AdminApiError, logoutAndClearAdminDrafts } from '@/lib/admin/clientAuth';

export function AdminForbiddenView({ username }: { username?: string }) {
  const router = useRouter();
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  async function handleSwitchAccount() {
    setSwitchError(null);
    setSwitching(true);
    try {
      await logoutAndClearAdminDrafts();
      router.replace('/admin/login');
      router.refresh();
    } catch (err) {
      setSwitchError(
        err instanceof AdminApiError
          ? err.detail
          : 'Chưa đăng xuất được tài khoản hiện tại. Vui lòng thử lại.',
      );
      setSwitching(false);
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-[560px] flex-col gap-6 md:max-w-[720px] lg:max-w-[560px]">
      <div className="flex flex-col gap-1.5">
        <h1 className="!m-0 font-display text-xl leading-tight font-extrabold text-ink md:text-2xl">
          Không có quyền quản trị
        </h1>
        <p className="!m-0 font-mono text-xs text-ink-muted">
          {username
            ? `Tài khoản "${username}" không được phép vào khu vực quản trị`
            : 'Tài khoản hiện tại không được phép vào khu vực quản trị'}
        </p>
      </div>

      <Card className="flex flex-col gap-4 shadow-nb-lg">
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
          <p className="!m-0 min-w-0 flex-1 break-words">
            Tài khoản này không có quyền quản trị. Quay lại trang công khai hoặc đăng nhập bằng tài khoản khác.
          </p>
        </div>

        <div className="flex flex-wrap gap-2.5">
          <Link
            href="/vi"
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-ink bg-orange px-5 py-2.5 font-display text-sm leading-[normal] font-bold text-ink no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(4px,4px)] motion-reduce:transition-none"
          >
            Về trang công khai
          </Link>
          <Button
            variant="secondary"
            onClick={handleSwitchAccount}
            disabled={switching}
            aria-busy={switching || undefined}
            className="text-sm"
          >
            {switching ? 'Đang chuyển…' : 'Đăng nhập tài khoản khác'}
          </Button>
        </div>
        {switchError && (
          <p role="alert" className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 text-sm text-ink">
            {switchError}
          </p>
        )}
      </Card>
    </section>
  );
}
