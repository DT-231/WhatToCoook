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
import { formatMessage, getAdminMessages } from '@/lib/i18n';
import { pickLocalizedName, sortByPosition } from '@/lib/recipe/detail';

const MAX_REASON_LENGTH = 1000;

export function AdminReviewDetailClient({
  initialRecipe,
}: {
  initialRecipe: AdminRecipeDetail;
}) {
  const router = useRouter();
  const adm = getAdminMessages();
  const rv = adm.review;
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
        message: formatMessage(rv.loadedLatestToast, { version: latest.version }),
      });
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) return;
      setErrorMessage(
        err instanceof AdminApiError
          ? err.detail
          : rv.reloadLatestError,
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
      setErrorMessage(rv.reasonRequired);
      return;
    }
    if ([...trimmedReason].length > MAX_REASON_LENGTH) {
      setErrorMessage(formatMessage(rv.reasonTooLong, { max: MAX_REASON_LENGTH }));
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
            ? rv.approveSuccess
            : rv.rejectSuccess,
      });
      router.refresh();
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.status === 401) {
          setErrorMessage(adm.common.sessionExpiredModalRetry);
        } else if (err.status === 409) {
          setConflictActive(true);
          setErrorMessage(
            err.detail || rv.conflictDefault,
          );
        } else if (err.status === 400 && err.errors.length > 0) {
          setErrorMessage(err.errors.map((item) => item.message).join(' '));
        } else {
          setErrorMessage(err.detail || rv.decideErrorFallback);
        }
      } else {
        setErrorMessage(adm.common.connectionFailed);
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
          {rv.backToQueue}
        </Link>

        <span
          className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-1 font-mono text-xs font-bold text-black ${statusMeta.badgeClass}`}
        >
          {statusMeta.label}
        </span>

        <span className="font-mono text-xs break-words text-ink-muted">
          {formatMessage(rv.metaLine, {
            id: recipe.id,
            updatedAt: formatAdminDateTime(recipe.updatedAt),
            version: recipe.version,
          })}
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
              {rv.checksHeading}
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
              {rv.contentPreviewHeading}
            </h2>

            <p className="!m-0 font-mono text-xs font-bold text-ink-muted uppercase">
              {formatMessage(rv.ingredientsHeading, { count: orderedIngredients.length })}
            </p>

            <div className="flex flex-wrap gap-2">
              {orderedIngredients.map((line) => {
                const ingName = pickLocalizedName(line.ingredient, 'vi') ?? line.ingredient.id;
                const unitLabel = line.unit ? pickLocalizedName(line.unit, 'vi') : null;
                const amount = [line.amountText.trim(), unitLabel].filter(Boolean).join(' ');
                const isMain = line.role === 'main';
                const suffix = [
                  line.optional ? rv.optionalTag : null,
                  isMain ? rv.roleMainUpper : rv.roleSecondaryLower,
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
              {formatMessage(rv.stepsHeading, { count: orderedSteps.length })}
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
                {rv.openPublicPreview}
              </Link>
              <Link
                href={`/admin/recipes/${encodeURIComponent(recipe.id)}`}
                className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-3.5 py-1.5 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
              >
                {rv.editRecipe}
              </Link>
            </div>
          </Card>
        </div>

        {/* Cột phải: Khối Quyết định (Figma 35:166, 380px desktop) */}
        <div className="w-full lg:sticky lg:top-24 lg:w-[380px] lg:shrink-0">
          <Card className="flex flex-col gap-3.5 p-5 shadow-nb-lg">
            <h2 className="!m-0 font-display text-lg font-bold text-black">{rv.decisionHeading}</h2>

            {!isPending ? (
              <div className="flex flex-col gap-3">
                <div className="rounded-nb border-2 border-black bg-paper px-3 py-2.5 text-sm text-ink">
                  {formatMessage(rv.notPendingNotice, { status: statusMeta.label })}
                </div>
                <Link
                  href="/admin/review"
                  className="inline-flex min-h-11 w-full items-center justify-center rounded-nb border-3 border-black bg-orange px-4 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb"
                >
                  {rv.backToQueueLong}
                </Link>
                <Link
                  href={`/admin/recipes/${encodeURIComponent(recipe.id)}`}
                  className="inline-flex min-h-11 w-full items-center justify-center rounded-nb border-3 border-black bg-white px-4 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
                >
                  {rv.openRecipePage}
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-3.5">
                <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                  <legend className="sr-only">{rv.decisionLegend}</legend>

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
                    <span>{rv.approveOption}</span>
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
                    <span>{rv.rejectOption}</span>
                  </label>
                </fieldset>

                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="review-decision-reason"
                    className="font-mono text-xs font-bold text-ink-muted uppercase"
                  >
                    {decision === 'reject'
                      ? rv.reasonLabelReject
                      : rv.reasonLabelApprove}
                  </label>
                  <textarea
                    id="review-decision-reason"
                    rows={3}
                    value={reason}
                    onChange={(e) => {
                      setReason(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    placeholder={rv.reasonPlaceholder}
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
                          {reloading ? adm.common.reloadingLatest : adm.common.reloadLatest}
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
                  {submitting ? adm.recipeForm.submitting : rv.confirmDecision}
                </Button>

                <Link
                  href="/admin/review"
                  className="inline-flex min-h-11 w-full items-center justify-center rounded-nb border-3 border-black bg-white px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
                >
                  {rv.backToQueueButton}
                </Link>

                <p className="!m-0 text-xs leading-normal text-ink-muted">
                  {rv.auditFootnote}
                </p>
              </form>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
