import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';

export default function AdminReviewNotFound() {
  return (
    <ErrorPageTemplate
      symbol="?"
      errorKind="404"
      title="Không tìm thấy công thức trong hàng chờ"
      description="Công thức này không tồn tại hoặc mã định danh không hợp lệ."
      primaryLink={{ href: '/admin/review', label: '← Quay lại hàng chờ' }}
      secondaryLink={{ href: '/admin', label: 'Về tổng quan' }}
    />
  );
}
