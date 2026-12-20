// Chỉ phần hiển thị; quản lý hiện/ẩn và tự tắt (≥5s) do nơi dùng quyết định.
export function Toast({ message, tone = 'success' }: { message: string; tone?: 'success' | 'error' }) {
  return (
    <div
      role="status"
      className={`rounded-nb border-3 px-4 py-3 font-bold text-black shadow-nb ${tone === 'error' ? 'border-red bg-error-bg' : 'border-black bg-green'}`}
    >
      {message}
    </div>
  );
}
