'use client';

import { AdminPublicFrame } from '@/components/admin/AdminShell';
import { AdminTemporaryErrorView } from '@/components/admin/AdminTemporaryErrorView';

export default function AdminError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <AdminPublicFrame>
      <AdminTemporaryErrorView
        reset={reset}
        title="Tạm thời chưa kết nối được máy chủ quản trị"
        hint="Chưa kiểm tra được phiên đăng nhập hiện tại. Nội dung nháp trên trình duyệt vẫn được giữ nguyên."
        secondaryLink={{ href: '/vi', label: 'Về trang công khai' }}
      />
    </AdminPublicFrame>
  );
}
