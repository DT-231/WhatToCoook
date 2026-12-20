'use client';

import { AdminTemporaryErrorView } from '@/components/admin/AdminTemporaryErrorView';

export default function AdminProtectedError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <AdminTemporaryErrorView
      reset={reset}
      title="Có sự cố tạm thời"
      hint="Nội dung nháp trên trình duyệt vẫn được giữ nguyên."
      secondaryLink={{ href: '/admin', label: 'Về tổng quan' }}
    />
  );
}
