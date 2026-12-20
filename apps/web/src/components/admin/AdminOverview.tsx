'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Toast } from '@/components/ui/Toast';
import { AdminApiError, adminFetch } from '@/lib/admin/clientAuth';

export function AdminOverview({ username }: { username: string }) {
  const [checking, setChecking] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  async function handleCheckSession() {
    setStatusMessage(null);
    setChecking(true);
    try {
      await adminFetch<{ ok: boolean }>('/api/admin/ping', { method: 'POST' });
      setStatusMessage({
        tone: 'success',
        text: 'Phiên đăng nhập đang hoạt động bình thường.',
      });
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        return;
      }
      setStatusMessage({
        tone: 'error',
        text:
          err instanceof AdminApiError
            ? err.detail
            : 'Chưa kết nối được máy chủ quản trị. Vui lòng thử lại.',
      });
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h1 className="!m-0 font-display text-xl leading-tight font-extrabold text-ink md:text-2xl">
          Tổng quan quản trị
        </h1>
        <p className="!m-0 font-mono text-xs text-ink-muted break-words">
          Tài khoản đang đăng nhập: {username}
        </p>
      </div>

      {statusMessage && <Toast tone={statusMessage.tone} message={statusMessage.text} />}

      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="!m-0 font-display text-lg leading-tight font-extrabold text-ink">
            Trạng thái phiên quản trị
          </h2>
          <span className="inline-flex items-center rounded-nb border-2 border-ink bg-green px-2.5 py-0.5 font-mono text-xs font-bold text-ink">
            Đang hoạt động
          </span>
        </div>

        <p className="!m-0 text-sm text-ink-muted">
          Bạn đã đăng nhập với quyền quản trị viên. Sử dụng thanh điều hướng để quản lý công thức, danh mục, duyệt hàng chờ và xem lịch sử thao tác.
        </p>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="secondary"
            onClick={handleCheckSession}
            disabled={checking}
            aria-busy={checking || undefined}
          >
            {checking ? 'Đang kiểm tra…' : 'Kiểm tra phiên'}
          </Button>
          <Link
            href="/admin/review"
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-2 font-mono text-sm font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
          >
            Hàng chờ duyệt
          </Link>
          <Link
            href="/admin/history"
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-2 font-mono text-sm font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
          >
            Lịch sử thao tác
          </Link>
        </div>
      </Card>
    </div>
  );
}
