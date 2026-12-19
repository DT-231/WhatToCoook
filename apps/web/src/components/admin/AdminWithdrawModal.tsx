'use client';

import { useState, type FormEvent } from 'react';
import { AdminModal } from '@/components/admin/AdminModal';
import { Button } from '@/components/ui/Button';

type Props = {
  open: boolean;
  targetKey?: string;
  recipeTitle: string;
  submitting: boolean;
  errorMessage: string | null;
  hasUnsavedEdits?: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
};

export function AdminWithdrawModal(props: Props) {
  if (!props.open) return null;
  return <AdminWithdrawModalContent key={props.targetKey ?? props.recipeTitle} {...props} />;
}

function AdminWithdrawModalContent({
  open,
  recipeTitle,
  submitting,
  errorMessage,
  hasUnsavedEdits = false,
  onConfirm,
  onCancel,
}: Props) {
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);

  function handleClose() {
    if (submitting) return;
    setReason('');
    setReasonError(null);
    onCancel();
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    const trimmed = reason.trim();
    if ([...trimmed].length > 1000) {
      setReasonError('Lý do không được vượt quá 1000 ký tự.');
      return;
    }
    setReasonError(null);
    onConfirm(trimmed);
  }

  return (
    <AdminModal
      open={open}
      titleId="admin-withdraw-modal-title"
      title={`Rút "${recipeTitle}" khỏi công khai?`}
      onClose={handleClose}
      initialFocusId="admin-withdraw-reason"
    >
      <p className="!m-0 text-sm leading-normal text-ink">
        Bài sẽ không còn xuất hiện trong kết quả tìm kiếm công khai; trang chi tiết sẽ chuyển sang trạng thái không còn khả dụng. Bạn có thể khôi phục về bản nháp và công bố lại sau.
      </p>

      {hasUnsavedEdits && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-nb border-3 border-ink bg-paper px-3 py-2.5 text-sm text-ink"
        >
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-mono text-xs font-bold text-ink"
          >
            !
          </span>
          <p className="!m-0 min-w-0 flex-1 break-words">
            Bạn đang có thay đổi chưa lưu trên biểu mẫu. Rút công khai chỉ đổi trạng thái bản đã lưu trên máy chủ; hãy lưu thay đổi nếu muốn ghi nội dung mới.
          </p>
        </div>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-nb border-3 border-red bg-error-bg px-3 py-2.5 text-sm text-ink"
        >
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-red font-mono text-xs font-bold text-ink"
          >
            !
          </span>
          <p className="!m-0 min-w-0 flex-1 break-words">{errorMessage}</p>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="admin-withdraw-reason"
            className="font-display text-sm leading-[normal] font-bold text-ink"
          >
            Lý do (tùy chọn, ghi vào Lịch sử)
          </label>
          <textarea
            id="admin-withdraw-reason"
            rows={3}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              if (reasonError) setReasonError(null);
            }}
            placeholder="Vì sao rút?"
            disabled={submitting}
            aria-invalid={reasonError ? true : undefined}
            aria-describedby={reasonError ? 'admin-withdraw-reason-error' : undefined}
            className={[
              'min-h-[84px] w-full rounded-nb border-3 bg-white px-3.5 py-2.5 text-base text-ink focus-visible:shadow-nb',
              reasonError ? 'border-red' : 'border-ink',
            ].join(' ')}
          />
          {reasonError && (
            <p id="admin-withdraw-reason-error" className="!m-0 rounded-nb bg-error-bg px-2 py-0.5 text-sm text-ink">
              ⚠ {reasonError}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
          <Button
            type="submit"
            variant="danger"
            disabled={submitting}
            aria-busy={submitting || undefined}
          >
            {submitting ? 'Đang rút…' : 'Rút công khai'}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={submitting}
            onClick={handleClose}
          >
            Giữ công khai
          </Button>
        </div>
      </form>
    </AdminModal>
  );
}
