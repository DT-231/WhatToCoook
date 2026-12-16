// Chỉ phần hiển thị; quản lý hiện/ẩn và tự tắt (≥5s) do nơi dùng quyết định.
export function Toast({ message, tone = 'success' }: { message: string; tone?: 'success' | 'error' }) {
  return (
    <div
      role="status"
      className={`rounded-nb border-3 border-ink px-4 py-3 font-bold text-ink shadow-nb ${tone === 'error' ? 'bg-red' : 'bg-green'}`}
    >
      {message}
    </div>
  );
}
