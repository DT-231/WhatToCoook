'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { AdminModal } from '@/components/admin/AdminModal';
import { AdminWithdrawModal } from '@/components/admin/AdminWithdrawModal';
import {
  computeRecipeDiff,
  createInitialRecipeFormState,
  isValidPersistedDraft,
  nextFormRowKey,
  recipeFormReducer,
  toRecipeAdminRequest,
  type PersistedRecipeDraft,
} from '@/components/admin/RecipeForm/recipeFormReducer';
import { IngredientCombobox } from '@/components/kitchen/IngredientCombobox';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { Toast } from '@/components/ui/Toast';
import { AdminApiError } from '@/lib/admin/clientAuth';
import { clearAdminDraft, readAdminDraft, writeAdminDraft } from '@/lib/admin/draftStore';
import {
  ADMIN_STATUS_META,
  createAdminRecipe,
  formatAdminDateTime,
  getAdminRecipe,
  slugifyRecipeTitle,
  transitionAdminRecipeStatus,
  updateAdminRecipe,
  type AdminRecipeDetail,
} from '@/lib/admin/recipes';
import { useRegisterUnsavedChanges } from '@/lib/admin/unsavedChanges';
import { getMessages } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { pickLocalizedName } from '@/lib/recipe/detail';

type Props = {
  mode: 'create' | 'edit';
  catalog: PublicCatalog;
  initialRecipe?: AdminRecipeDetail;
  initialNotice?: 'saved' | 'submitted' | 'published' | null;
};

const EMPTY_SET = new Set<string>();

export function AdminRecipeFormClient({
  mode,
  catalog,
  initialRecipe,
  initialNotice = null,
}: Props) {
  const router = useRouter();
  const viMessages = useMemo(() => getMessages('vi'), []);
  const defaultCuisineId = catalog.cuisines[0]?.id ?? '';

  const [state, dispatch] = useReducer(
    recipeFormReducer,
    mode === 'edit' && initialRecipe
      ? { mode: 'edit' as const, recipe: initialRecipe }
      : { mode: 'create' as const, defaultCuisineId },
    createInitialRecipeFormState,
  );

  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawError, setWithdrawError] = useState<string | null>(null);
  const [previewPromptOpen, setPreviewPromptOpen] = useState(false);
  const [initialBannerToast, setInitialBannerToast] = useState<string | null>(
    initialNotice === 'submitted'
      ? 'Đã gửi công thức vào hàng chờ duyệt.'
      : initialNotice === 'published'
        ? 'Đã ghi nhận quyết định. Công thức đã được công bố.'
        : initialNotice === 'saved'
          ? 'Đã lưu thay đổi.'
          : null,
  );

  const hydratedRef = useRef(false);
  const inFlightRef = useRef(false);
  const draftKey =
    state.mode === 'edit' && state.recipeId ? `recipe:${state.recipeId}` : 'recipe:new';

  // Khôi phục bản nháp lưu tạm trước khi kích hoạt đồng bộ ghi để không ghi đè mất dữ liệu reload/hết phiên.
  useEffect(() => {
    const persisted = readAdminDraft<unknown>(draftKey, null);
    hydratedRef.current = true;
    if (isValidPersistedDraft(persisted)) {
      dispatch({
        type: 'HYDRATE_LOCAL_DRAFT',
        draft: persisted,
        serverRecipe: initialRecipe,
      });
    }
  }, [draftKey, initialRecipe]);

  useEffect(() => {
    if (!hydratedRef.current) return;
    if (state.dirty) {
      const payload: PersistedRecipeDraft = {
        form: state.form,
        baseVersion: state.baseVersion,
        baseUpdatedAt: state.baseUpdatedAt,
      };
      writeAdminDraft(draftKey, payload);
    } else {
      clearAdminDraft(draftKey);
    }
  }, [draftKey, state.dirty, state.form, state.baseVersion, state.baseUpdatedAt]);

  const handleConfirmDiscardDraft = useCallback(() => {
    clearAdminDraft(draftKey);
  }, [draftKey]);

  useRegisterUnsavedChanges(state.dirty, handleConfirmDiscardDraft);

  useEffect(() => {
    if (!state.toast) return;
    const timer = window.setTimeout(() => dispatch({ type: 'DISMISS_TOAST' }), 5000);
    return () => window.clearTimeout(timer);
  }, [state.toast]);

  useEffect(() => {
    if (!initialBannerToast) return;
    const timer = window.setTimeout(() => setInitialBannerToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [initialBannerToast]);

  const handleApiError = useCallback(
    async (err: unknown, targetRecipeId: string | null) => {
      if (err instanceof AdminApiError) {
        if (err.status === 401) {
          dispatch({
            type: 'SUBMIT_GENERIC_ERROR',
            message:
              'Phiên quản trị đã hết hạn. Đăng nhập lại để tiếp tục; nội dung đang soạn vẫn được giữ nguyên.',
          });
          return;
        }
        if (err.status === 400) {
          if (err.errors.length > 0) {
            dispatch({
              type: 'SUBMIT_VALIDATION_ERROR',
              errors: err.errors,
              message: 'Vui lòng bổ sung thông tin được đánh dấu.',
            });
          } else {
            dispatch({
              type: 'SUBMIT_GENERIC_ERROR',
              message: err.detail || 'Chưa lưu được. Nội dung đang nhập được giữ lại để bạn thử lại.',
            });
          }
          return;
        }
        if (err.status === 409) {
          if (err.code === 'DUPLICATE_ID') {
            dispatch({
              type: 'SUBMIT_VALIDATION_ERROR',
              errors: [
                {
                  field: 'id',
                  code: 'DUPLICATE_ID',
                  message: 'Mã công thức này đã tồn tại. Vui lòng chọn mã khác.',
                },
              ],
              message: 'Mã công thức đã tồn tại.',
            });
            return;
          }
          let latest: AdminRecipeDetail | null = null;
          if (targetRecipeId) {
            try {
              latest = await getAdminRecipe(targetRecipeId);
            } catch {
              latest = null;
            }
          }
          dispatch({ type: 'SUBMIT_CONFLICT', serverRecipe: latest });
          return;
        }
        dispatch({
          type: 'SUBMIT_GENERIC_ERROR',
          message: err.detail || 'Chưa lưu được. Nội dung đang nhập được giữ lại để bạn thử lại.',
        });
        return;
      }
      dispatch({
        type: 'SUBMIT_GENERIC_ERROR',
        message: 'Không lưu được do mất kết nối. Nội dung của bạn vẫn được giữ trên màn. Thử lại.',
      });
    },
    [],
  );

  async function saveRecipe(options: { submitForReview?: boolean; navigateToPreview?: boolean } = {}) {
    if (inFlightRef.current || state.submitting) return;
    inFlightRef.current = true;
    setInitialBannerToast(null);
    dispatch({ type: 'SUBMIT_START' });

    const payload = toRecipeAdminRequest(state);
    let currentRecipeId = state.recipeId;

    try {
      let saved: AdminRecipeDetail;
      if (state.mode === 'create') {
        const created = await createAdminRecipe(payload);
        clearAdminDraft('recipe:new');
        currentRecipeId = created.id;
        saved = created;

        if (!options.submitForReview) {
          dispatch({
            type: 'SAVE_SUCCESS',
            recipe: created,
            toastMessage: 'Đã lưu thay đổi.',
          });
          router.replace(`/admin/recipes/${encodeURIComponent(created.id)}?saved=1`);
          return;
        }

        // Cập nhật ngay state sang chế độ sửa trước bước gửi duyệt để nếu chuyển trạng thái lỗi sẽ không POST trùng ID.
        dispatch({
          type: 'SAVE_SUCCESS',
          recipe: created,
          toastMessage: 'Đã tạo bản nháp.',
        });
        if (typeof window !== 'undefined') {
          window.history?.replaceState?.(
            window.history.state,
            '',
            `/admin/recipes/${encodeURIComponent(created.id)}`,
          );
        }
        const submitted = await transitionAdminRecipeStatus(created.id, {
          to: 'pending_review',
          version: created.version,
        });
        clearAdminDraft(`recipe:${submitted.id}`);
        dispatch({
          type: 'SAVE_SUCCESS',
          recipe: submitted,
          toastMessage: 'Đã gửi công thức vào hàng chờ duyệt.',
        });
        router.replace(`/admin/recipes/${encodeURIComponent(submitted.id)}?submitted=1`);
        return;
      }

      if (!currentRecipeId) {
        throw new Error('Missing recipe ID');
      }

      const needSaveBeforeAction = state.dirty || !options.submitForReview;
      if (needSaveBeforeAction) {
        saved = await updateAdminRecipe(currentRecipeId, payload);
        clearAdminDraft(draftKey);
        if (!options.submitForReview) {
          dispatch({
            type: 'SAVE_SUCCESS',
            recipe: saved,
            toastMessage:
              saved.status === 'approved'
                ? 'Đã lưu thay đổi công thức đang công khai.'
                : 'Đã lưu thay đổi.',
          });
          if (options.navigateToPreview) {
            router.push(`/admin/recipes/${encodeURIComponent(saved.id)}/preview`);
          }
          return;
        }
        // Đã lưu thành công (version mới) trước khi gửi duyệt, tránh gửi lại version cũ nếu bước status lỗi.
        dispatch({
          type: 'SAVE_SUCCESS',
          recipe: saved,
          toastMessage: 'Đã lưu thay đổi.',
        });
      } else {
        if (state.baseVersion === null) {
          throw new Error('Missing base version');
        }
        saved = {
          ...(initialRecipe as AdminRecipeDetail),
          id: currentRecipeId,
          version: state.baseVersion,
        };
      }

      const submitted = await transitionAdminRecipeStatus(currentRecipeId, {
        to: 'pending_review',
        version: saved.version,
      });
      clearAdminDraft(draftKey);
      dispatch({
        type: 'SAVE_SUCCESS',
        recipe: submitted,
        toastMessage: 'Đã gửi công thức vào hàng chờ duyệt.',
      });
    } catch (err) {
      await handleApiError(err, currentRecipeId);
    } finally {
      inFlightRef.current = false;
    }
  }

  function applyStatusTransitionSuccess(updated: AdminRecipeDetail, toastMessage: string) {
    if (state.dirty) {
      // Giữ nguyên các chỉnh sửa chưa lưu trên màn khi chỉ đổi trạng thái bản đã lưu.
      dispatch({
        type: 'STATUS_TRANSITION_KEEP_FORM',
        recipe: updated,
        toastMessage,
      });
    } else {
      clearAdminDraft(draftKey);
      dispatch({
        type: 'SAVE_SUCCESS',
        recipe: updated,
        toastMessage,
      });
    }
  }

  async function handleConfirmWithdraw(reason: string) {
    if (!state.recipeId || state.baseVersion === null || inFlightRef.current) return;
    inFlightRef.current = true;
    setWithdrawError(null);
    dispatch({ type: 'SUBMIT_START' });
    try {
      const updated = await transitionAdminRecipeStatus(state.recipeId, {
        to: 'withdrawn',
        version: state.baseVersion,
        reason: reason || undefined,
      });
      setWithdrawOpen(false);
      applyStatusTransitionSuccess(updated, 'Đã ghi nhận quyết định. Đã rút công khai công thức.');
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setWithdrawError('Phiên quản trị đã hết hạn. Đăng nhập lại rồi thử lại.');
        dispatch({
          type: 'SUBMIT_GENERIC_ERROR',
          message: 'Phiên quản trị đã hết hạn. Đăng nhập lại để tiếp tục.',
        });
      } else if (err instanceof AdminApiError && err.status === 409) {
        setWithdrawOpen(false);
        await handleApiError(err, state.recipeId);
      } else {
        const msg =
          err instanceof AdminApiError
            ? err.detail
            : 'Chưa rút công khai được. Vui lòng thử lại.';
        setWithdrawError(msg);
        dispatch({ type: 'SUBMIT_GENERIC_ERROR', message: msg });
      }
    } finally {
      inFlightRef.current = false;
    }
  }

  async function handleRestoreToDraft() {
    if (!state.recipeId || state.baseVersion === null || inFlightRef.current) return;
    inFlightRef.current = true;
    dispatch({ type: 'SUBMIT_START' });
    try {
      const updated = await transitionAdminRecipeStatus(state.recipeId, {
        to: 'draft',
        version: state.baseVersion,
      });
      applyStatusTransitionSuccess(
        updated,
        'Đã chuyển về Bản nháp. Công thức vẫn chưa công khai cho tới khi được gửi duyệt và duyệt lại.',
      );
    } catch (err) {
      await handleApiError(err, state.recipeId);
    } finally {
      inFlightRef.current = false;
    }
  }

  async function handleRetryFetchConflictLatest() {
    if (!state.recipeId || inFlightRef.current) return;
    inFlightRef.current = true;
    dispatch({ type: 'SUBMIT_START' });
    try {
      const latest = await getAdminRecipe(state.recipeId);
      dispatch({ type: 'SUBMIT_CONFLICT', serverRecipe: latest });
    } catch (err) {
      await handleApiError(err, state.recipeId);
    } finally {
      inFlightRef.current = false;
    }
  }

  async function handleConfirmLoadLatest() {
    if (!state.recipeId || inFlightRef.current) return;
    inFlightRef.current = true;
    dispatch({ type: 'SUBMIT_START' });
    try {
      const latest = state.conflictServerRecipe ?? (await getAdminRecipe(state.recipeId));
      clearAdminDraft(draftKey);
      dispatch({
        type: 'LOAD_SERVER_RECIPE',
        recipe: latest,
        toastMessage: `Đã tải bản mới nhất (phiên bản ${latest.version}).`,
      });
    } catch (err) {
      await handleApiError(err, state.recipeId);
    } finally {
      inFlightRef.current = false;
    }
  }

  function handleOpenPreview() {
    if (state.mode === 'create' || !state.recipeId) return;
    if (state.dirty) {
      setPreviewPromptOpen(true);
      return;
    }
    router.push(`/admin/recipes/${encodeURIComponent(state.recipeId)}/preview`);
  }

  const statusMeta = ADMIN_STATUS_META[state.status] ?? {
    label: state.status,
    badgeClass: 'bg-white',
  };
  const diffEntries = useMemo(() => {
    if (!state.conflictServerRecipe || !state.diffOpen) return [];
    return computeRecipeDiff(state.form, state.conflictServerRecipe, catalog);
  }, [state.conflictServerRecipe, state.diffOpen, state.form, catalog]);

  const activeToast = state.toast ?? (initialBannerToast ? { tone: 'success' as const, message: initialBannerToast } : null);
  const previewHref =
    state.mode === 'edit' && state.recipeId
      ? `/admin/recipes/${encodeURIComponent(state.recipeId)}/preview`
      : null;

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-5">
      {/* Thanh ngữ cảnh trên cùng */}
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href="/admin/recipes"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-nb border-3 border-ink bg-white px-4 py-2 font-mono text-sm font-bold text-ink no-underline shadow-nb-sm hover:bg-paper"
        >
          <span aria-hidden="true">←</span>
          <span>Công thức</span>
        </Link>

        <span
          className={`inline-flex items-center rounded-nb border-2 border-black px-3 py-1 font-mono text-xs font-bold text-black ${statusMeta.badgeClass}`}
        >
          {statusMeta.label}
        </span>

        {state.mode === 'edit' && state.recipeId && (
          <span className="font-mono text-xs break-all text-ink-muted">
            Mã: {state.recipeId} · Phiên bản {state.baseVersion ?? 0} ·{' '}
            {state.dirty
              ? 'Có thay đổi chưa lưu'
              : `Lưu lúc ${formatAdminDateTime(state.baseUpdatedAt)}`}
          </span>
        )}
        {state.mode === 'create' && (
          <span className="font-mono text-xs text-ink-muted">
            {state.dirty ? 'Đang soạn (chưa lưu)' : 'Chưa lưu'}
          </span>
        )}
      </div>

      {/* Tab Soạn thảo / Xem trước */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex min-h-11 items-center gap-1.5 rounded-nb border-3 border-ink bg-yellow px-4 py-2 font-mono text-sm font-bold text-ink shadow-nb-sm">
          <span aria-hidden="true">✓</span>
          <span>Soạn thảo</span>
        </span>
        {previewHref ? (
          <button
            type="button"
            onClick={handleOpenPreview}
            className="inline-flex min-h-11 cursor-pointer items-center rounded-nb border-3 border-ink bg-white px-4 py-2 font-mono text-sm font-bold text-ink shadow-nb-sm hover:bg-paper"
          >
            Xem trước
          </button>
        ) : (
          <span
            aria-disabled="true"
            className="inline-flex min-h-11 items-center rounded-nb border-2 border-ink/40 bg-disabled-bg px-4 py-2 font-mono text-sm font-bold text-ink-muted"
          >
            Xem trước (lưu nháp trước)
          </span>
        )}
      </div>

      <h1 className="!m-0 font-display text-xl leading-tight font-extrabold break-words text-ink md:text-2xl">
        {state.mode === 'create' ? 'Tạo công thức mới' : `Sửa: ${state.form.title || state.recipeId}`}
      </h1>

      {activeToast && <Toast tone={activeToast.tone} message={activeToast.message} />}

      {state.draftRestoredNotice && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-nb border-3 border-ink bg-paper px-3.5 py-2.5 text-sm text-ink shadow-nb-sm"
        >
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-mono text-xs font-bold text-ink"
          >
            i
          </span>
          <p className="!m-0 min-w-0 flex-1 break-words">
            Đã khôi phục nội dung đang soạn trước đó trên trình duyệt. Bấm Lưu để ghi lên máy chủ.
          </p>
        </div>
      )}

      {/* Banner xung đột 409 */}
      {state.conflictActive && (
        <Card
          role="alert"
          data-conflict-banner="true"
          className="flex flex-col gap-3 border-ink bg-yellow/35"
        >
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-2.5">
              <span
                aria-hidden="true"
                className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-mono text-xs font-bold text-ink"
              >
                !
              </span>
              <div className="min-w-0 flex-1">
                <p className="!m-0 font-bold text-ink">
                  Nội dung đã thay đổi. Hãy xem lại trước khi tiếp tục.
                </p>
                <p className="!m-0 mt-1 font-mono text-xs text-ink-muted">
                  {state.conflictServerRecipe
                    ? `Bạn đang sửa từ phiên bản ${state.baseVersion ?? '?'}, máy chủ hiện ở phiên bản ${state.conflictServerRecipe.version} (cập nhật ${formatAdminDateTime(state.conflictServerRecipe.updatedAt)}).`
                    : `Bạn đang sửa từ phiên bản ${state.baseVersion ?? '?'}. Không tải được chi tiết bản mới nhất từ máy chủ; bạn có thể thử tải lại để xem khác biệt hoặc tải bản mới.`}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {state.recipeId && (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={state.submitting}
                  onClick={() => dispatch({ type: 'SET_LOAD_NEW_CONFIRM', open: true })}
                  className="px-4 py-2 text-sm"
                >
                  Tải bản mới
                </Button>
              )}
              {state.conflictServerRecipe ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={state.submitting}
                  onClick={() => dispatch({ type: 'TOGGLE_DIFF' })}
                  className="px-4 py-2 text-sm"
                >
                  {state.diffOpen ? 'Ẩn khác biệt' : 'Xem khác biệt'}
                </Button>
              ) : (
                state.recipeId && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={state.submitting}
                    onClick={() => void handleRetryFetchConflictLatest()}
                    className="px-4 py-2 text-sm"
                  >
                    Thử tải lại bản mới
                  </Button>
                )
              )}
              <Button
                type="button"
                variant="secondary"
                disabled={state.submitting}
                onClick={() => dispatch({ type: 'KEEP_LOCAL_ON_CONFLICT' })}
                className="px-4 py-2 text-sm"
              >
                Giữ bản của tôi
              </Button>
            </div>
          </div>

          {state.loadNewConfirmOpen && (
            <div className="flex flex-col gap-2.5 rounded-nb border-3 border-red bg-error-bg p-3">
              <p className="!m-0 text-sm font-bold text-ink">
                Cảnh báo: Tải bản mới từ máy chủ
                {state.conflictServerRecipe
                  ? ` (phiên bản ${state.conflictServerRecipe.version})`
                  : ''}{' '}
                sẽ bỏ toàn bộ thay đổi chưa lưu bạn đang nhập trên màn. Tiếp tục?
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="danger"
                  disabled={state.submitting}
                  onClick={() => void handleConfirmLoadLatest()}
                  className="px-4 py-2 text-sm"
                >
                  Xác nhận tải bản mới
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={state.submitting}
                  onClick={() => dispatch({ type: 'SET_LOAD_NEW_CONFIRM', open: false })}
                  className="px-4 py-2 text-sm"
                >
                  Hủy
                </Button>
              </div>
            </div>
          )}

          {state.diffOpen && state.conflictServerRecipe && (
            <div className="flex flex-col gap-2 rounded-nb border-3 border-ink bg-white p-3.5">
              <p className="!m-0 font-display text-sm font-extrabold text-ink">
                So sánh khác biệt (Bản bạn đang sửa vs Máy chủ v{state.conflictServerRecipe.version})
              </p>
              <div className="divide-y-2 divide-ink/20">
                {diffEntries.map((entry) => (
                  <div key={entry.label} className="grid grid-cols-1 gap-2 py-2.5 md:grid-cols-2">
                    <div>
                      <div className="font-mono text-xs font-bold text-ink-muted">
                        {entry.label} (Bản của bạn)
                      </div>
                      <pre className="!m-0 mt-1 whitespace-pre-wrap font-body text-sm break-words text-ink">
                        {entry.yours}
                      </pre>
                    </div>
                    <div>
                      <div className="font-mono text-xs font-bold text-ink-muted">
                        {entry.label} (Máy chủ mới nhất)
                      </div>
                      <pre className="!m-0 mt-1 whitespace-pre-wrap font-body text-sm break-words text-ink">
                        {entry.server}
                      </pre>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Banner lỗi lưu (400 / 5xx / mạng) */}
      {state.submitError && (
        <div
          role="alert"
          data-save-error-banner="true"
          className="flex flex-col gap-3 rounded-nb border-3 border-red bg-error-bg px-4 py-3 text-sm text-ink shadow-nb-sm sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-2.5">
            <span
              aria-hidden="true"
              className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-red font-mono text-xs font-bold text-ink"
            >
              !
            </span>
            <div className="min-w-0 flex-1">
              <p className="!m-0 font-bold break-words text-ink">{state.submitError}</p>
              <p className="!m-0 mt-0.5 text-xs text-ink-muted">
                Chưa lưu được. Nội dung đang nhập được giữ lại để bạn thử lại.
              </p>
            </div>
          </div>

          <Button
            type="button"
            variant="secondary"
            disabled={state.submitting}
            onClick={() => void saveRecipe()}
            className="shrink-0 px-4 py-2 text-sm shadow-nb-sm"
          >
            Thử lại
          </Button>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void saveRecipe();
        }}
        noValidate
        className="grid grid-cols-1 items-start gap-6 lg:grid-cols-12"
      >
        {/* Cột biểu mẫu chính */}
        <div className="flex min-w-0 flex-col gap-5 lg:col-span-8">
          <Card className="flex flex-col gap-4">
            <h2 className="!m-0 font-display text-lg font-extrabold text-ink">
              Thông tin chung
            </h2>

            {state.mode === 'create' && (
              <div className="flex flex-col gap-1.5">
                <div className="flex flex-wrap items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Input
                      id="recipe-id"
                      name="id"
                      label="Mã công thức (slug) *"
                      placeholder="vi-du: canh-ca-chua-trung"
                      value={state.form.id}
                      onChange={(e) =>
                        dispatch({ type: 'SET_FIELD', field: 'id', value: e.target.value })
                      }
                      error={state.fieldErrors.id}
                      disabled={state.submitting}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={state.submitting || !state.form.title.trim()}
                    onClick={() => {
                      const suggested = slugifyRecipeTitle(state.form.title);
                      if (suggested) {
                        dispatch({ type: 'SET_FIELD', field: 'id', value: suggested });
                      }
                    }}
                    className="px-3.5 py-2.5 text-sm shadow-nb-sm"
                  >
                    Tạo mã từ tên
                  </Button>
                </div>
                <p className="!m-0 text-xs text-ink-muted">
                  3–64 ký tự thường a-z, 0-9 hoặc dấu gạch ngang (-). Không đổi được sau khi tạo.
                </p>
              </div>
            )}

            <Input
              id="recipe-title"
              name="title"
              label="Tên món *"
              placeholder="Ví dụ: Canh cà chua trứng"
              value={state.form.title}
              onChange={(e) =>
                dispatch({ type: 'SET_FIELD', field: 'title', value: e.target.value })
              }
              error={state.fieldErrors.title}
              disabled={state.submitting}
            />

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="recipe-language"
                  className="font-display text-sm leading-[normal] font-bold text-ink"
                >
                  Ngôn ngữ nội dung *
                </label>
                <select
                  id="recipe-language"
                  name="language"
                  value={state.form.language}
                  onChange={(e) =>
                    dispatch({
                      type: 'SET_FIELD',
                      field: 'language',
                      value: e.target.value === 'en' ? 'en' : 'vi',
                    })
                  }
                  disabled={state.submitting}
                  aria-invalid={state.fieldErrors.language ? true : undefined}
                  aria-describedby={state.fieldErrors.language ? 'recipe-language-error' : undefined}
                  className={[
                    'min-h-11 w-full rounded-nb border-3 bg-white px-3 py-2.5 text-base text-ink focus-visible:shadow-nb',
                    state.fieldErrors.language ? 'border-red' : 'border-ink',
                  ].join(' ')}
                >
                  <option value="vi">Tiếng Việt (vi)</option>
                  <option value="en">Tiếng Anh (en)</option>
                </select>
                {state.fieldErrors.language && (
                  <p
                    id="recipe-language-error"
                    className="!m-0 rounded-nb bg-error-bg px-2 py-0.5 text-sm text-ink"
                  >
                    ⚠ {state.fieldErrors.language}
                  </p>
                )}
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="recipe-cuisine"
                  className="font-display text-sm leading-[normal] font-bold text-ink"
                >
                  Nhóm ẩm thực *
                </label>
                <select
                  id="recipe-cuisine"
                  name="cuisineId"
                  value={state.form.cuisineId}
                  onChange={(e) =>
                    dispatch({ type: 'SET_FIELD', field: 'cuisineId', value: e.target.value })
                  }
                  disabled={state.submitting}
                  aria-invalid={state.fieldErrors.cuisineId ? true : undefined}
                  aria-describedby={state.fieldErrors.cuisineId ? 'recipe-cuisine-error' : undefined}
                  className={[
                    'min-h-11 w-full rounded-nb border-3 bg-white px-3 py-2.5 text-base text-ink focus-visible:shadow-nb',
                    state.fieldErrors.cuisineId ? 'border-red' : 'border-ink',
                  ].join(' ')}
                >
                  <option value="">— Chọn nhóm ẩm thực —</option>
                  {catalog.cuisines.map((c) => (
                    <option key={c.id} value={c.id}>
                      {pickLocalizedName(c, 'vi') ?? c.id}
                    </option>
                  ))}
                </select>
                {state.fieldErrors.cuisineId && (
                  <p
                    id="recipe-cuisine-error"
                    className="!m-0 rounded-nb bg-error-bg px-2 py-0.5 text-sm text-ink"
                  >
                    ⚠ {state.fieldErrors.cuisineId}
                  </p>
                )}
              </div>

              <Input
                id="recipe-servings"
                name="servings"
                type="text"
                inputMode="numeric"
                label="Khẩu phần *"
                placeholder="Ví dụ: 4"
                value={state.form.servings}
                onChange={(e) =>
                  dispatch({ type: 'SET_FIELD', field: 'servings', value: e.target.value })
                }
                error={state.fieldErrors.servings}
                disabled={state.submitting}
              />
            </div>
          </Card>

          <Card className="flex flex-col gap-4">
            <h2 className="!m-0 font-display text-lg font-extrabold text-ink">
              Nguồn &amp; ghi chú nội bộ
            </h2>

            {state.fieldErrors.source && (
              <p className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 text-sm text-ink">
                ⚠ {state.fieldErrors.source}
              </p>
            )}

            <Input
              id="recipe-source-title"
              name="source.title"
              label="Tên nguồn *"
              placeholder="Ví dụ: Vicky Pham — Tomato Egg Drop Soup"
              value={state.form.sourceTitle}
              onChange={(e) =>
                dispatch({ type: 'SET_FIELD', field: 'sourceTitle', value: e.target.value })
              }
              error={state.fieldErrors['source.title']}
              disabled={state.submitting}
            />

            <Input
              id="recipe-source-url"
              name="source.url"
              type="url"
              label="Liên kết nguồn (HTTPS) *"
              placeholder="https://example.com/cong-thuc"
              value={state.form.sourceUrl}
              onChange={(e) =>
                dispatch({ type: 'SET_FIELD', field: 'sourceUrl', value: e.target.value })
              }
              error={state.fieldErrors['source.url']}
              disabled={state.submitting}
            />

            <Input
              id="recipe-source-accessed"
              name="source.accessedOn"
              type="date"
              label="Ngày truy cập nguồn"
              value={state.form.sourceAccessedOn}
              onChange={(e) =>
                dispatch({
                  type: 'SET_FIELD',
                  field: 'sourceAccessedOn',
                  value: e.target.value,
                })
              }
              error={state.fieldErrors['source.accessedOn']}
              disabled={state.submitting}
            />

            <div className="flex flex-col gap-1">
              <label
                htmlFor="recipe-review-notes"
                className="font-display text-sm leading-[normal] font-bold text-ink"
              >
                Ghi chú duyệt / nội bộ (không công khai)
              </label>
              <textarea
                id="recipe-review-notes"
                name="reviewNotes"
                rows={3}
                value={state.form.reviewNotesText}
                onChange={(e) =>
                  dispatch({
                    type: 'SET_FIELD',
                    field: 'reviewNotesText',
                    value: e.target.value,
                  })
                }
                placeholder="Mỗi dòng một ghi chú. Phải xóa trống trước khi PO duyệt công khai."
                disabled={state.submitting}
                aria-invalid={state.fieldErrors.reviewNotes ? true : undefined}
                aria-describedby={
                  state.fieldErrors.reviewNotes ? 'recipe-review-notes-error' : undefined
                }
                className={[
                  'min-h-[84px] w-full rounded-nb border-3 bg-white px-3.5 py-2.5 text-base text-ink focus-visible:shadow-nb',
                  state.fieldErrors.reviewNotes ? 'border-red' : 'border-ink',
                ].join(' ')}
              />
              {state.fieldErrors.reviewNotes && (
                <p
                  id="recipe-review-notes-error"
                  className="!m-0 rounded-nb bg-error-bg px-2 py-0.5 text-sm text-ink"
                >
                  ⚠ {state.fieldErrors.reviewNotes}
                </p>
              )}
            </div>
          </Card>

          {/* Bảng dòng nguyên liệu */}
          <Card className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="!m-0 font-display text-lg font-extrabold text-ink">
                Nguyên liệu *
              </h2>
              <span className="font-mono text-xs text-ink-muted">
                {state.form.ingredients.length} dòng
              </span>
            </div>

            {state.fieldErrors.ingredients && (
              <p
                role="alert"
                className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 text-sm text-ink"
              >
                ⚠ {state.fieldErrors.ingredients}
              </p>
            )}

            <div className="flex flex-col gap-4">
              {state.form.ingredients.map((row, idx) => {
                const rowError = state.fieldErrors[`ingredients[${idx}]`];
                const ingError = state.fieldErrors[`ingredients[${idx}].ingredientId`];
                const amountError = state.fieldErrors[`ingredients[${idx}].amountText`];
                const unitError = state.fieldErrors[`ingredients[${idx}].unitId`];
                const roleError = state.fieldErrors[`ingredients[${idx}].role`];
                const optionalError = state.fieldErrors[`ingredients[${idx}].optional`];

                return (
                  <div
                    key={row.rowKey}
                    data-ingredient-row={idx}
                    className="flex flex-col gap-3 rounded-nb border-3 border-ink bg-paper p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-nb border-2 border-ink bg-yellow font-display text-sm font-extrabold text-ink">
                          {idx + 1}
                        </span>
                        <span className="font-display text-base font-bold break-words text-ink">
                          {row.ingredientName || 'Chưa chọn nguyên liệu'}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={`Đưa nguyên liệu ${idx + 1} lên`}
                          disabled={state.submitting || idx === 0}
                          onClick={() =>
                            dispatch({ type: 'MOVE_INGREDIENT', index: idx, direction: 'up' })
                          }
                          className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-nb border-2 border-ink bg-white px-2.5 font-mono text-sm font-bold text-ink disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          aria-label={`Đưa nguyên liệu ${idx + 1} xuống`}
                          disabled={
                            state.submitting || idx === state.form.ingredients.length - 1
                          }
                          onClick={() =>
                            dispatch({ type: 'MOVE_INGREDIENT', index: idx, direction: 'down' })
                          }
                          className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-nb border-2 border-ink bg-white px-2.5 font-mono text-sm font-bold text-ink disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          aria-label={`Xóa nguyên liệu ${idx + 1}`}
                          disabled={state.submitting}
                          onClick={() => dispatch({ type: 'REMOVE_INGREDIENT', index: idx })}
                          className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-2 border-ink bg-white px-3 font-mono text-xs font-bold text-ink hover:bg-error-bg disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
                        >
                          × Xóa
                        </button>
                      </div>
                    </div>

                    {rowError && (
                      <p className="!m-0 rounded-nb bg-error-bg px-2 py-0.5 text-sm text-ink">
                        ⚠ {rowError}
                      </p>
                    )}

                    <IngredientCombobox
                      locale="vi"
                      m={viMessages}
                      mode="catalog"
                      inputId={`ing-${idx}-combobox`}
                      label={`Chọn nguyên liệu #${idx + 1} *`}
                      placeholder="Gõ tên tiếng Việt, tiếng Anh hoặc tên khác…"
                      hint={null}
                      ingredients={catalog.ingredients}
                      selectedIds={EMPTY_SET}
                      offIds={EMPTY_SET}
                      error={ingError}
                      onSelect={(selected) =>
                        dispatch({
                          type: 'UPDATE_INGREDIENT',
                          index: idx,
                          patch: {
                            ingredientId: selected.id,
                            ingredientName:
                              pickLocalizedName(selected, 'vi') ?? selected.id,
                          },
                        })
                      }
                    />

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                      <div className="lg:col-span-4">
                        <Input
                          id={`ing-${idx}-amount`}
                          name={`ingredients[${idx}].amountText`}
                          label="Lượng *"
                          placeholder="Ví dụ: 3, 1–2, 1/2, vừa đủ"
                          value={row.amountText}
                          onChange={(e) =>
                            dispatch({
                              type: 'UPDATE_INGREDIENT',
                              index: idx,
                              patch: { amountText: e.target.value },
                            })
                          }
                          error={amountError}
                          disabled={state.submitting}
                        />
                      </div>

                      <div className="flex flex-col gap-1 lg:col-span-4">
                        <label
                          htmlFor={`ing-${idx}-unit`}
                          className="font-display text-sm leading-[normal] font-bold text-ink"
                        >
                          Đơn vị
                        </label>
                        <select
                          id={`ing-${idx}-unit`}
                          name={`ingredients[${idx}].unitId`}
                          value={row.unitId}
                          onChange={(e) =>
                            dispatch({
                              type: 'UPDATE_INGREDIENT',
                              index: idx,
                              patch: { unitId: e.target.value },
                            })
                          }
                          disabled={state.submitting}
                          aria-invalid={unitError ? true : undefined}
                          aria-describedby={unitError ? `ing-${idx}-unit-error` : undefined}
                          className={[
                            'min-h-11 w-full rounded-nb border-3 bg-white px-3 py-2.5 text-base text-ink focus-visible:shadow-nb',
                            unitError ? 'border-red' : 'border-ink',
                          ].join(' ')}
                        >
                          <option value="">Không có đơn vị</option>
                          {catalog.units.map((u) => (
                            <option key={u.id} value={u.id}>
                              {pickLocalizedName(u, 'vi') ?? u.id}
                            </option>
                          ))}
                        </select>
                        {unitError && (
                          <p
                            id={`ing-${idx}-unit-error`}
                            className="!m-0 rounded-nb bg-error-bg px-2 py-0.5 text-sm text-ink"
                          >
                            ⚠ {unitError}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-col gap-1 lg:col-span-4">
                        <label
                          htmlFor={`ing-${idx}-role`}
                          className="font-display text-sm leading-[normal] font-bold text-ink"
                        >
                          Vai trò *
                        </label>
                        <select
                          id={`ing-${idx}-role`}
                          name={`ingredients[${idx}].role`}
                          value={row.role}
                          onChange={(e) =>
                            dispatch({
                              type: 'UPDATE_INGREDIENT',
                              index: idx,
                              patch: {
                                role: e.target.value === 'secondary' ? 'secondary' : 'main',
                              },
                            })
                          }
                          disabled={state.submitting}
                          aria-invalid={roleError ? true : undefined}
                          aria-describedby={roleError ? `ing-${idx}-role-error` : undefined}
                          className={[
                            'min-h-11 w-full rounded-nb border-3 bg-white px-3 py-2.5 text-base text-ink focus-visible:shadow-nb',
                            roleError ? 'border-red' : 'border-ink',
                          ].join(' ')}
                        >
                          <option value="main">Chính</option>
                          <option value="secondary">Phụ</option>
                        </select>
                        {roleError && (
                          <p
                            id={`ing-${idx}-role-error`}
                            className="!m-0 rounded-nb bg-error-bg px-2 py-0.5 text-sm text-ink"
                          >
                            ⚠ {roleError}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      <label
                        htmlFor={`ing-${idx}-optional`}
                        className="inline-flex min-h-11 w-fit cursor-pointer items-center gap-2.5 font-body text-sm font-bold text-ink"
                      >
                        <input
                          id={`ing-${idx}-optional`}
                          name={`ingredients[${idx}].optional`}
                          type="checkbox"
                          checked={row.optional}
                          onChange={(e) =>
                            dispatch({
                              type: 'UPDATE_INGREDIENT',
                              index: idx,
                              patch: { optional: e.target.checked },
                            })
                          }
                          disabled={state.submitting}
                          className="size-6 cursor-pointer rounded-nb border-2 border-ink accent-yellow"
                        />
                        <span>Tùy chọn (không bắt buộc có trong bếp khi đối chiếu)</span>
                      </label>
                      {optionalError && (
                        <p className="!m-0 rounded-nb bg-error-bg px-2 py-0.5 text-sm text-ink">
                          ⚠ {optionalError}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div>
              <Button
                type="button"
                variant="secondary"
                disabled={state.submitting}
                onClick={() =>
                  dispatch({ type: 'ADD_INGREDIENT', rowKey: nextFormRowKey('ing') })
                }
              >
                + Thêm nguyên liệu
              </Button>
            </div>
          </Card>

          {/* Danh sách bước */}
          <Card className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="!m-0 font-display text-lg font-extrabold text-ink">
                Các bước nấu *
              </h2>
              <span className="font-mono text-xs text-ink-muted">
                {state.form.steps.length} bước
              </span>
            </div>

            {state.fieldErrors.steps && (
              <p
                role="alert"
                className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 text-sm text-ink"
              >
                ⚠ {state.fieldErrors.steps}
              </p>
            )}

            <div className="flex flex-col gap-3">
              {state.form.steps.map((step, idx) => {
                const stepError = state.fieldErrors[`steps[${idx}]`];
                return (
                  <div
                    key={step.rowKey}
                    data-step-row={idx}
                    className="flex flex-col gap-2 rounded-nb border-2 border-ink bg-paper p-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor={`step-${idx}-content`}
                        className="inline-flex items-center gap-2 font-display text-sm font-extrabold text-ink"
                      >
                        <span className="grid size-8 place-items-center rounded-nb border-2 border-ink bg-yellow font-display text-sm font-extrabold text-ink">
                          {idx + 1}
                        </span>
                        <span>Bước {idx + 1} *</span>
                      </label>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={`Đưa bước ${idx + 1} lên`}
                          disabled={state.submitting || idx === 0}
                          onClick={() =>
                            dispatch({ type: 'MOVE_STEP', index: idx, direction: 'up' })
                          }
                          className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-nb border-2 border-ink bg-white px-2.5 font-mono text-sm font-bold text-ink disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
                        >
                          ↑
                        </button>
                        <button
                          type="button"
                          aria-label={`Đưa bước ${idx + 1} xuống`}
                          disabled={state.submitting || idx === state.form.steps.length - 1}
                          onClick={() =>
                            dispatch({ type: 'MOVE_STEP', index: idx, direction: 'down' })
                          }
                          className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-nb border-2 border-ink bg-white px-2.5 font-mono text-sm font-bold text-ink disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
                        >
                          ↓
                        </button>
                        <button
                          type="button"
                          aria-label={`Xóa bước ${idx + 1}`}
                          disabled={state.submitting}
                          onClick={() => dispatch({ type: 'REMOVE_STEP', index: idx })}
                          className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-2 border-ink bg-white px-3 font-mono text-xs font-bold text-ink hover:bg-error-bg disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
                        >
                          × Xóa
                        </button>
                      </div>
                    </div>

                    <textarea
                      id={`step-${idx}-content`}
                      name={`steps[${idx}]`}
                      rows={2}
                      value={step.content}
                      onChange={(e) =>
                        dispatch({
                          type: 'UPDATE_STEP',
                          index: idx,
                          content: e.target.value,
                        })
                      }
                      placeholder={`Nhập hướng dẫn bước ${idx + 1}…`}
                      disabled={state.submitting}
                      aria-invalid={stepError ? true : undefined}
                      aria-describedby={stepError ? `step-${idx}-error` : undefined}
                      className={[
                        'min-h-[72px] w-full rounded-nb border-3 bg-white px-3.5 py-2.5 text-base text-ink focus-visible:shadow-nb',
                        stepError ? 'border-red' : 'border-ink',
                      ].join(' ')}
                    />

                    {stepError && (
                      <p
                        id={`step-${idx}-error`}
                        className="!m-0 rounded-nb bg-error-bg px-2 py-0.5 text-sm text-ink"
                      >
                        ⚠ {stepError}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>

            <div>
              <Button
                type="button"
                variant="secondary"
                disabled={state.submitting}
                onClick={() => dispatch({ type: 'ADD_STEP', rowKey: nextFormRowKey('step') })}
              >
                + Thêm bước
              </Button>
            </div>
          </Card>
        </div>

        {/* Cột Xuất bản & Thao tác trạng thái */}
        <div className="lg:sticky lg:top-24 lg:col-span-4">
          <Card className="flex flex-col gap-4">
            <h2 className="!m-0 font-display text-lg font-extrabold text-ink">Xuất bản</h2>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-nb border-2 border-ink bg-paper px-3 py-2.5">
              <span className="font-display text-sm font-bold text-ink">Trạng thái hiện tại</span>
              <span
                className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-0.5 font-mono text-xs font-bold text-black ${statusMeta.badgeClass}`}
              >
                {statusMeta.label}
              </span>
            </div>

            {state.status === 'draft' && (
              <>
                <Button
                  type="button"
                  disabled={state.submitting}
                  aria-busy={state.submitting || undefined}
                  onClick={() => void saveRecipe({ submitForReview: true })}
                  className="w-full enabled:!bg-orange"
                >
                  {state.submitting ? 'Đang xử lý…' : 'Gửi duyệt'}
                </Button>
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={state.submitting}
                  aria-busy={state.submitting || undefined}
                  className="w-full"
                >
                  {state.submitting ? 'Đang lưu…' : 'Lưu nháp'}
                </Button>
              </>
            )}

            {state.status === 'pending_review' && (
              <>
                {state.recipeId && (
                  <Link
                    href={`/admin/review/${encodeURIComponent(state.recipeId)}`}
                    className="inline-flex min-h-11 w-full items-center justify-center rounded-nb border-3 border-black bg-orange px-6 py-3 font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black no-underline shadow-nb hover:shadow-nb-hover"
                  >
                    Mở màn duyệt →
                  </Link>
                )}
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={state.submitting}
                  aria-busy={state.submitting || undefined}
                  className="w-full"
                >
                  {state.submitting ? 'Đang lưu…' : 'Lưu thay đổi'}
                </Button>
              </>
            )}

            {state.status === 'rejected' && (
              <>
                <Button
                  type="button"
                  disabled={state.submitting}
                  aria-busy={state.submitting || undefined}
                  onClick={() => void handleRestoreToDraft()}
                  className="w-full enabled:!bg-orange"
                >
                  {state.submitting ? 'Đang chuyển…' : 'Chuyển về bản nháp'}
                </Button>
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={state.submitting}
                  aria-busy={state.submitting || undefined}
                  className="w-full"
                >
                  {state.submitting ? 'Đang lưu…' : 'Lưu thay đổi'}
                </Button>
              </>
            )}

            {state.status === 'approved' && (
              <>
                <Button
                  type="submit"
                  variant="primary"
                  disabled={state.submitting}
                  aria-busy={state.submitting || undefined}
                  className="w-full"
                >
                  {state.submitting ? 'Đang lưu…' : 'Lưu thay đổi'}
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  disabled={state.submitting}
                  onClick={() => {
                    setWithdrawError(null);
                    setWithdrawOpen(true);
                  }}
                  className="w-full"
                >
                  Rút công khai
                </Button>
              </>
            )}

            {state.status === 'withdrawn' && (
              <>
                <Button
                  type="button"
                  disabled={state.submitting}
                  aria-busy={state.submitting || undefined}
                  onClick={() => void handleRestoreToDraft()}
                  className="w-full enabled:!bg-orange"
                >
                  {state.submitting ? 'Đang khôi phục…' : 'Khôi phục về nháp'}
                </Button>
                <Button
                  type="submit"
                  variant="secondary"
                  disabled={state.submitting}
                  aria-busy={state.submitting || undefined}
                  className="w-full"
                >
                  {state.submitting ? 'Đang lưu…' : 'Lưu thay đổi'}
                </Button>
              </>
            )}

            {previewHref && (
              <Button
                type="button"
                variant="secondary"
                disabled={state.submitting}
                onClick={handleOpenPreview}
                className="w-full"
              >
                Xem trước
              </Button>
            )}

            <p className="!m-0 text-xs leading-normal text-ink-muted">
              {state.status === 'approved'
                ? 'Chỉnh sửa trên công thức đã công bố sẽ cập nhật trực tiếp bản công khai sau khi lưu. Rút công khai sẽ ẩn ngay khỏi trang tìm kiếm và chi tiết công khai.'
                : state.status === 'pending_review'
                  ? 'Công thức đang chờ PO duyệt. Mở màn duyệt để Chấp nhận và xuất bản hoặc Từ chối kèm lý do.'
                  : state.status === 'rejected'
                    ? 'Công thức đã bị từ chối. Chuyển về Bản nháp để chỉnh sửa rồi gửi duyệt lại.'
                    : state.status === 'withdrawn'
                      ? 'Công thức đã rút chỉ khôi phục được về Bản nháp, sau đó phải gửi duyệt và duyệt lại mới công khai.'
                      : 'Công thức ở Bản nháp chưa hiển thị công khai. Bấm Gửi duyệt để đưa vào hàng chờ duyệt.'}
            </p>
          </Card>
        </div>
      </form>

      <AdminWithdrawModal
        open={withdrawOpen}
        recipeTitle={state.form.title || state.recipeId || ''}
        submitting={state.submitting}
        errorMessage={withdrawError}
        hasUnsavedEdits={state.dirty}
        onConfirm={handleConfirmWithdraw}
        onCancel={() => {
          setWithdrawError(null);
          setWithdrawOpen(false);
        }}
      />

      <AdminModal
        open={previewPromptOpen}
        titleId="admin-preview-unsaved-title"
        title="Xem trước bản đã lưu?"
        onClose={() => setPreviewPromptOpen(false)}
        initialFocusId="admin-preview-save-btn"
      >
        <p className="!m-0 text-sm leading-normal text-ink">
          Bạn đang có thay đổi chưa lưu trên biểu mẫu. Trang xem trước chỉ hiển thị dữ liệu đã lưu trên máy chủ.
        </p>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
          <Button
            id="admin-preview-save-btn"
            type="button"
            variant="primary"
            disabled={state.submitting}
            onClick={() => {
              setPreviewPromptOpen(false);
              void saveRecipe({ navigateToPreview: true });
            }}
          >
            Lưu thay đổi &amp; xem trước
          </Button>
          {previewHref && (
            <Button
              type="button"
              variant="secondary"
              disabled={state.submitting}
              onClick={() => {
                setPreviewPromptOpen(false);
                router.push(previewHref);
              }}
            >
              Xem bản đã lưu
            </Button>
          )}
          <Button
            type="button"
            variant="secondary"
            onClick={() => setPreviewPromptOpen(false)}
          >
            Ở lại soạn
          </Button>
        </div>
      </AdminModal>
    </div>
  );
}
