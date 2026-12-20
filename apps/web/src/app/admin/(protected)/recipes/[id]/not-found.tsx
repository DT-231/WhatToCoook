import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';

export default function AdminRecipeNotFound() {
  return (
    <ErrorPageTemplate
      symbol="?"
      errorKind="404"
      title="Không tìm thấy công thức"
      description="Công thức này không tồn tại hoặc mã đường dẫn không hợp lệ."
      primaryLink={{ href: '/admin/recipes', label: '← Về danh sách công thức' }}
      secondaryLink={{ href: '/admin', label: 'Về tổng quan' }}
    />
  );
}
