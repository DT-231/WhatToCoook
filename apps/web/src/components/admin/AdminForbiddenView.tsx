'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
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
    <ErrorPageTemplate
      symbol="!"
      errorKind="403"
      title="Không có quyền quản trị"
      description="Tài khoản hiện tại không được phép mở nội dung này. Nếu bạn nghĩ đây là nhầm lẫn, hãy liên hệ quản trị."
      hint={
        username
          ? `Tài khoản "${username}" không được phép vào khu vực quản trị.`
          : undefined
      }
      primaryLink={{ href: '/vi', label: 'Về trang công khai' }}
      secondaryButton={{
        label: switching ? 'Đang chuyển…' : 'Đăng nhập tài khoản khác',
        onClick: handleSwitchAccount,
        disabled: switching,
        busy: switching,
      }}
    >
      {switchError && (
        <p
          role="alert"
          className="m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 text-sm text-ink"
        >
          {switchError}
        </p>
      )}
    </ErrorPageTemplate>
  );
}
