'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { MemberStatusBanner } from '@/components/member/MemberUiParts';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Modal } from '@/components/ui/Modal';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import { MemberApiError } from '@/lib/member/client';
import type { MemberProfile } from '@/lib/member/types';
import { getMemberPost } from '@/lib/posts/client';
import type { MemberPostDto } from '@/lib/posts/types';
import {
  formatServingsLabel,
  pickLocalizedName,
  resolveRecipeContentLocale,
  sortByPosition,
} from '@/lib/recipe/detail';
import {
  codePointLength,
  formatSuggestionRelativeTime,
  validDecisionNote,
  type SuggestionStatus,
} from '@/lib/suggestions/client';
import {
  MAX_QUANTITY_DECISION_NOTE_LENGTH,
  decideIncomingQuantitySuggestion,
  extractCurrentDecision,
  formatQuantityValue,
  getIncomingQuantitySuggestionDetail,
  mapQuantityFieldError,
  pickQuantityRefName,
  type IncomingQuantitySuggestionDetail,
} from '@/lib/suggestions/quantity';

type Props = {
  locale: Locale;
  m: Messages;
  member: MemberProfile | null;
  id: string;
};

function isMatchingRecipeOverview(
  post: MemberPostDto | null,
  detail: IncomingQuantitySuggestionDetail,
): boolean {
  if (!post || post.status === 'hidden' || !post.recipe || detail.postHidden) {
    return false;
  }
  const line = post.recipe.ingredients.find((row) => row.position === detail.linePosition);
  if (!line) return false;
  if (!detail.current) return false;
  return (
    line.ingredient.id === detail.current.ingredient.id &&
    line.amountText === detail.current.amountText &&
    (line.unit?.id ?? null) === (detail.current.unit?.id ?? null) &&
    post.recipe.servings === detail.current.servings
  );
}

export function IncomingQuantitySuggestionDetailClient({ locale, m, member, id }: Props) {
  const qs = m.quantitySuggestions;
  const cs = m.catalogSuggestions;
  const uid = useId();
  const nextPath = `/${locale}/suggestions/incoming/${encodeURIComponent(id)}`;
  const loginHref = `/${locale}/login?next=${encodeURIComponent(nextPath)}`;
  const validId = /^[1-9]\d{0,18}$/.test(id);

  const [detail, setDetail] = useState<IncomingQuantitySuggestionDetail | null>(null);
  const [postContext, setPostContext] = useState<MemberPostDto | null>(null);
  const [loading, setLoading] = useState(Boolean(member && validId));
  const [notFound, setNotFound] = useState(!validId);
  const [loadError, setLoadError] = useState<string>('');
  const [loginRequired, setLoginRequired] = useState(false);

  const [decisionAlert, setDecisionAlert] = useState<{ seq: number; message: string } | null>(null);
  const [statusNotice, setStatusNotice] = useState<{ seq: number; message: string } | null>(null);
  const [reloadRequired, setReloadRequired] = useState(false);
  const [modal, setModal] = useState<'accept' | 'reject' | null>(null);
  const [rejectNote, setRejectNote] = useState('');
  const [rejectNoteError, setRejectNoteError] = useState<string | undefined>();
  const [pending, setPending] = useState(false);
  const [nowMs, setNowMs] = useState<number | null>(null);

  const busyRef = useRef(false);
  const noticeRef = useRef<HTMLDivElement>(null);
  const focusNoticeRef = useRef(false);
  const alertRef = useRef<HTMLDivElement>(null);
  const focusAlertRef = useRef(false);
  const alertSeqRef = useRef(0);
  const notFoundRef = useRef<HTMLDivElement>(null);
  const focusNotFoundRef = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => setNowMs(Date.now()), 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (focusNoticeRef.current && statusNotice) {
      focusNoticeRef.current = false;
      noticeRef.current?.focus();
    }
  }, [statusNotice]);

  useEffect(() => {
    if (focusAlertRef.current && decisionAlert) {
      focusAlertRef.current = false;
      alertRef.current?.focus();
    }
  }, [decisionAlert]);

  useEffect(() => {
    if (focusNotFoundRef.current && !loading && notFound) {
      focusNotFoundRef.current = false;
      notFoundRef.current?.focus();
    }
  }, [loading, notFound]);

  function showDecisionAlert(message: string) {
    focusAlertRef.current = true;
    alertSeqRef.current += 1;
    setDecisionAlert({ seq: alertSeqRef.current, message });
  }

  const loadPostContext = useCallback(
    async (loaded: IncomingQuantitySuggestionDetail, signal?: AbortSignal) => {
      if (loaded.postHidden) {
        setPostContext(null);
        return;
      }
      try {
        const post = await getMemberPost(loaded.postId, locale);
        if (!signal?.aborted) {
          setPostContext(post);
        }
      } catch {
        // Phần phụ: tải lỗi -> ẩn toàn cảnh công thức, vẫn quyết định được.
        if (!signal?.aborted) setPostContext(null);
      }
    },
    [locale],
  );

  const loadDetail = useCallback(
    async (signal?: AbortSignal) => {
      if (!member || !validId) return;
      setLoading(true);
      setLoadError('');
      setNotFound(false);
      setLoginRequired(false);

      try {
        const res = await getIncomingQuantitySuggestionDetail(id, locale, signal);
        if (signal?.aborted) return;
        setDetail(res);
        setReloadRequired(false);
        void loadPostContext(res, signal);
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof MemberApiError) {
          if (err.status === 404) {
            setDetail(null);
            setReloadRequired(false);
            setNotFound(true);
            return;
          }
          if (err.status === 401) {
            setLoginRequired(true);
            setLoadError(qs.errors.unauthorized);
            return;
          }
        }
        setLoadError(qs.detail.loadError);
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [member, validId, id, locale, loadPostContext, qs.errors.unauthorized, qs.detail.loadError],
  );

  useEffect(() => {
    if (!member || !validId) return;
    const abort = new AbortController();
    const timer = setTimeout(() => void loadDetail(abort.signal), 0);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [member, validId, loadDetail]);

  if (!member) {
    return (
      <section className="mx-auto flex w-full max-w-[880px] flex-col gap-6">
        <div className="flex flex-col gap-1.5">
          <h1 className="!m-0 font-display text-[26px] leading-tight font-extrabold text-black md:text-[34px]">
            {formatMessage(qs.detail.heading, { id })}
          </h1>
        </div>
        <Card className="flex flex-col gap-4 shadow-nb-lg" data-testid="incoming-detail-guest-card">
          <h2 className="!m-0 font-display text-xl font-bold text-black">
            {qs.incoming.guestTitle}
          </h2>
          <p className="!m-0 text-base text-ink-muted">{qs.incoming.guestHint}</p>
          <div>
            <Link
              href={loginHref}
              data-testid="incoming-detail-guest-login"
              className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-orange px-6 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb"
            >
              {cs.guestSignIn}
            </Link>
          </div>
        </Card>
      </section>
    );
  }

  async function confirmDecision() {
    if (busyRef.current || !detail || !modal || reloadRequired || loadError) return;
    if (modal === 'reject' && !validDecisionNote(rejectNote, false)) {
      setRejectNoteError(qs.detail.rejectNoteInvalid);
      return;
    }

    busyRef.current = true;
    setPending(true);
    setDecisionAlert(null);
    setRejectNoteError(undefined);

    try {
      const result = await decideIncomingQuantitySuggestion(
        id,
        modal === 'accept'
          ? { decision: 'accept' }
          : rejectNote.trim().length > 0
            ? { decision: 'reject', note: rejectNote.trim() }
            : { decision: 'reject' },
        locale,
      );
      setModal(null);
      setRejectNote('');
      setDetail((prev) =>
        prev
          ? {
              ...prev,
              status: result.status,
              decisionNote: result.decisionNote,
              resolvedAt: result.resolvedAt,
            }
          : prev,
      );
      focusNoticeRef.current = true;
      setStatusNotice((prev) => ({
        seq: (prev?.seq ?? 0) + 1,
        message:
          result.status === 'accepted' ? qs.detail.acceptedSuccess : qs.detail.rejectedSuccess,
      }));
      await loadDetail();
    } catch (err) {
      if (err instanceof MemberApiError) {
        if (err.status === 401) {
          setModal(null);
          setLoginRequired(true);
          showDecisionAlert(qs.errors.unauthorized);
        } else if (err.status === 404) {
          setModal(null);
          setDetail(null);
          focusNotFoundRef.current = true;
          setNotFound(true);
        } else if (err.status === 409 && err.code === 'STALE') {
          setModal(null);
          setReloadRequired(true);
          showDecisionAlert(qs.detail.staleError);
          await loadDetail();
        } else if (err.status === 409 && err.code === 'ALREADY_DECIDED') {
          setModal(null);
          setReloadRequired(true);
          const currentDec = extractCurrentDecision(err.rawPayload);
          const rawSt = currentDec?.status;
          const statusLabel =
            rawSt === 'open' || rawSt === 'accepted' || rawSt === 'rejected' || rawSt === 'obsolete'
              ? qs.incoming.statuses[rawSt as SuggestionStatus]
              : String(rawSt ?? '');
          showDecisionAlert(formatMessage(qs.detail.alreadyDecidedError, { status: statusLabel }));
          await loadDetail();
        } else if (err.status === 409 && err.code === 'POST_HIDDEN') {
          setModal(null);
          setReloadRequired(true);
          showDecisionAlert(qs.detail.postHiddenError);
          await loadDetail();
        } else if (err.status === 400) {
          if (modal === 'reject') {
            const noteErr = err.errors.find((fe) => fe.field === 'note');
            if (noteErr) {
              setRejectNoteError(mapQuantityFieldError(noteErr, m));
            } else if (err.errors[0]) {
              setModal(null);
              showDecisionAlert(mapQuantityFieldError(err.errors[0], m));
            } else {
              setRejectNoteError(qs.detail.rejectNoteInvalid);
            }
          } else {
            setModal(null);
            showDecisionAlert(
              err.errors[0] ? mapQuantityFieldError(err.errors[0], m) : qs.detail.decideFailed,
            );
          }
        } else {
          setModal(null);
          showDecisionAlert(qs.detail.decideFailed);
        }
      } else {
        setModal(null);
        showDecisionAlert(qs.detail.decideFailed);
      }
    } finally {
      busyRef.current = false;
      setPending(false);
    }
  }

  const ingredientName = detail
    ? pickQuantityRefName(detail.ingredient, locale) ?? detail.ingredient.id
    : '';
  const isOpenWithCurrent = Boolean(detail && detail.status === 'open' && detail.current !== null);
  const beforeSource = detail
    ? isOpenWithCurrent
      ? detail.current!
      : detail.base
    : null;
  const beforeLabel = beforeSource
    ? formatQuantityValue(beforeSource.amountText, beforeSource.unit, locale, qs.modal.noUnitOption)
    : '';
  const afterLabel = detail
    ? formatQuantityValue(
        detail.proposed.amountText,
        detail.proposed.unit,
        locale,
        qs.modal.noUnitOption,
      )
    : '';
  const beforeHeading = detail
    ? detail.status === 'open'
      ? detail.current !== null
        ? qs.detail.beforeCurrentLabel
        : detail.postHidden
          ? qs.detail.beforeBaseLabel
          : qs.detail.beforeUnavailableLabel
      : qs.detail.beforeBaseLabel
    : '';

  const contentLocale: Locale = postContext?.recipe
    ? resolveRecipeContentLocale(postContext.recipe.language, locale)
    : locale;

  const staleReloadBlocked = reloadRequired || Boolean(loadError);
  const canDecide = Boolean(detail && detail.status === 'open' && !staleReloadBlocked);
  const canAccept = Boolean(canDecide && detail!.applicable && !detail!.postHidden);
  const canReject = canDecide;
  const showOverview = Boolean(detail && isMatchingRecipeOverview(postContext, detail));

  return (
    <section className="mx-auto flex w-full max-w-[960px] min-w-0 flex-col gap-5 wrap-anywhere">
      <div>
        <Link
          href={`/${locale}/suggestions/incoming`}
          className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-white px-4 py-2 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
        >
          {qs.detail.backToIncoming}
        </Link>
      </div>

      <h1 className="!m-0 font-display text-[26px] leading-tight font-extrabold text-black md:text-[34px]">
        {formatMessage(qs.detail.heading, { id })}
      </h1>

      <div
        ref={noticeRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        data-testid="incoming-decision-status"
        className={statusNotice ? 'focus:outline-none' : 'sr-only'}
      >
        {statusNotice && (
          <MemberStatusBanner key={statusNotice.seq} tone="success" message={statusNotice.message} />
        )}
      </div>

      {decisionAlert && (
        <div
          ref={alertRef}
          tabIndex={-1}
          role="alert"
          data-testid="incoming-decision-alert"
          className="flex flex-col gap-2 rounded-nb border-3 border-red bg-error-bg p-3.5 text-sm text-ink wrap-anywhere focus:outline-none"
        >
          <p className="!m-0 font-bold">⚠ {decisionAlert.message}</p>
          {loginRequired && (
            <Link
              href={loginHref}
              className="inline-flex min-h-11 items-center font-mono text-xs font-bold text-black underline"
            >
              {qs.errors.loginLink}
            </Link>
          )}
        </div>
      )}

      {loading && (
        <Card aria-busy="true" className="flex flex-col gap-3 p-5">
          <p className="!m-0 font-mono text-sm text-ink-muted">{qs.detail.loading}</p>
          <div className="h-32 rounded-nb border-2 border-ink/30 bg-paper motion-safe:animate-pulse" />
        </Card>
      )}

      {!loading && notFound && (
        <div
          ref={notFoundRef}
          tabIndex={-1}
          data-testid="incoming-detail-not-found"
          className="focus:outline-none"
        >
          <Card className="flex flex-col gap-3 p-5 shadow-nb">
            <p className="!m-0 font-display text-lg font-bold text-black">{qs.detail.notFound}</p>
            <div>
              <Link
                href={`/${locale}/suggestions/incoming`}
                className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-orange px-4 py-2 font-mono text-xs font-bold text-black no-underline shadow-nb-sm"
              >
                {qs.detail.backToIncoming}
              </Link>
            </div>
          </Card>
        </div>
      )}

      {!loading && loadError && (
        <div
          role="alert"
          data-testid="incoming-detail-load-error"
          className="flex flex-col gap-2 rounded-nb border-3 border-red bg-error-bg p-4 text-sm text-ink wrap-anywhere"
        >
          <p className="!m-0 font-bold">⚠ {loadError}</p>
          <div className="flex flex-wrap items-center gap-3">
            {loginRequired && (
              <Link
                href={loginHref}
                className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-white px-3 py-2 font-mono text-xs font-bold text-black underline"
              >
                {qs.errors.loginLink}
              </Link>
            )}
            <Button type="button" variant="secondary" onClick={() => void loadDetail()}>
              {m.common.retry}
            </Button>
          </div>
        </div>
      )}

      {detail && (
        <>
          <Card className="flex min-w-0 flex-col gap-3 p-5 shadow-nb">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center rounded-nb border-2 border-black bg-yellow px-2.5 py-0.5 font-mono text-xs font-bold text-black">
                  {cs.list.statuses[detail.status]}
                </span>
                <span className="inline-flex items-center rounded-nb border-2 border-black bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-black">
                  {formatServingsLabel(beforeSource?.servings ?? detail.base.servings, m)}
                </span>
              </div>
              <time dateTime={detail.createdAt} className="font-mono text-xs text-ink-muted">
                {formatSuggestionRelativeTime(detail.createdAt, locale, nowMs)}
              </time>
            </div>

            {detail.postHidden ? (
              <p
                data-testid="incoming-detail-post-hidden"
                className="!m-0 inline-block self-start rounded-nb border-2 border-red bg-error-bg px-3 py-1 font-mono text-xs font-bold text-ink"
              >
                {qs.incoming.postHidden}
              </p>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="!m-0 font-display text-xl font-bold text-black wrap-anywhere">
                  {detail.recipeTitle?.trim() ||
                    formatMessage(qs.myList.postFallbackTitle, { id: detail.postId })}
                </h2>
                <Link
                  href={`/${locale}/posts/${detail.postId}`}
                  className="inline-flex min-h-11 items-center font-mono text-xs font-bold text-black underline"
                >
                  {qs.detail.openPost}
                </Link>
              </div>
            )}

            <p className="!m-0 text-sm text-ink wrap-anywhere">
              <strong>{qs.incoming.submitterLabel}</strong>{' '}
              {detail.submitter.displayName?.trim() || qs.incoming.deletedAccount}
            </p>

            {detail.resolvedAt && (
              <p className="!m-0 font-mono text-xs text-ink-muted">
                {qs.detail.resolvedAtLabel}{' '}
                <time dateTime={detail.resolvedAt}>
                  {formatSuggestionRelativeTime(detail.resolvedAt, locale, nowMs)}
                </time>
              </p>
            )}

            {detail.status === 'rejected' && detail.decisionNote && (
              <p className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 text-sm text-black wrap-anywhere">
                <strong>{qs.myList.decisionNoteLabel}</strong> {detail.decisionNote}
              </p>
            )}
          </Card>

          <Card data-testid="quantity-comparison-card" className="flex min-w-0 flex-col gap-4 p-5 shadow-nb-lg">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="!m-0 font-display text-lg font-bold text-black">
                {qs.detail.compareHeading}
              </h2>
              <span className="font-mono text-xs font-bold text-ink">{ingredientName}</span>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <div
                data-testid="quantity-compare-before"
                className="flex flex-col gap-1.5 rounded-nb border-3 border-black bg-paper p-4"
              >
                <span className="inline-block self-start rounded-nb border-2 border-black bg-white px-2 py-0.5 font-mono text-xs font-bold text-black">
                  {beforeHeading}
                </span>
                <p lang={contentLocale} className="!m-0 text-lg font-bold text-black wrap-anywhere">
                  {beforeLabel}
                </p>
              </div>

              <div
                data-testid="quantity-compare-after"
                className="flex flex-col gap-1.5 rounded-nb border-3 border-black bg-white p-4 shadow-nb-sm"
              >
                <span className="inline-block self-start rounded-nb border-2 border-black bg-green px-2 py-0.5 font-mono text-xs font-bold text-black">
                  {qs.detail.afterProposedLabel}
                </span>
                <p lang={contentLocale} className="!m-0 text-lg font-extrabold text-black wrap-anywhere">
                  → {afterLabel}
                </p>
              </div>
            </div>

            <p className="!m-0 rounded-nb border-2 border-black bg-paper px-3 py-2 font-body text-sm font-bold text-ink wrap-anywhere">
              {formatMessage(qs.detail.diffSummary, {
                before: beforeLabel,
                after: afterLabel,
              })}
            </p>

            {detail.status === 'open' && !staleReloadBlocked && !canAccept && (
              <div
                role="status"
                data-testid="quantity-cannot-accept-reason"
                className="rounded-nb border-2 border-black bg-yellow/50 px-3 py-2.5 text-sm font-medium text-ink"
              >
                {detail.postHidden
                  ? qs.detail.cannotAcceptHidden
                  : qs.detail.cannotAcceptInapplicable}
              </div>
            )}

            {canReject && (
              <div className="flex flex-wrap gap-3 pt-1">
                {canAccept && (
                  <Button
                    type="button"
                    variant="primary"
                    data-testid="quantity-accept-btn"
                    onClick={() => {
                      if (!busyRef.current) {
                        setDecisionAlert(null);
                        setModal('accept');
                      }
                    }}
                  >
                    {qs.detail.acceptButton}
                  </Button>
                )}
                {canReject && (
                  <Button
                    type="button"
                    variant="secondary"
                    data-testid="quantity-reject-btn"
                    onClick={() => {
                      if (!busyRef.current) {
                        setDecisionAlert(null);
                        setRejectNoteError(undefined);
                        setModal('reject');
                      }
                    }}
                  >
                    {qs.detail.rejectButton}
                  </Button>
                )}
              </div>
            )}
          </Card>

          {showOverview && postContext?.recipe && (
            <Card data-testid="quantity-recipe-overview" className="flex min-w-0 flex-col gap-3 p-5 shadow-nb">
              <h2 className="!m-0 font-display text-lg font-bold text-black">
                {qs.detail.overviewHeading}
              </h2>
              <ul className="!m-0 flex list-none flex-col gap-2 !p-0">
                {sortByPosition(postContext.recipe.ingredients).map((row) => {
                  const affected = row.position === detail.linePosition;
                  const rowName = pickLocalizedName(row.ingredient, locale) ?? row.ingredient.id;
                  const rowUnit = row.unit ? pickLocalizedName(row.unit, locale) : null;
                  return (
                    <li
                      key={`${row.position}-${row.ingredient.id}`}
                      data-affected-line={affected ? 'true' : undefined}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-nb border-2 border-black px-3 py-2 text-sm ${
                        affected ? 'bg-yellow/40 font-bold' : 'bg-paper'
                      }`}
                    >
                      <span className="min-w-0 break-words">
                        {rowName}:{' '}
                        <span lang={contentLocale}>
                          {row.amountText}
                          {rowUnit ? ` ${rowUnit}` : ''}
                        </span>
                      </span>
                      {affected && (
                        <span className="rounded-nb border-2 border-black bg-white px-2 py-0.5 font-mono text-xs font-bold text-black">
                          {qs.detail.affectedLineBadge}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}
        </>
      )}

      <Modal
        open={modal !== null}
        titleId={`${uid}-decision-modal-title`}
        title={modal === 'reject' ? qs.detail.rejectModalTitle : qs.detail.acceptModalTitle}
        closeLabel={m.member.common.closeDialog}
        onClose={() => {
          if (!busyRef.current) setModal(null);
        }}
      >
        {modal === 'accept' && (
          <div className="flex flex-col gap-4">
            <p className="!m-0 font-body text-base text-ink wrap-anywhere">
              {formatMessage(qs.detail.acceptModalBody, {
                ingredient: ingredientName,
                before: beforeLabel,
                after: afterLabel,
              })}
            </p>
            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                variant="primary"
                aria-busy={pending || undefined}
                aria-disabled={pending}
                data-testid="confirm-accept-quantity-btn"
                onClick={() => void confirmDecision()}
              >
                {pending ? qs.detail.submitting : qs.detail.acceptConfirm}
              </Button>
              <Button
                type="button"
                variant="secondary"
                aria-disabled={pending}
                onClick={() => {
                  if (!busyRef.current) setModal(null);
                }}
              >
                {m.member.common.cancel}
              </Button>
            </div>
          </div>
        )}

        {modal === 'reject' && (
          <div className="flex flex-col gap-4">
            <p className="!m-0 font-body text-base text-ink wrap-anywhere">
              {formatMessage(qs.detail.rejectModalBody, {
                ingredient: ingredientName,
                before: beforeLabel,
                after: afterLabel,
              })}
            </p>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={`${uid}-reject-note`} className="font-body text-sm font-bold text-black">
                {qs.detail.rejectNoteLabel}
              </label>
              <textarea
                id={`${uid}-reject-note`}
                rows={3}
                value={rejectNote}
                readOnly={pending}
                placeholder={qs.detail.rejectNotePlaceholder}
                aria-invalid={rejectNoteError ? true : undefined}
                aria-describedby={
                  rejectNoteError
                    ? `${uid}-reject-note-count ${uid}-reject-note-error`
                    : `${uid}-reject-note-count`
                }
                onChange={(e) => {
                  setRejectNote(e.target.value);
                  if (rejectNoteError) setRejectNoteError(undefined);
                }}
                className={[
                  'min-h-11 w-full rounded-nb border-3 bg-white p-3 text-base text-black shadow-nb-sm',
                  rejectNoteError ? 'border-red' : 'border-ink',
                ].join(' ')}
              />
              <p id={`${uid}-reject-note-count`} className="!m-0 font-mono text-xs text-ink-muted">
                {formatMessage(cs.counter, {
                  count: codePointLength(rejectNote),
                  max: MAX_QUANTITY_DECISION_NOTE_LENGTH,
                })}
              </p>
              {rejectNoteError && (
                <p
                  id={`${uid}-reject-note-error`}
                  role="alert"
                  className="!m-0 rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm text-black wrap-anywhere"
                >
                  ⚠ {rejectNoteError}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                variant="danger"
                aria-busy={pending || undefined}
                aria-disabled={pending}
                data-testid="confirm-reject-quantity-btn"
                onClick={() => void confirmDecision()}
              >
                {pending ? qs.detail.submitting : qs.detail.rejectConfirm}
              </Button>
              <Button
                type="button"
                variant="secondary"
                aria-disabled={pending}
                onClick={() => {
                  if (!busyRef.current) setModal(null);
                }}
              >
                {m.member.common.cancel}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </section>
  );
}
