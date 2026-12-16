import s from './ui.module.css';

// Chỉ phần hiển thị; quản lý hiện/ẩn và tự tắt (≥5s) do nơi dùng quyết định.
export function Toast({ message, tone = 'success' }: { message: string; tone?: 'success' | 'error' }) {
  return (
    <div role="status" className={[s.toast, tone === 'error' ? s.toastError : ''].join(' ')}>
      {message}
    </div>
  );
}
