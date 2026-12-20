import Link from 'next/link';
import { Card } from '@/components/ui/Card';

export default function AdminReviewNotFound() {
  return (
    <Card className="mx-auto flex max-w-[640px] flex-col gap-4">
      <h1 className="!m-0 font-display text-xl font-extrabold text-ink">
        Không tìm thấy công thức trong hàng chờ
      </h1>
      <p className="!m-0 text-sm text-ink-muted">
        Công thức này không tồn tại hoặc mã định danh không hợp lệ.
      </p>
      <div>
        <Link
          href="/admin/review"
          className="inline-flex min-h-11 items-center rounded-nb border-3 border-ink bg-white px-4 py-2 font-mono text-sm font-bold text-ink no-underline shadow-nb-sm"
        >
          ← Quay lại hàng chờ
        </Link>
      </div>
    </Card>
  );
}
