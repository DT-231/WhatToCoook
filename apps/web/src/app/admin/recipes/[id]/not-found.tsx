import Link from 'next/link';
import { Card } from '@/components/ui/Card';

export default function AdminRecipeNotFound() {
  return (
    <Card className="mx-auto flex max-w-[640px] flex-col gap-4">
      <h1 className="!m-0 font-display text-xl font-extrabold text-ink">
        Không tìm thấy công thức
      </h1>
      <p className="!m-0 text-sm text-ink-muted">
        Công thức này không tồn tại hoặc mã đường dẫn không hợp lệ.
      </p>
      <div>
        <Link
          href="/admin/recipes"
          className="inline-flex min-h-11 items-center rounded-nb border-3 border-ink bg-yellow px-4 py-2 font-display text-sm font-bold text-ink no-underline shadow-nb-sm"
        >
          ← Về danh sách công thức
        </Link>
      </div>
    </Card>
  );
}
