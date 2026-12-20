'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Toast } from '@/components/ui/Toast';
import { AdminApiError } from '@/lib/admin/clientAuth';
import {
  ADMIN_STATUS_META,
  decideAdminRecipe,
  evaluateRecipeReviewChecks,
  formatAdminDateTime,
  getAdminRecipe,
  type AdminRecipeDetail,
} from '@/lib/admin/recipes';
import { pickLocalizedName, sortByPosition } from '@/lib/recipe/detail';

const MAX_REASON_LENGTH = 1000;

export function AdminReviewDetailClient({
  initialRecipe,
}: {
  initialRecipe: AdminRecipeDetail;
}) {
  const router = useRouter();
  const [recipe, setRecipe] = useState<AdminRecipeDetail>(initialRecipe);
  const [decision, setDecision] = useState<'approve' | 'reject'>('approve');
  const [reason, setReason] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [conflictActive, setConflictActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [reloading, setReloading] = useState(false);
  const [toast, setToast] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);
  const inFlightRef = useRef(false);

  const statusMeta = ADMIN_STATUS_META[recipe.status] ?? {
    label: recipe.status,
    badgeClass: 'bg-white',
  };
  const checks = evaluateRecipeReviewChecks(recipe);
  const orderedIngredients = sortByPosition(recipe.ingredients);
  const orderedSteps = sortByPosition(recipe.steps);
  const isPending = recipe.status === 'pending_review';

  async function handleReloadLatest() {
    if (reloading) return;
    setReloading(true);
    setErrorMessage(null);
    try {
      const latest = await getAdminRecipe(recipe.id);
      setRecipe(latest);
      setConflictActive(false);
      setToast({
        tone: 'success',
        message: `Đã tải lại bản mới nhất (phiên bản ${latest.version}).`,
      });
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) return;
      setErrorMessage(
        err instanceof AdminApiError
          ? err.detail
          : 'Không tải lại được công thức. Vui lòng thử lại.',
      );
    } finally {
      setReloading(false);
    }
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!isPending || inFlightRef.current || submitting) return;

    const trimmedReason = reason.trim();
    if (decision === 'reject' && trimmedReason.length === 0) {
      setErrorMessage('Vui lòng nhập lý do khi từ chối.');
      return;
    }
    if ([...trimmedReason].length > MAX_REASON_LENGTH) {
      setErrorMessage(`Lý do không được vượt quá ${MAX_REASON_LENGTH} ký tự.`);
      return;
    }

    inFlightRef.current = true;
    setErrorMessage(null);
    setToast(null);
    setConflictActive(false);
    setSubmitting(true);

    try {
      const updated = await decideAdminRecipe(recipe.id, {
        decision,
        reason: trimmedReason || null,
        version: recipe.version,
      });
      setRecipe(updated);
      setToast({
        tone: 'success',
        message:
          updated.status === 'approved'
            ? 'Đã ghi nhận quyết định. Công thức đã được xuất bản.'
            : 'Đã ghi nhận quyết định. Đã từ chối công thức.',
      });
      router.refresh();
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.status === 401) {
          setErrorMessage('Phiên quản trị đã hết hạn. Đăng nhập lại rồi thử lại.');
        } else if (err.status === 409) {
          setConflictActive(true);
          setErrorMessage(
            err.detail || 'Công thức đã thay đổi trên máy chủ. Hãy tải lại trước khi quyết định.',
          );
        } else if (err.status === 400 && err.errors.length > 0) {
          setErrorMessage(err.errors.map((item) => item.message).join(' '));
        } else {
          setErrorMessage(err.detail || 'Chưa ghi nhận được quyết định. Vui lòng thử lại.');
        }
      } else {
        setErrorMessage('Không kết nối được máy chủ quản trị. Vui lòng thử lại.');
      }
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-5">
      {/* Thanh ngữ cảnh (Figma 35:102) */}
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href="/admin/review"
          className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-white px-4 py-2 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
        >
          ← Hàng chờ
        </Link>

        <span
          className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-1 font-mono text-xs font-bold text-black ${statusMeta.badgeClass}`}
        >
          {statusMeta.label}
        </span>

        <span className="font-mono text-xs break-words text-ink-muted">
          Mã: {recipe.id} · Cập nhật {formatAdminDateTime(recipe.updatedAt)} · v{recipe.version}
        </span>
      </div>

      <h1 className="!m-0 font-display text-2xl leading-tight font-extrabold break-words text-ink md:text-3xl">
        {recipe.title}
      </h1>

      {toast && <Toast tone={toast.tone} message={toast.message} />}

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        {/* Cột trái: Kiểm tra trước khi duyệt & Xem trước nội dung */}
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          <Card className="flex flex-col gap-2.5 p-5 shadow-nb">
            <h2 className="!m-0 font-display text-lg font-bold text-black">
              Kiểm tra trước khi duyệt
            </h2>

            {checks.map((item) => {
              const isErrorRow = item.tone === 'error';
              const iconBg =
                item.tone === 'ok'
                  ? 'bg-green'
                  : item.tone === 'warn'
                    ? 'bg-yellow'
                    : 'bg-red';
              const iconChar = item.tone === 'ok' ? '✓' : '!';

              return (
                <div
                  key={item.key}
                  className={[
                    'flex items-start gap-2.5',
                    isErrorRow
                      ? 'rounded-nb border-2 border-red bg-red-tint px-2.5 py-1.5'
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <span
                    aria-hidden="true"
                    className={`grid size-6 shrink-0 place-items-center rounded-nb border-2 border-black font-mono text-xs font-bold text-black ${iconBg}`}
                  >
                    {iconChar}
                  </span>
                  <div className="min-w-0 flex-1 text-sm leading-snug text-black">
                    <p className="!m-0 break-words">{item.text}</p>
                    {item.notes && item.notes.length > 0 && (
                      <ul className="!m-0 mt-1.5 list-disc pl-5 text-xs text-ink">
                        {item.notes.map((note, idx) => (
                          <li key={idx} className="break-words">
                            {note}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              );
            })}
          </Card>

          <Card className="flex flex-col gap-3 p-5 shadow-nb">
            <h2 className="!m-0 font-display text-lg font-bold text-black">
              Xem trước nội dung
            </h2>

            <p className="!m-0 font-mono text-xs font-bold text-ink-muted uppercase">
              NGUYÊN LIỆU · {orderedIngredients.length} DÒNG
            </p>

            <div className="flex flex-wrap gap-2">
              {orderedIngredients.map((line) => {
                const ingName = pickLocalizedName(line.ingredient, 'vi') ?? line.ingredient.id;
                const unitLabel = line.unit ? pickLocalizedName(line.unit, 'vi') : null;
                const amount = [line.amountText.trim(), unitLabel].filter(Boolean).join(' ');
                const isMain = line.role === 'main';
                const suffix = [
                  line.optional ? 'tùy chọn' : null,
                  isMain ? 'CHÍNH' : 'phụ',
                ]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <span
                    key={`${line.position}-${line.ingredient.id}`}
                    className={[
                      'inline-flex items-center rounded-nb border-2 border-black px-2.5 py-1.5 font-mono text-xs font-medium text-black',
                      isMain ? 'bg-yellow' : 'bg-white',
                    ].join(' ')}
                  >
                    {ingName}
                    {amount ? ` (${amount})` : ''} · {suffix}
                  </span>
                );
              })}
            </div>

            <p className="!m-0 pt-1 font-mono text-xs font-bold text-ink-muted uppercase">
              CÁCH LÀM · {orderedSteps.length} BƯỚC
            </p>

            <ol className="!m-0 flex list-none flex-col gap-1.5 p-0 text-sm leading-relaxed text-black">
              {orderedSteps.map((step, idx) => (
                <li key={step.position} className="break-words">
                  {idx + 1}. {step.content}
                </li>
              ))}
            </ol>

            <div className="flex flex-wrap gap-2 pt-2">
              <Link
                href={`/admin/recipes/${encodeURIComponent(recipe.id)}/preview`}
                className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-3.5 py-1.5 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
              >
                Mở trang xem trước công khai →
              </Link>
              <Link
                href={`/admin/recipes/${encodeURIComponent(recipe.id)}`}
                className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-3.5 py-1.5 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
              >
                Sửa công thức →
              </Link>
            </div>
          </Card>
        </div>

        {/* Cột phải: Khối Quyết định (Figma 35:166, 380px desktop) */}
        <div className="w-full lg:sticky lg:top-24 lg:w-[380px] lg:shrink-0">
          <Card className="flex flex-col gap-3.5 p-5 shadow-nb-lg">
            <h2 className="!m-0 font-display text-lg font-bold text-black">Quyết định</h2>

            {!isPending ? (
              <div className="flex flex-col gap-3">
                <div className="rounded-nb border-2 border-black bg-paper px-3 py-2.5 text-sm text-ink">
                  Công thức hiện đang ở trạng thái <strong>{statusMeta.label}</strong> (không còn
                  trong hàng chờ duyệt).
                </div>
                <Link
                  href="/admin/review"
                  className="inline-flex min-h-11 w-full items-center justify-center rounded-nb border-3 border-black bg-orange px-4 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb"
                >
                  ← Quay lại hàng chờ
                </Link>
                <Link
                  href={`/admin/recipes/${encodeURIComponent(recipe.id)}`}
                  className="inline-flex min-h-11 w-full items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
                >
                  Mở trang công thức
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5">
                <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                  <legend className="sr-only">Chọn quyết định duyệt</legend>

                  <label
                    className={[
                      'flex min-h-12 cursor-pointer items-center gap-2.5 rounded-nb border-2 border-black px-3 py-2 font-mono text-sm text-black',
                      decision === 'approve' ? 'bg-yellow font-bold' : 'bg-white font-medium',
                    ].join(' ')}
                  >
                    <input
                      type="radio"
                      name="review-decision"
                      value="approve"
                      checked={decision === 'approve'}
                      disabled={submitting}
                      onChange={() => {
                        setDecision('approve');
                        setErrorMessage(null);
                      }}
                      className="size-5 accent-black"
                    />
                    <span>Chấp nhận và xuất bản</span>
                  </label>

                  <label
                    className={[
                      'flex min-h-12 cursor-pointer items-center gap-2.5 rounded-nb border-2 border-black px-3 py-2 font-mono text-sm text-black',
                      decision === 'reject' ? 'bg-yellow font-bold' : 'bg-white font-medium',
                    ].join(' ')}
                  >
                    <input
                      type="radio"
                      name="review-decision"
                      value="reject"
                      checked={decision === 'reject'}
                      disabled={submitting}
                      onChange={() => {
                        setDecision('reject');
                        setErrorMessage(null);
                      }}
                      className="size-5 accent-black"
                    />
                    <span>Từ chối (cần lý do)</span>
                  </label>
                </fieldset>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="review-decision-reason"
                    className="font-mono text-xs font-bold text-ink-muted uppercase"
                  >
                    {decision === 'reject'
                      ? 'Lý do (bắt buộc khi từ chối)'
                      : 'Ghi chú quyết định (tùy chọn)'}
                  </label>
                  <textarea
                    id="review-decision-reason"
                    rows={3}
                    value={reason}
                    onChange={(e) => {
                      setReason(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    placeholder="Nhập lý do ghi vào lịch sử duyệt…"
                    disabled={submitting}
                    aria-invalid={errorMessage ? true : undefined}
                    aria-describedby={errorMessage ? 'review-decision-error' : undefined}
                    className={[
                      'min-h-[96px] w-full rounded-nb border-3 bg-white px-3 py-2.5 text-base text-ink shadow-nb focus-visible:shadow-nb-lg',
                      errorMessage ? 'border-red' : 'border-ink',
                    ].join(' ')}
                  />
                </div>

                {errorMessage && (
                  <div
                    id="review-decision-error"
                    role="alert"
                    className="flex items-start gap-2.5 rounded-nb border-3 border-red bg-red-tint px-3 py-2.5 text-sm text-black"
                  >
                    <span
                      aria-hidden="true"
                      className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-black bg-red font-mono text-xs font-bold text-black"
                    >
                      !
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="!m-0 break-words">{errorMessage}</p>
                      {conflictActive && (
                        <button
                          type="button"
                          disabled={reloading}
                          onClick={() => void handleReloadLatest()}
                          className="mt-2 inline-flex min-h-11 cursor-pointer items-center rounded-nb border-2 border-black bg-white px-3 py-1 font-mono text-xs font-bold text-black shadow-nb-sm"
                        >
                          {reloading ? 'Đang tải lại…' : 'Tải lại bản mới nhất'}
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <Button
                  type="submit"
                  disabled={submitting}
                  aria-busy={submitting || undefined}
                  className="w-full enabled:!bg-orange"
                >
                  {submitting ? 'Đang xử lý…' : 'Xác nhận quyết định'}
                </Button>

                <Link
                  href="/admin/review"
                  className="inline-flex min-h-11 w-full items-center justify-center rounded-nb border-3 border-black bg-white px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
                >
                  Quay lại hàng chờ
                </Link>

                <p className="!m-0 text-xs leading-normal text-ink-muted">
                  Quyết định được ghi vào lịch sử (người, lý do, thời điểm). Nếu không ghi được lịch
                  sử, hệ thống sẽ không báo thành công.
                </p>
              </form>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
