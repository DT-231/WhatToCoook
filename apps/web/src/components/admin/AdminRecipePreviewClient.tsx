'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useSyncExternalStore } from 'react';
import { AdminWithdrawModal } from '@/components/admin/AdminWithdrawModal';
import { IngredientTable } from '@/components/recipe/IngredientTable';
import { SourceNote } from '@/components/recipe/SourceNote';
import { StepList } from '@/components/recipe/StepList';
import { Button } from '@/components/ui/Button';
import { Toast } from '@/components/ui/Toast';
import { AdminApiError } from '@/lib/admin/clientAuth';
import { readRawAdminDraft, subscribeAdminDrafts } from '@/lib/admin/draftStore';
import {
  ADMIN_STATUS_META,
  transitionAdminRecipeStatus,
  type AdminRecipeStatus,
} from '@/lib/admin/recipes';
import { getMessages } from '@/lib/i18n';
import {
  formatServingsLabel,
  pickLocalizedName,
  resolveRecipeContentLocale,
  type PublicRecipeDetail,
} from '@/lib/recipe/detail';

type Props = {
  recipe: PublicRecipeDetail;
  initialStatus: AdminRecipeStatus;
  initialVersion: number;
};

export function AdminRecipePreviewClient({
  recipe,
  initialStatus,
  initialVersion,
}: Props) {
  const router = useRouter();
  const m = getMessages('vi');
  const contentLocale = resolveRecipeContentLocale(recipe.language, 'vi');
  const cuisineLabel = pickLocalizedName(recipe.cuisine, 'vi');
  const servingsLabel = formatServingsLabel(recipe.servings, m);

  const [status, setStatus] = useState<AdminRecipeStatus>(initialStatus);
  const [version, setVersion] = useState<number>(initialVersion);
  const [submitting, setSubmitting] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [bannerMessage, setBannerMessage] = useState<{
    tone: 'success' | 'error';
    text: string;
  } | null>(null);

  const rawUnsavedDraft = useSyncExternalStore(
    subscribeAdminDrafts,
    () => readRawAdminDraft(`recipe:${recipe.id}`),
    () => null,
  );
  const hasUnsavedDraft = rawUnsavedDraft !== null;

  const editHref = `/admin/recipes/${encodeURIComponent(recipe.id)}`;
  const statusMeta = ADMIN_STATUS_META[status] ?? {
    label: status,
    badgeClass: 'bg-white',
  };

  async function handleSubmitForReview() {
    if (submitting || hasUnsavedDraft) return;
    setBannerMessage(null);
    setSubmitting(true);
    try {
      const updated = await transitionAdminRecipeStatus(recipe.id, {
        to: 'pending_review',
        version,
      });
      setStatus(updated.status);
      setVersion(updated.version);
      setBannerMessage({
        tone: 'success',
        text: 'Đã gửi công thức vào hàng chờ duyệt.',
      });
      router.refresh();
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) return;
      if (err instanceof AdminApiError && err.status === 400 && err.errors.length > 0) {
        setBannerMessage({
          tone: 'error',
          text: `${err.errors.map((e) => e.message).join(' ')} Hãy quay lại Soạn thảo để chỉnh sửa.`,
        });
      } else {
        setBannerMessage({
          tone: 'error',
          text:
            err instanceof AdminApiError
              ? err.detail
              : 'Chưa gửi duyệt được. Vui lòng thử lại.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleMoveToDraft() {
    if (submitting || hasUnsavedDraft) return;
    setBannerMessage(null);
    setSubmitting(true);
    try {
      const updated = await transitionAdminRecipeStatus(recipe.id, {
        to: 'draft',
        version,
      });
      setStatus(updated.status);
      setVersion(updated.version);
      setBannerMessage({
        tone: 'success',
        text: 'Đã chuyển công thức về Bản nháp. Cần gửi duyệt và duyệt lại mới công khai.',
      });
      router.refresh();
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) return;
      setBannerMessage({
        tone: 'error',
        text:
          err instanceof AdminApiError
            ? err.detail
            : 'Chưa chuyển về nháp được. Vui lòng thử lại.',
      });
    } finally {
      setSubmitting(false);
    }
  }

  async function handleWithdraw(reason: string) {
    if (submitting) return;
    setWithdrawError(null);
    setSubmitting(true);
    try {
      const updated = await transitionAdminRecipeStatus(recipe.id, {
        to: 'withdrawn',
        version,
        reason: reason || undefined,
      });
      setStatus(updated.status);
      setVersion(updated.version);
      setWithdrawOpen(false);
      setBannerMessage({
        tone: 'success',
        text: 'Đã ghi nhận quyết định. Đã rút công khai công thức.',
      });
      router.refresh();
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setWithdrawError('Phiên quản trị đã hết hạn. Đăng nhập lại rồi thử lại.');
      } else {
        setWithdrawError(
          err instanceof AdminApiError
            ? err.detail
            : 'Chưa rút công khai được. Vui lòng thử lại.',
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-5">
      {/* Banner xem trước */}
      <div className="flex flex-col gap-3 rounded-nb border-3 border-ink bg-yellow p-4 shadow-nb lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="!m-0 font-display text-base font-extrabold text-ink">
            {status === 'approved'
              ? 'Đang xem trước bản đã lưu (đang công khai). Lượt xem trang này không được tính.'
              : 'Đang xem trước — chưa công khai. Lượt xem trang này không được tính.'}
          </p>
          <p className="!m-0 font-mono text-xs text-ink">
            Trạng thái máy chủ: {statusMeta.label} · Phiên bản {version}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            href={editHref}
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-ink bg-white px-4 py-2 font-display text-sm font-bold text-ink no-underline shadow-nb-sm hover:bg-paper"
          >
            ← Quay lại soạn
          </Link>

          {status === 'draft' && (
            <Button
              type="button"
              disabled={submitting || hasUnsavedDraft}
              aria-busy={submitting || undefined}
              onClick={() => void handleSubmitForReview()}
              className="enabled:!bg-orange"
            >
              {submitting ? 'Đang gửi duyệt…' : 'Gửi duyệt'}
            </Button>
          )}

          {status === 'pending_review' && (
            <Link
              href={`/admin/review/${encodeURIComponent(recipe.id)}`}
              className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-ink bg-orange px-4 py-2 font-display text-sm font-bold text-ink no-underline shadow-nb-sm"
            >
              Mở màn duyệt →
            </Link>
          )}

          {(status === 'rejected' || status === 'withdrawn') && (
            <Button
              type="button"
              disabled={submitting || hasUnsavedDraft}
              aria-busy={submitting || undefined}
              onClick={() => void handleMoveToDraft()}
              className="enabled:!bg-orange"
            >
              {submitting
                ? 'Đang chuyển…'
                : status === 'withdrawn'
                  ? 'Khôi phục về nháp'
                  : 'Chuyển về nháp'}
            </Button>
          )}

          {status === 'approved' && (
            <Button
              type="button"
              variant="danger"
              disabled={submitting}
              onClick={() => {
                setWithdrawError(null);
                setWithdrawOpen(true);
              }}
            >
              Rút công khai
            </Button>
          )}
        </div>
      </div>

      {hasUnsavedDraft && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-nb border-3 border-ink bg-paper px-4 py-3 text-sm text-ink shadow-nb-sm"
        >
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-mono text-xs font-bold text-ink"
          >
            !
          </span>
          <p className="!m-0 min-w-0 flex-1 break-words">
            Bạn đang có thay đổi chưa lưu ở màn Soạn thảo. Trang xem trước chỉ hiển thị bản đã lưu trên máy chủ; hãy quay lại soạn để lưu trước khi công bố.
          </p>
        </div>
      )}

      {bannerMessage && <Toast tone={bannerMessage.tone} message={bannerMessage.text} />}

      {/* Tab Soạn thảo / Xem trước */}
      <div className="flex flex-wrap items-center gap-2">
        <Link
          href={editHref}
          className="inline-flex min-h-11 items-center rounded-nb border-3 border-ink bg-white px-4 py-2 font-mono text-sm font-bold text-ink no-underline shadow-nb-sm hover:bg-paper"
        >
          Soạn thảo
        </Link>
        <span className="inline-flex min-h-11 items-center gap-1.5 rounded-nb border-3 border-ink bg-yellow px-4 py-2 font-mono text-sm font-bold text-ink shadow-nb-sm">
          <span aria-hidden="true">✓</span>
          <span>Xem trước</span>
        </span>
      </div>

      {/* Nội dung công thức tái dùng component T11 */}
      <article
        lang={contentLocale}
        data-admin-preview="true"
        data-recipe-id={recipe.id}
        className="flex flex-col gap-6"
      >
        <header className="flex flex-col gap-3">
          <h1
            lang={contentLocale}
            className="!m-0 text-2xl leading-tight font-extrabold break-words text-ink sm:text-3xl"
          >
            {recipe.title}
          </h1>

          <div lang="vi" className="flex flex-wrap items-center gap-2">
            {cuisineLabel ? (
              <span className="inline-flex items-center rounded-nb border-2 border-ink bg-yellow px-3 py-1 font-display text-xs leading-[normal] font-bold text-ink shadow-nb-sm">
                {cuisineLabel}
              </span>
            ) : (
              <span className="inline-flex items-center rounded-nb border-2 border-ink bg-paper px-3 py-1 font-display text-xs leading-[normal] font-bold text-ink">
                {m.results.unclassified}
              </span>
            )}
            <span className="inline-flex items-center rounded-nb border-2 border-ink bg-white px-3 py-1 font-display text-xs leading-[normal] font-bold text-ink shadow-nb-sm">
              {servingsLabel}
            </span>
            <span className="inline-flex items-center rounded-nb border-2 border-ink bg-white px-3 py-1 font-mono text-xs font-bold text-ink">
              Ngôn ngữ: {contentLocale === 'en' ? 'EN' : 'VI'}
            </span>
          </div>
        </header>

        <div
          lang="vi"
          className="flex items-start gap-3 rounded-nb border-3 border-ink bg-paper px-4 py-3 text-sm leading-normal text-ink shadow-nb-sm"
        >
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-display text-xs leading-none font-extrabold text-ink"
          >
            i
          </span>
          <p className="!m-0 min-w-0 flex-1 font-bold">{m.msg.m10}</p>
        </div>

        <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12 lg:gap-8">
          <div className="lg:col-span-6">
            <IngredientTable
              locale="vi"
              contentLocale={contentLocale}
              m={m}
              ingredients={recipe.ingredients}
              missingIdSet={null}
            />
          </div>

          <div className="flex flex-col gap-5 lg:col-span-6">
            <StepList
              locale="vi"
              contentLocale={contentLocale}
              m={m}
              steps={recipe.steps}
            />
            <SourceNote
              locale="vi"
              contentLocale={contentLocale}
              m={m}
              source={recipe.source}
            />
          </div>
        </div>
      </article>

      <AdminWithdrawModal
        open={withdrawOpen}
        recipeTitle={recipe.title}
        submitting={submitting}
        errorMessage={withdrawError}
        onConfirm={handleWithdraw}
        onCancel={() => {
          setWithdrawError(null);
          setWithdrawOpen(false);
        }}
      />
    </div>
  );
}
