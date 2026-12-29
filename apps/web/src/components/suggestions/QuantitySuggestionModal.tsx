'use client';

import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { MemberStatusBanner } from '@/components/member/MemberUiParts';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import type { CatalogRef } from '@/lib/kitchen/catalog';
import { MemberApiError } from '@/lib/member/client';
import type { MemberProfile } from '@/lib/member/types';
import {
  formatServingsLabel,
  pickLocalizedName,
  type RecipeIngredientLine,
} from '@/lib/recipe/detail';
import { codePointLength, collapseWhitespaceNfc } from '@/lib/suggestions/client';
import {
  MAX_QUANTITY_AMOUNT_LENGTH,
  formatQuantityValue,
  isQuantityCurrentTarget,
  isQuantityOpenSuggestion,
  mapQuantityFieldError,
  pickQuantityRefName,
  submitQuantitySuggestion,
  validateQuantityAmountInput,
} from '@/lib/suggestions/quantity';

type Props = {
  open: boolean;
  postId: number;
  recipeTitle: string;
  contentLocale: Locale;
  locale: Locale;
  m: Messages;
  member: MemberProfile | null;
  forceGuestPrompt?: boolean;
  servings: number;
  line: RecipeIngredientLine | null;
  catalogUnits: readonly CatalogRef[];
  nextPath: string;
  onClose: () => void;
};

type FormAlert = {
  seq: number;
  message: string;
  loginRequired?: boolean;
  viewMyRequests?: boolean;
  reloadRecommended?: boolean;
  canRetry?: boolean;
};

type BaseSnapshot = {
  position: number;
  ingredientId: string;
  ingredientName: string;
  amountText: string;
  unitId: string | null;
  unitLabel: string | null;
  servings: number;
};

function QuantitySuggestionForm({
  postId,
  recipeTitle,
  contentLocale,
  locale,
  m,
  servings,
  line,
  catalogUnits,
  loginHref,
  onPendingChange,
  onClose,
}: {
  postId: number;
  recipeTitle: string;
  contentLocale: Locale;
  locale: Locale;
  m: Messages;
  servings: number;
  line: RecipeIngredientLine;
  catalogUnits: readonly CatalogRef[];
  loginHref: string;
  onPendingChange: (pending: boolean) => void;
  onClose: () => void;
}) {
  const qs = m.quantitySuggestions;
  const uid = useId();
  const openedIngredientId = line.ingredient.id;

  const [base, setBase] = useState<BaseSnapshot>(() => ({
    position: line.position,
    ingredientId: line.ingredient.id,
    ingredientName: pickLocalizedName(line.ingredient, locale) ?? line.ingredient.id,
    amountText: line.amountText,
    unitId: line.unit?.id ?? null,
    unitLabel: line.unit ? pickLocalizedName(line.unit, locale) : null,
    servings,
  }));

  const [extraUnits, setExtraUnits] = useState<CatalogRef[]>(() =>
    line.unit ? [line.unit] : [],
  );
  const [amountText, setAmountText] = useState(line.amountText);
  const [unitId, setUnitId] = useState(line.unit?.id ?? '');
  const [amountError, setAmountError] = useState<string | undefined>();
  const [unitError, setUnitError] = useState<string | undefined>();
  const [formAlert, setFormAlert] = useState<FormAlert | null>(null);
  const [staleBlocked, setStaleBlocked] = useState(false);
  const [pending, setPending] = useState(false);
  const [receipt, setReceipt] = useState<{ seq: number; created: boolean } | null>(null);

  const busyRef = useRef(false);
  const receiptRef = useRef<HTMLDivElement>(null);
  const focusReceiptRef = useRef(false);
  const alertRef = useRef<HTMLDivElement>(null);
  const focusAlertRef = useRef(false);
  const alertSeqRef = useRef(0);
  const focusFieldRef = useRef<'amount' | 'unit' | null>(null);
  const [focusFieldSeq, setFocusFieldSeq] = useState(0);

  useEffect(() => {
    if (focusReceiptRef.current && receipt) {
      focusReceiptRef.current = false;
      receiptRef.current?.focus();
    }
  }, [receipt]);

  useEffect(() => {
    if (!pending && focusFieldRef.current) {
      const field = focusFieldRef.current;
      focusFieldRef.current = null;
      if (typeof document !== 'undefined') {
        document.getElementById(`${uid}-${field}`)?.focus();
      }
    }
  }, [pending, focusFieldSeq, uid]);

  useEffect(() => {
    if (focusAlertRef.current && formAlert) {
      focusAlertRef.current = false;
      alertRef.current?.focus();
    }
  }, [formAlert]);

  function showFormAlert(alert: Omit<FormAlert, 'seq'>) {
    focusAlertRef.current = true;
    alertSeqRef.current += 1;
    setFormAlert({ ...alert, seq: alertSeqRef.current });
  }

  function focusField(field: 'amount' | 'unit') {
    focusFieldRef.current = field;
    setFocusFieldSeq((n) => n + 1);
  }

  const unitOptions = useMemo(() => {
    const map = new Map<string, CatalogRef>();
    for (const u of catalogUnits) map.set(u.id, u);
    for (const u of extraUnits) {
      if (!map.has(u.id)) map.set(u.id, u);
    }
    return [...map.values()];
  }, [catalogUnits, extraUnits]);

  const currentDisplayValue = base.unitLabel
    ? `${base.amountText} ${base.unitLabel}`
    : `${base.amountText} (${qs.modal.noUnitOption})`;

  async function submitRequest(collapsedAmountText: string) {
    if (busyRef.current || staleBlocked || receipt) return;
    busyRef.current = true;
    focusFieldRef.current = null;
    focusAlertRef.current = false;
    // Giữ focus trong dialog (nút Gửi luôn khả dụng vì dùng aria-disabled) trước khi alert bị gỡ.
    if (typeof document !== 'undefined') {
      const active = document.activeElement;
      if (
        !active ||
        active === document.body ||
        alertRef.current?.contains(active) ||
        active.id === `${uid}-unit`
      ) {
        document.getElementById(`${uid}-submit`)?.focus();
      }
    }
    setPending(true);
    onPendingChange(true);
    setFormAlert(null);

    try {
      const result = await submitQuantitySuggestion(
        postId,
        {
          position: base.position,
          ingredientId: base.ingredientId,
          baseAmountText: base.amountText,
          baseUnitId: base.unitId,
          servings: base.servings,
          amountText: collapsedAmountText,
          unitId: unitId ? unitId : null,
        },
        locale,
      );
      focusReceiptRef.current = true;
      setReceipt((prev) => ({ seq: (prev?.seq ?? 0) + 1, created: result.created }));
    } catch (err) {
      if (err instanceof MemberApiError) {
        if (err.status === 401) {
          showFormAlert({ message: qs.errors.unauthorized, loginRequired: true });
        } else if (err.status === 409 && err.code === 'STALE') {
          const current = isQuantityCurrentTarget(err.rawPayload?.current)
            ? err.rawPayload.current
            : null;
          if (!current || current.ingredient.id !== openedIngredientId) {
            setStaleBlocked(true);
            showFormAlert({ message: qs.errors.staleIngredientChanged, reloadRecommended: true });
          } else {
            if (current.unit) {
              const curUnit = current.unit;
              setExtraUnits((prev) => [
                ...prev,
                { id: curUnit.id, name: { vi: curUnit.nameVi, en: curUnit.nameEn } },
              ]);
            }
            setBase({
              position: current.position,
              ingredientId: current.ingredient.id,
              ingredientName:
                pickQuantityRefName(current.ingredient, locale) ?? current.ingredient.id,
              amountText: current.amountText,
              unitId: current.unit?.id ?? null,
              unitLabel: pickQuantityRefName(current.unit, locale),
              servings: current.servings,
            });
            showFormAlert({ message: `${m.msg.m09} ${qs.errors.staleReview}` });
          }
        } else if (err.status === 409 && err.code === 'ALREADY_OPEN') {
          const openSug = isQuantityOpenSuggestion(err.rawPayload?.openSuggestion)
            ? err.rawPayload.openSuggestion
            : null;
          const pendingText = openSug
            ? formatQuantityValue(openSug.amountText, openSug.unit, locale, qs.modal.noUnitOption)
            : '';
          showFormAlert({
            message: pendingText
              ? formatMessage(qs.errors.alreadyOpenWithValue, { value: pendingText })
              : qs.errors.failed,
            viewMyRequests: true,
          });
        } else if (err.code === 'RECIPE_NOT_PUBLIC') {
          showFormAlert({ message: qs.errors.recipeNotPublic, reloadRecommended: true });
        } else if (err.code === 'TARGET_NOT_FOUND' || err.status === 404) {
          showFormAlert({ message: qs.errors.targetNotFound, reloadRecommended: true });
        } else if (err.code === 'CANNOT_SUGGEST_OWN') {
          showFormAlert({ message: qs.errors.cannotSuggestOwn });
        } else if (err.code === 'NO_CHANGE') {
          setAmountError(qs.errors.noChange);
          focusField('amount');
        } else if (err.status === 429) {
          const baseMsg =
            err.code === 'TOO_MANY_OPEN_SUGGESTIONS' ? qs.errors.tooManyOpen : qs.errors.rateLimit;
          const waitMsg =
            typeof err.retryAfterSeconds === 'number'
              ? ` ${formatMessage(qs.errors.rateLimitSeconds, { seconds: err.retryAfterSeconds })}`
              : '';
          showFormAlert({ message: `${baseMsg}${waitMsg}`.trim() });
        } else if (err.status === 400) {
          const amountErr = err.errors.find((fe) => fe.field === 'amountText');
          const unitFieldErr = err.errors.find((fe) => fe.field === 'unitId');
          const otherErr = err.errors.find(
            (fe) => fe.field !== 'amountText' && fe.field !== 'unitId',
          );
          if (amountErr) {
            setAmountError(mapQuantityFieldError(amountErr, m));
            focusField('amount');
          }
          if (unitFieldErr) {
            setUnitError(mapQuantityFieldError(unitFieldErr, m));
            if (!amountErr) focusField('unit');
          }
          if (otherErr) showFormAlert({ message: mapQuantityFieldError(otherErr, m) });
          if (!amountErr && !unitFieldErr && !otherErr) {
            showFormAlert({ message: qs.errors.invalidRequest });
          }
        } else {
          showFormAlert({ message: qs.errors.failed, canRetry: true });
        }
      } else {
        showFormAlert({ message: qs.errors.failed, canRetry: true });
      }
    } finally {
      busyRef.current = false;
      setPending(false);
      onPendingChange(false);
    }
  }

  function validateAndSubmit() {
    if (busyRef.current || staleBlocked || receipt) return;
    setAmountError(undefined);
    setUnitError(undefined);
    setFormAlert(null);

    const check = validateQuantityAmountInput(
      amountText,
      base.amountText,
      unitId ? unitId : null,
      base.unitId,
    );
    if (!check.ok) {
      const msg =
        check.reason === 'empty'
          ? qs.errors.emptyAmount
          : check.reason === 'too_long'
            ? formatMessage(qs.errors.tooLongAmount, { max: MAX_QUANTITY_AMOUNT_LENGTH })
            : check.reason === 'invalid_chars'
              ? qs.errors.invalidChars
              : qs.errors.noChange;
      setAmountError(msg);
      if (typeof document !== 'undefined') {
        document.getElementById(`${uid}-amount`)?.focus();
      }
      return;
    }

    void submitRequest(check.collapsedAmountText);
  }

  function handleFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    validateAndSubmit();
  }

  if (receipt) {
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <div
          ref={receiptRef}
          tabIndex={-1}
          role="status"
          aria-live="polite"
          data-testid="quantity-suggestion-receipt"
          className="flex flex-col gap-2 focus:outline-none"
        >
          <MemberStatusBanner key={receipt.seq} tone="success" message={m.msg.m08} />
          {!receipt.created && (
            <p className="!m-0 font-body text-sm font-bold text-ink">{qs.modal.duplicateNotice}</p>
          )}
          <p className="!m-0 font-body text-sm text-ink-muted">{qs.modal.notChangedYet}</p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <Link
            href={`/${locale}/suggestions?tab=quantity`}
            data-testid="quantity-receipt-view-list"
            onClick={onClose}
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-orange px-4 py-2 font-mono text-xs font-bold text-black no-underline shadow-nb-sm"
          >
            {qs.modal.viewMyRequestsLink}
          </Link>
          <Button type="button" variant="secondary" onClick={onClose}>
            {qs.modal.close}
          </Button>
        </div>
      </div>
    );
  }

  const amountDescribedBy = amountError
    ? `${uid}-amount-count ${uid}-amount-error`
    : `${uid}-amount-count`;

  return (
    <form
      onSubmit={handleFormSubmit}
      noValidate
      aria-busy={pending || undefined}
      data-testid="quantity-suggestion-form"
      className="flex min-w-0 flex-col gap-4"
    >
      <div
        data-testid="quantity-suggestion-context"
        className="flex flex-col gap-1 rounded-nb border-2 border-black bg-paper p-3 text-sm text-ink wrap-anywhere"
      >
        <p className="!m-0 font-bold">
          {formatMessage(qs.modal.contextRecipe, { title: recipeTitle })}
        </p>
        <p className="!m-0 font-mono text-xs text-ink-muted">
          {formatMessage(qs.modal.contextServings, {
            servings: formatServingsLabel(base.servings, m),
          })}
        </p>
        <p className="!m-0 font-medium">
          {formatMessage(qs.modal.contextIngredient, { ingredient: base.ingredientName })}
        </p>
        <p className="!m-0 font-medium">
          <span>{qs.modal.currentLabel}</span>{' '}
          <span lang={contentLocale} className="font-bold">
            {currentDisplayValue}
          </span>
        </p>
      </div>

      <div className="flex flex-col gap-1">
        <label
          htmlFor={`${uid}-amount`}
          className="font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black"
        >
          {qs.modal.amountLabel}
        </label>
        <input
          id={`${uid}-amount`}
          name="amountText"
          type="text"
          lang={contentLocale}
          value={amountText}
          readOnly={pending || staleBlocked}
          placeholder={qs.modal.amountPlaceholder}
          aria-invalid={amountError ? true : undefined}
          aria-describedby={amountDescribedBy}
          onChange={(e) => {
            setAmountText(e.target.value);
            if (amountError) setAmountError(undefined);
          }}
          className={[
            'min-h-11 w-full rounded-nb border-3 bg-white px-3.5 py-2.5 text-base text-black shadow-nb-sm focus-visible:shadow-nb',
            amountError ? 'border-red' : 'border-ink',
          ].join(' ')}
        />
        <p id={`${uid}-amount-count`} className="!m-0 font-mono text-xs text-ink-muted">
          {formatMessage(qs.modal.counter, {
            count: codePointLength(collapseWhitespaceNfc(amountText)),
            max: MAX_QUANTITY_AMOUNT_LENGTH,
          })}
        </p>
        {amountError && (
          <p
            id={`${uid}-amount-error`}
            role="alert"
            className="!m-0 rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm text-black wrap-anywhere"
          >
            ⚠ {amountError}
          </p>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <label
          htmlFor={`${uid}-unit`}
          className="font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black"
        >
          {qs.modal.unitLabel}
        </label>
        <select
          id={`${uid}-unit`}
          name="unitId"
          value={unitId}
          disabled={pending || staleBlocked}
          aria-invalid={unitError ? true : undefined}
          aria-describedby={unitError ? `${uid}-unit-error` : undefined}
          onChange={(e) => {
            setUnitId(e.target.value);
            if (unitError) setUnitError(undefined);
          }}
          className={[
            'min-h-11 w-full rounded-nb border-3 bg-white px-3 py-2.5 text-base text-black shadow-nb-sm',
            unitError ? 'border-red' : 'border-ink',
          ].join(' ')}
        >
          <option value="">{qs.modal.noUnitOption}</option>
          {unitOptions.map((u) => (
            <option key={u.id} value={u.id}>
              {pickLocalizedName(u, locale) ?? u.id}
            </option>
          ))}
        </select>
        {unitError && (
          <p
            id={`${uid}-unit-error`}
            role="alert"
            className="!m-0 rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm text-black wrap-anywhere"
          >
            ⚠ {unitError}
          </p>
        )}
      </div>

      {formAlert && (
        <div
          ref={alertRef}
          tabIndex={-1}
          role="alert"
          data-testid="quantity-suggestion-alert"
          className="flex flex-col gap-2 rounded-nb border-3 border-red bg-error-bg px-3 py-2.5 text-sm text-ink wrap-anywhere focus:outline-none"
        >
          <p className="!m-0 font-medium">⚠ {formAlert.message}</p>
          {formAlert.viewMyRequests && (
            <Link
              href={`/${locale}/suggestions?tab=quantity`}
              onClick={onClose}
              className="inline-flex min-h-11 items-center font-mono text-xs font-bold text-ink underline"
            >
              {qs.modal.viewMyRequestsLink}
            </Link>
          )}
          {formAlert.loginRequired && (
            <Link
              href={loginHref}
              className="inline-flex min-h-11 items-center font-mono text-xs font-bold text-ink underline"
            >
              {qs.errors.loginLink}
            </Link>
          )}
          {formAlert.reloadRecommended && (
            <div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => window.location.reload()}
                className="px-4 py-2 text-xs"
              >
                {qs.errors.reloadPage}
              </Button>
            </div>
          )}
          {formAlert.canRetry && (
            <div>
              <Button
                type="button"
                variant="secondary"
                onClick={validateAndSubmit}
                className="px-4 py-2 text-xs"
              >
                {qs.errors.retrySubmit}
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-2.5 pt-1 sm:flex-row sm:flex-wrap">
        <Button
          id={`${uid}-submit`}
          type="submit"
          variant="primary"
          aria-disabled={pending || staleBlocked}
          data-testid="quantity-suggestion-submit"
          onClick={(e) => {
            if (staleBlocked) e.preventDefault();
          }}
        >
          {pending ? qs.modal.submitting : qs.modal.submit}
        </Button>
        <Button
          type="button"
          variant="secondary"
          aria-disabled={pending}
          onClick={() => {
            if (!busyRef.current) onClose();
          }}
        >
          {qs.modal.cancel}
        </Button>
      </div>
    </form>
  );
}

export function QuantitySuggestionModal({
  open,
  postId,
  recipeTitle,
  contentLocale,
  locale,
  m,
  member,
  forceGuestPrompt = false,
  servings,
  line,
  catalogUnits,
  nextPath,
  onClose,
}: Props) {
  const uid = useId();
  const qs = m.quantitySuggestions;
  const [submitting, setSubmitting] = useState(false);
  const loginHref = `/${locale}/login?next=${encodeURIComponent(nextPath)}`;
  const isGuest = !member || forceGuestPrompt;

  return (
    <Modal
      open={open && line !== null}
      titleId={`${uid}-title`}
      title={qs.modal.title}
      closeLabel={qs.modal.close}
      closeOnBackdropClick
      onClose={() => {
        if (!submitting) onClose();
      }}
    >
      {isGuest ? (
        <div data-testid="quantity-suggestion-guest" className="flex flex-col gap-4">
          <p className="!m-0 font-body text-base font-bold text-ink">{m.msg.m05}</p>
          <p className="!m-0 font-body text-sm text-ink-muted">{qs.modal.guestBody}</p>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href={loginHref}
              data-testid="quantity-suggestion-guest-login"
              className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-orange px-5 py-2 font-mono text-sm font-bold text-black no-underline shadow-nb-sm"
            >
              {qs.modal.guestSignIn}
            </Link>
            <Button type="button" variant="secondary" onClick={onClose}>
              {qs.modal.cancel}
            </Button>
          </div>
        </div>
      ) : (
        line && (
          <QuantitySuggestionForm
            key={`${postId}-${line.position}-${line.ingredient.id}`}
            postId={postId}
            recipeTitle={recipeTitle}
            contentLocale={contentLocale}
            locale={locale}
            m={m}
            servings={servings}
            line={line}
            catalogUnits={catalogUnits}
            loginHref={loginHref}
            onPendingChange={setSubmitting}
            onClose={onClose}
          />
        )
      )}
    </Modal>
  );
}
