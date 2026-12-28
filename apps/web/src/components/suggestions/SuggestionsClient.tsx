'use client';

import Link from 'next/link';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { IngredientCombobox } from '@/components/kitchen/IngredientCombobox';
import { MemberStatusBanner } from '@/components/member/MemberUiParts';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import {
  normalizeIngredientText,
  type CatalogIngredient,
  type PublicCatalog,
} from '@/lib/kitchen/catalog';
import { MemberApiError } from '@/lib/member/client';
import type { MemberProfile } from '@/lib/member/types';
import { pickLocalizedName } from '@/lib/recipe/detail';
import {
  MAX_INGREDIENT_SUGGESTION_LENGTH,
  codePointLength,
  collapseWhitespaceNfc,
  formatSuggestionRelativeTime,
  listMySuggestions,
  maxSuggestionLengthForKind,
  submitNewIngredientSuggestion,
  submitRenameSuggestion,
  validSuggestionName,
  type MemberSuggestionItem,
  type SuggestionKind,
  type SuggestionLang,
} from '@/lib/suggestions/client';

type Props = {
  locale: Locale;
  m: Messages;
  member: MemberProfile | null;
  catalog: PublicCatalog | null;
  initialIngredientName?: string;
};

type FormAlert = {
  message: string;
  loginRequired?: boolean;
  existingId?: string | null;
  canRetry?: boolean;
};

type AlertBoxProps = {
  alert: FormAlert;
  locale: Locale;
  cs: Messages['catalogSuggestions'];
  ingredientById: Map<string, CatalogIngredient>;
  loginHref: string;
  onRetry?: () => void;
};

function SuggestionAlertBox({
  alert,
  locale,
  cs,
  ingredientById,
  loginHref,
  onRetry,
}: AlertBoxProps) {
  const existingIngredient = alert.existingId ? ingredientById.get(alert.existingId) : null;
  const existingName = existingIngredient
    ? pickLocalizedName(existingIngredient, locale) ?? alert.existingId
    : null;

  return (
    <div
      role="alert"
      className="flex flex-col gap-2 rounded-nb border-3 border-red bg-error-bg px-3 py-2.5 text-sm text-ink wrap-anywhere"
    >
      <p className="!m-0 font-medium">⚠ {alert.message}</p>
      {alert.existingId && (
        <Link
          href={`/${locale}/results?i=${encodeURIComponent(alert.existingId)}`}
          className="inline-flex min-h-11 items-center font-mono text-xs font-bold text-ink underline"
        >
          {existingName
            ? formatMessage(cs.errors.existingLink, { name: existingName })
            : cs.errors.existingLinkFallback}
        </Link>
      )}
      {alert.loginRequired && (
        <Link
          href={loginHref}
          className="inline-flex min-h-11 items-center font-mono text-xs font-bold text-ink underline"
        >
          {cs.errors.loginLink}
        </Link>
      )}
      {alert.canRetry && onRetry && (
        <div>
          <Button type="button" variant="secondary" onClick={onRetry} className="px-4 py-2 text-xs">
            {cs.errors.retrySubmit}
          </Button>
        </div>
      )}
    </div>
  );
}

function mergeDeduplicatedSuggestions(
  existing: readonly MemberSuggestionItem[],
  incoming: readonly MemberSuggestionItem[],
): MemberSuggestionItem[] {
  const map = new Map<number, MemberSuggestionItem>();
  for (const item of existing) map.set(item.id, item);
  for (const item of incoming) map.set(item.id, item);
  return [...map.values()];
}

export function SuggestionsClient({
  locale,
  m,
  member,
  catalog,
  initialIngredientName = '',
}: Props) {
  const cs = m.catalogSuggestions;
  const uid = useId();
  const nextPath = initialIngredientName
    ? `/${locale}/suggestions?ingredient=${encodeURIComponent(initialIngredientName)}`
    : `/${locale}/suggestions`;
  const loginHref = `/${locale}/login?next=${encodeURIComponent(nextPath)}`;

  // Notice & focus refs (seq đảm bảo focus và vùng live chạy lại cả khi hai 201 liên tiếp cùng chuỗi)
  const receiptRef = useRef<HTMLDivElement>(null);
  const focusReceiptRef = useRef(false);
  const [receiptState, setReceiptState] = useState<{ seq: number; message: string } | null>(null);

  // Form 1: New ingredient
  const [nameVi, setNameVi] = useState(initialIngredientName);
  const [nameEn, setNameEn] = useState('');
  const [nameViError, setNameViError] = useState<string | undefined>();
  const [nameEnError, setNameEnError] = useState<string | undefined>();
  const [newFormAlert, setNewFormAlert] = useState<FormAlert | null>(null);
  const [newPending, setNewPending] = useState(false);
  const newBusyRef = useRef(false);

  // Form 2: Rename ingredient / unit
  const [renameKind, setRenameKind] = useState<'rename_ingredient' | 'rename_unit'>('rename_ingredient');
  const [selectedTargetId, setSelectedTargetId] = useState<string>('');
  const [renameLang, setRenameLang] = useState<SuggestionLang>(locale);
  const [renameValue, setRenameValue] = useState('');
  const [renameValueError, setRenameValueError] = useState<string | undefined>();
  const [renameTargetError, setRenameTargetError] = useState<string | undefined>();
  const [renameFormAlert, setRenameFormAlert] = useState<FormAlert | null>(null);
  const [renamePending, setRenamePending] = useState(false);
  const renameBusyRef = useRef(false);
  const [removedIngredientIds, setRemovedIngredientIds] = useState<ReadonlySet<string>>(() => new Set());
  const [removedUnitIds, setRemovedUnitIds] = useState<ReadonlySet<string>>(() => new Set());

  // List state
  const [items, setItems] = useState<MemberSuggestionItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingInitial, setLoadingInitial] = useState(Boolean(member));
  const [loadingMore, setLoadingMore] = useState(false);
  const [listError, setListError] = useState<FormAlert | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<FormAlert | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);

  const listControllerRef = useRef<AbortController | null>(null);
  const listGenRef = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => setNowMs(Date.now()), 0);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (focusReceiptRef.current && receiptState) {
      focusReceiptRef.current = false;
      receiptRef.current?.focus();
    }
  }, [receiptState]);

  function showReceipt(created: boolean) {
    const message = created ? m.msg.m08 : cs.receiptDuplicate;
    focusReceiptRef.current = true;
    setReceiptState((prev) => ({ seq: (prev?.seq ?? 0) + 1, message }));
  }

  const ingredientById = useMemo(
    () => new Map((catalog?.ingredients ?? []).map((item) => [item.id, item])),
    [catalog],
  );
  const unitById = useMemo(
    () => new Map((catalog?.units ?? []).map((item) => [item.id, item])),
    [catalog],
  );

  const selectableItems = useMemo<CatalogIngredient[]>(() => {
    if (!catalog) return [];
    if (renameKind === 'rename_ingredient') {
      return catalog.ingredients.filter((item) => !removedIngredientIds.has(item.id));
    }
    return catalog.units
      .filter((item) => !removedUnitIds.has(item.id))
      .map((u) => ({ id: u.id, name: u.name, aliases: [], defaultAvailable: false }));
  }, [catalog, renameKind, removedIngredientIds, removedUnitIds]);

  const selectedTarget = useMemo(() => {
    if (!selectedTargetId) return null;
    if (renameKind === 'rename_ingredient') {
      if (removedIngredientIds.has(selectedTargetId)) return null;
      return ingredientById.get(selectedTargetId) ?? null;
    }
    if (removedUnitIds.has(selectedTargetId)) return null;
    return unitById.get(selectedTargetId) ?? null;
  }, [selectedTargetId, renameKind, removedIngredientIds, removedUnitIds, ingredientById, unitById]);

  const currentTargetLangValue = selectedTarget ? selectedTarget.name[renameLang] : null;

  const mapMemberErrorToAlert = useCallback(
    (err: unknown, options: { targetKind?: SuggestionKind; targetId?: string } = {}): FormAlert => {
      if (err instanceof MemberApiError) {
        if (err.status === 401) {
          return { message: cs.errors.unauthorized, loginRequired: true };
        }
        if (err.code === 'ALREADY_EXISTS') {
          const existingId =
            typeof err.rawPayload?.existingId === 'string' && err.rawPayload.existingId.length > 0
              ? err.rawPayload.existingId
              : null;
          return { message: cs.errors.alreadyExists, existingId };
        }
        if (err.code === 'NO_CHANGE') {
          return { message: cs.errors.noChange };
        }
        if (err.code === 'EMPTY_VALUE') {
          return { message: cs.errors.emptyName };
        }
        if (err.status === 404) {
          if (options.targetKind === 'rename_ingredient' && options.targetId) {
            setRemovedIngredientIds((prev) => new Set(prev).add(options.targetId!));
            setSelectedTargetId('');
          } else if (options.targetKind === 'rename_unit' && options.targetId) {
            setRemovedUnitIds((prev) => new Set(prev).add(options.targetId!));
            setSelectedTargetId('');
          }
          return { message: cs.errors.notFound };
        }
        if (err.status === 429) {
          const baseMsg =
            err.code === 'TOO_MANY_OPEN_SUGGESTIONS' ? cs.errors.tooManyOpen : cs.errors.rateLimit;
          const retryMsg =
            typeof err.retryAfterSeconds === 'number'
              ? ` ${formatMessage(cs.errors.rateLimitSeconds, { seconds: err.retryAfterSeconds })}`
              : '';
          return { message: `${baseMsg}${retryMsg}`.trim() };
        }
        if (err.status === 400) {
          const fieldErr = err.errors[0];
          const maxLen = maxSuggestionLengthForKind(options.targetKind ?? 'new_ingredient');
          if (fieldErr?.code === 'TOO_LONG') {
            return { message: formatMessage(cs.errors.tooLong, { max: maxLen }) };
          }
          if (fieldErr?.message) return { message: fieldErr.message };
          return { message: err.detail || cs.errors.failed };
        }
        return { message: cs.errors.failed, canRetry: true };
      }
      return { message: cs.errors.failed, canRetry: true };
    },
    [cs],
  );

  const loadList = useCallback(
    async (cursor?: string | null) => {
      if (!member) return;
      listControllerRef.current?.abort();
      const abort = new AbortController();
      listControllerRef.current = abort;
      const gen = ++listGenRef.current;

      if (cursor) {
        setLoadingMore(true);
        setLoadMoreError(null);
      } else {
        setLoadingInitial(true);
        setListError(null);
        setLoadMoreError(null);
      }

      try {
        const page = await listMySuggestions({ cursor, signal: abort.signal }, locale);
        if (gen !== listGenRef.current || abort.signal.aborted) return;
        setItems((prev) => (cursor ? mergeDeduplicatedSuggestions(prev, page.items) : page.items));
        setNextCursor(page.nextCursor);
        setHasMore(page.hasMore);
      } catch (err) {
        if (gen !== listGenRef.current || abort.signal.aborted) return;
        const alert: FormAlert =
          err instanceof MemberApiError && err.status === 401
            ? { message: cs.errors.unauthorized, loginRequired: true }
            : { message: cs.list.loadError, canRetry: true };
        if (cursor) {
          setLoadMoreError(alert);
        } else {
          setListError(alert);
        }
      } finally {
        if (gen === listGenRef.current) {
          setLoadingInitial(false);
          setLoadingMore(false);
        }
      }
    },
    [member, locale, cs.errors.unauthorized, cs.list.loadError],
  );

  useEffect(() => {
    if (!member) return;
    const timer = setTimeout(() => void loadList(), 0);
    return () => {
      clearTimeout(timer);
      listControllerRef.current?.abort();
    };
  }, [member, loadList]);

  const newMaxLen = MAX_INGREDIENT_SUGGESTION_LENGTH;
  const renameMaxLen = maxSuggestionLengthForKind(renameKind);

  async function handleNewIngredientSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (newBusyRef.current || !member) return;

    setNewFormAlert(null);
    const checkVi = validSuggestionName(nameVi, newMaxLen);
    const checkEn = validSuggestionName(nameEn, newMaxLen);

    const errMsgFor = (reason: 'empty' | 'too_long' | 'invalid_chars') =>
      reason === 'empty'
        ? cs.errors.emptyName
        : reason === 'too_long'
          ? formatMessage(cs.errors.tooLong, { max: newMaxLen })
          : cs.errors.invalidChars;

    setNameViError(checkVi.ok ? undefined : errMsgFor(checkVi.reason));
    setNameEnError(checkEn.ok ? undefined : errMsgFor(checkEn.reason));

    if (!checkVi.ok || !checkEn.ok) {
      if (!checkVi.ok && typeof document !== 'undefined') {
        document.getElementById(`${uid}-new-vi`)?.focus();
      }
      return;
    }

    newBusyRef.current = true;
    setNewPending(true);
    try {
      const result = await submitNewIngredientSuggestion(
        { nameVi: checkVi.collapsed, nameEn: checkEn.collapsed },
        locale,
      );
      showReceipt(result.created);
      setNameVi('');
      setNameEn('');
      setNameViError(undefined);
      setNameEnError(undefined);
      setNewFormAlert(null);
      await loadList();
    } catch (err) {
      setNewFormAlert(mapMemberErrorToAlert(err, { targetKind: 'new_ingredient' }));
    } finally {
      newBusyRef.current = false;
      setNewPending(false);
    }
  }

  async function handleRenameSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (renameBusyRef.current || !member) return;

    setRenameFormAlert(null);
    setRenameTargetError(undefined);
    setRenameValueError(undefined);

    if (!selectedTarget) {
      setRenameTargetError(cs.errors.targetRequired);
      return;
    }

    const checkVal = validSuggestionName(renameValue, renameMaxLen);
    if (!checkVal.ok) {
      setRenameValueError(
        checkVal.reason === 'empty'
          ? cs.errors.emptyName
          : checkVal.reason === 'too_long'
            ? formatMessage(cs.errors.tooLong, { max: renameMaxLen })
            : cs.errors.invalidChars,
      );
      if (typeof document !== 'undefined') {
        document.getElementById(`${uid}-rename-value`)?.focus();
      }
      return;
    }

    const currentVal = selectedTarget.name[renameLang];
    if (normalizeIngredientText(checkVal.collapsed) === normalizeIngredientText(currentVal)) {
      setRenameValueError(cs.errors.noChange);
      if (typeof document !== 'undefined') {
        document.getElementById(`${uid}-rename-value`)?.focus();
      }
      return;
    }

    renameBusyRef.current = true;
    setRenamePending(true);
    try {
      const result = await submitRenameSuggestion(
        {
          kind: renameKind,
          targetId: selectedTarget.id,
          lang: renameLang,
          value: checkVal.collapsed,
        },
        locale,
      );
      showReceipt(result.created);
      setSelectedTargetId('');
      setRenameValue('');
      setRenameTargetError(undefined);
      setRenameValueError(undefined);
      setRenameFormAlert(null);
      await loadList();
    } catch (err) {
      setRenameFormAlert(
        mapMemberErrorToAlert(err, { targetKind: renameKind, targetId: selectedTarget.id }),
      );
    } finally {
      renameBusyRef.current = false;
      setRenamePending(false);
    }
  }

  function handleResubmit(item: MemberSuggestionItem) {
    setNewFormAlert(null);
    setRenameFormAlert(null);
    setNameViError(undefined);
    setNameEnError(undefined);
    setRenameTargetError(undefined);
    setRenameValueError(undefined);

    if (item.kind === 'new_ingredient') {
      setNameVi(item.proposedValue);
      setNameEn(item.proposedValueEn ?? '');
      if (typeof document !== 'undefined') {
        document.getElementById(`${uid}-new-vi`)?.focus();
      }
      return;
    }

    setRenameKind(item.kind);
    setSelectedTargetId(item.targetId ?? '');
    setRenameLang(item.lang ?? 'vi');
    setRenameValue(item.proposedValue);
    if (typeof window !== 'undefined') {
      window.setTimeout(() => document.getElementById(`${uid}-rename-value`)?.focus(), 0);
    }
  }

  function handleRetryNew() {
    if (newBusyRef.current) return;
    const collapsedVi = collapseWhitespaceNfc(nameVi);
    const collapsedEn = collapseWhitespaceNfc(nameEn);
    if (!collapsedVi || !collapsedEn) return;
    newBusyRef.current = true;
    setNewPending(true);
    setNewFormAlert(null);
    void submitNewIngredientSuggestion({ nameVi: collapsedVi, nameEn: collapsedEn }, locale)
      .then(async (res) => {
        showReceipt(res.created);
        setNameVi('');
        setNameEn('');
        await loadList();
      })
      .catch((err) => setNewFormAlert(mapMemberErrorToAlert(err, { targetKind: 'new_ingredient' })))
      .finally(() => {
        newBusyRef.current = false;
        setNewPending(false);
      });
  }

  function handleRetryRename() {
    if (renameBusyRef.current || !selectedTarget) return;
    const collapsed = collapseWhitespaceNfc(renameValue);
    if (!collapsed) return;
    renameBusyRef.current = true;
    setRenamePending(true);
    setRenameFormAlert(null);
    void submitRenameSuggestion(
      {
        kind: renameKind,
        targetId: selectedTarget.id,
        lang: renameLang,
        value: collapsed,
      },
      locale,
    )
      .then(async (res) => {
        showReceipt(res.created);
        setSelectedTargetId('');
        setRenameValue('');
        await loadList();
      })
      .catch((err) =>
        setRenameFormAlert(
          mapMemberErrorToAlert(err, {
            targetKind: renameKind,
            targetId: selectedTarget.id,
          }),
        ),
      )
      .finally(() => {
        renameBusyRef.current = false;
        setRenamePending(false);
      });
  }

  function resolveItemTargetLabel(item: MemberSuggestionItem): string | null {
    if (!item.targetId) return null;
    if (item.kind === 'rename_ingredient') {
      const ing = ingredientById.get(item.targetId);
      return ing ? `${pickLocalizedName(ing, locale) ?? item.targetId} (${item.targetId})` : item.targetId;
    }
    if (item.kind === 'rename_unit') {
      const u = unitById.get(item.targetId);
      return u ? `${pickLocalizedName(u, locale) ?? item.targetId} (${item.targetId})` : item.targetId;
    }
    return item.targetId;
  }

  if (!member) {
    return (
      <section className="mx-auto flex w-full max-w-[880px] flex-col gap-6">
        <div className="flex flex-col gap-1.5">
          <h1 className="!m-0 font-display text-[28px] leading-[34px] font-extrabold text-black md:text-[38px] md:leading-[46px]">
            {cs.heading}
          </h1>
          <p className="!m-0 font-body text-base leading-6 text-ink-muted">{cs.subtitle}</p>
        </div>

        <Card className="flex flex-col gap-4 shadow-nb-lg" data-testid="suggestions-guest-card">
          <h2 className="!m-0 font-display text-xl font-bold text-black">{cs.guestTitle}</h2>
          <p className="!m-0 text-base text-ink-muted">{cs.guestHint}</p>
          <div>
            <Link
              href={loginHref}
              data-testid="suggestions-guest-login"
              className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-orange px-6 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover motion-safe:hover:[transform:translate(-2px,-2px)] motion-reduce:transition-none"
            >
              {cs.guestSignIn}
            </Link>
          </div>
        </Card>
      </section>
    );
  }

  return (
    <section className="mx-auto flex w-full max-w-[1120px] min-w-0 flex-col gap-6">
      <div className="flex flex-col gap-1.5">
        <h1 className="!m-0 font-display text-[28px] leading-[34px] font-extrabold text-black md:text-[38px] md:leading-[46px]">
          {cs.heading}
        </h1>
        <p className="!m-0 font-body text-base leading-6 text-ink-muted">{cs.subtitle}</p>
      </div>

      <div
        ref={receiptRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        data-testid="suggestion-receipt-status"
        className={receiptState ? 'focus:outline-none' : 'sr-only'}
      >
        {receiptState && (
          <MemberStatusBanner key={receiptState.seq} tone="success" message={receiptState.message} />
        )}
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        <Card className="flex min-w-0 flex-col gap-4 shadow-nb-lg">
          <h2 className="!m-0 font-display text-[22px] leading-[28px] font-bold text-black">
            {cs.newForm.title}
          </h2>

          <form
            onSubmit={handleNewIngredientSubmit}
            noValidate
            aria-busy={newPending || undefined}
            data-testid="new-ingredient-suggestion-form"
            className="flex min-w-0 flex-col gap-4"
          >
            <div className="flex flex-col gap-1">
              <Input
                id={`${uid}-new-vi`}
                name="nameVi"
                label={cs.newForm.nameViLabel}
                placeholder={cs.newForm.nameViPlaceholder}
                value={nameVi}
                readOnly={newPending}
                aria-describedby={`${uid}-new-vi-count`}
                onChange={(e) => {
                  setNameVi(e.target.value);
                  if (nameViError) setNameViError(undefined);
                }}
                error={nameViError}
              />
              <p
                id={`${uid}-new-vi-count`}
                className="!m-0 font-mono text-xs text-ink-muted"
              >
                {formatMessage(cs.counter, {
                  count: codePointLength(collapseWhitespaceNfc(nameVi)),
                  max: newMaxLen,
                })}
              </p>
            </div>

            <div className="flex flex-col gap-1">
              <Input
                id={`${uid}-new-en`}
                name="nameEn"
                label={cs.newForm.nameEnLabel}
                placeholder={cs.newForm.nameEnPlaceholder}
                value={nameEn}
                readOnly={newPending}
                aria-describedby={`${uid}-new-en-count`}
                onChange={(e) => {
                  setNameEn(e.target.value);
                  if (nameEnError) setNameEnError(undefined);
                }}
                error={nameEnError}
              />
              <p
                id={`${uid}-new-en-count`}
                className="!m-0 font-mono text-xs text-ink-muted"
              >
                {formatMessage(cs.counter, {
                  count: codePointLength(collapseWhitespaceNfc(nameEn)),
                  max: newMaxLen,
                })}
              </p>
            </div>

            {newFormAlert && (
              <SuggestionAlertBox
                alert={newFormAlert}
                locale={locale}
                cs={cs}
                ingredientById={ingredientById}
                loginHref={loginHref}
                onRetry={handleRetryNew}
              />
            )}

            <Button
              type="submit"
              variant="primary"
              aria-disabled={newPending}
              data-testid="new-ingredient-submit"
              className="w-full"
            >
              {newPending ? cs.newForm.submitting : cs.newForm.submit}
            </Button>
          </form>
        </Card>

        <Card className="flex min-w-0 flex-col gap-4 shadow-nb-lg">
          <h2 className="!m-0 font-display text-[22px] leading-[28px] font-bold text-black">
            {cs.renameForm.title}
          </h2>

          {!catalog ? (
            <p className="!m-0 rounded-nb border-2 border-black bg-paper px-3 py-2.5 text-sm text-ink">
              {cs.errors.catalogUnavailable}
            </p>
          ) : (
            <form
              onSubmit={handleRenameSubmit}
              noValidate
              aria-busy={renamePending || undefined}
              data-testid="rename-suggestion-form"
              className="flex min-w-0 flex-col gap-4"
            >
              <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                <legend className="mb-1 font-body text-[15px] leading-[22px] font-bold text-black">
                  {cs.renameForm.kindLabel}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {(['rename_ingredient', 'rename_unit'] as const).map((kind) => {
                    const active = renameKind === kind;
                    return (
                      <button
                        key={kind}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          if (renameBusyRef.current || active) return;
                          setRenameKind(kind);
                          setSelectedTargetId('');
                          setRenameTargetError(undefined);
                          setRenameValueError(undefined);
                          setRenameFormAlert(null);
                        }}
                        className={`inline-flex min-h-11 cursor-pointer items-center rounded-nb border-2 border-black px-3.5 py-2 font-mono text-xs font-bold text-black shadow-nb-sm ${
                          active ? 'bg-yellow' : 'bg-white'
                        }`}
                      >
                        {active ? '✓ ' : ''}
                        {kind === 'rename_ingredient'
                          ? cs.renameForm.kindIngredient
                          : cs.renameForm.kindUnit}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <div className="flex min-w-0 flex-col gap-2">
                <IngredientCombobox
                  locale={locale}
                  m={m}
                  mode="catalog"
                  inputId={`${uid}-rename-target`}
                  label={cs.renameForm.targetSearchLabel}
                  placeholder={
                    renameKind === 'rename_ingredient'
                      ? cs.renameForm.targetSearchPlaceholderIngredient
                      : cs.renameForm.targetSearchPlaceholderUnit
                  }
                  hint={null}
                  ingredients={selectableItems}
                  error={renameTargetError}
                  onSelect={(item) => {
                    setSelectedTargetId(item.id);
                    setRenameTargetError(undefined);
                    setRenameValueError(undefined);
                  }}
                />

                {selectedTarget && (
                  <div
                    data-testid="rename-selected-target"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-nb border-2 border-black bg-paper px-3 py-2 text-sm text-black"
                  >
                    <span className="min-w-0 break-words">
                      <strong>{cs.renameForm.selectedTargetLabel}</strong>{' '}
                      {pickLocalizedName(selectedTarget, locale) ?? selectedTarget.id}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (!renameBusyRef.current) setSelectedTargetId('');
                      }}
                      className="inline-flex min-h-11 cursor-pointer items-center rounded-nb border-2 border-black bg-white px-3 py-1 font-mono text-xs font-bold text-black"
                    >
                      {cs.renameForm.clearTarget}
                    </button>
                  </div>
                )}
              </div>

              <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
                <legend className="mb-1 font-body text-[15px] leading-[22px] font-bold text-black">
                  {cs.renameForm.langLabel}
                </legend>
                <div className="flex flex-wrap gap-3">
                  {(['vi', 'en'] as const).map((lang) => (
                    <label
                      key={lang}
                      className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-nb border-2 border-black px-3 py-1.5 font-mono text-xs font-bold text-black ${
                        renameLang === lang ? 'bg-yellow' : 'bg-white'
                      }`}
                    >
                      <input
                        type="radio"
                        name={`${uid}-rename-lang`}
                        value={lang}
                        checked={renameLang === lang}
                        onChange={() => {
                          if (!renameBusyRef.current) {
                            setRenameLang(lang);
                            setRenameValueError(undefined);
                          }
                        }}
                        className="size-11 shrink-0 cursor-pointer accent-black"
                      />
                      <span>{lang === 'vi' ? cs.renameForm.langVi : cs.renameForm.langEn}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              {currentTargetLangValue !== null && (
                <p
                  data-testid="rename-current-value"
                  className="!m-0 rounded-nb border-2 border-black bg-paper px-3 py-2 font-body text-sm text-ink wrap-anywhere"
                >
                  <strong>
                    {formatMessage(cs.renameForm.currentValueLabel, {
                      lang: renameLang.toUpperCase(),
                    })}
                  </strong>{' '}
                  {currentTargetLangValue}
                </p>
              )}

              <div className="flex flex-col gap-1">
                <Input
                  id={`${uid}-rename-value`}
                  name="value"
                  label={cs.renameForm.newValueLabel}
                  placeholder={cs.renameForm.newValuePlaceholder}
                  value={renameValue}
                  readOnly={renamePending}
                  aria-describedby={`${uid}-rename-value-count`}
                  onChange={(e) => {
                    setRenameValue(e.target.value);
                    if (renameValueError) setRenameValueError(undefined);
                  }}
                  error={renameValueError}
                />
                <p
                  id={`${uid}-rename-value-count`}
                  className="!m-0 font-mono text-xs text-ink-muted"
                >
                  {formatMessage(cs.counter, {
                    count: codePointLength(collapseWhitespaceNfc(renameValue)),
                    max: renameMaxLen,
                  })}
                </p>
              </div>

              {renameFormAlert && (
                <SuggestionAlertBox
                  alert={renameFormAlert}
                  locale={locale}
                  cs={cs}
                  ingredientById={ingredientById}
                  loginHref={loginHref}
                  onRetry={handleRetryRename}
                />
              )}

              <Button
                type="submit"
                variant="primary"
                aria-disabled={renamePending}
                data-testid="rename-suggestion-submit"
                className="w-full"
              >
                {renamePending ? cs.renameForm.submitting : cs.renameForm.submit}
              </Button>
            </form>
          )}
        </Card>
      </div>

      <section aria-labelledby={`${uid}-list-heading`} className="flex min-w-0 flex-col gap-4">
        <h2
          id={`${uid}-list-heading`}
          className="!m-0 font-display text-[22px] leading-[28px] font-bold text-black"
        >
          {cs.list.title}
        </h2>

        {loadingInitial && (
          <Card aria-busy="true" className="flex flex-col gap-3 p-4">
            <p className="!m-0 font-mono text-sm text-ink-muted">{cs.list.loading}</p>
            <div className="h-14 rounded-nb border-2 border-ink/30 bg-paper motion-safe:animate-pulse" />
            <div className="h-14 rounded-nb border-2 border-ink/30 bg-paper motion-safe:animate-pulse" />
          </Card>
        )}

        {listError && (
          <SuggestionAlertBox
            alert={listError}
            locale={locale}
            cs={cs}
            ingredientById={ingredientById}
            loginHref={loginHref}
            onRetry={() => void loadList()}
          />
        )}

        {!loadingInitial && !listError && items.length === 0 && (
          <Card className="p-5">
            <p className="!m-0 text-base text-ink-muted">{cs.list.empty}</p>
          </Card>
        )}

        {items.length > 0 && (
          <ul
            data-testid="my-suggestions-list"
            className="!m-0 grid min-w-0 list-none grid-cols-1 gap-4 !p-0"
          >
            {items.map((item) => {
              const targetLabel = resolveItemTargetLabel(item);
              const statusTone =
                item.status === 'accepted'
                  ? 'bg-green'
                  : item.status === 'open'
                    ? 'bg-yellow'
                    : item.status === 'rejected'
                      ? 'bg-error-bg border-red'
                      : 'bg-paper';

              return (
                <li key={item.id} className="min-w-0">
                  <Card className="flex min-w-0 flex-col gap-2.5 p-4 shadow-nb wrap-anywhere">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center rounded-nb border-2 border-black bg-white px-2.5 py-0.5 font-mono text-xs font-bold text-black">
                          {cs.list.kinds[item.kind]}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-0.5 font-mono text-xs font-bold text-black ${statusTone}`}
                        >
                          {cs.list.statuses[item.status]}
                        </span>
                      </div>
                      <time
                        dateTime={item.createdAt}
                        className="font-mono text-xs text-ink-muted"
                      >
                        {formatSuggestionRelativeTime(item.createdAt, locale, nowMs)}
                      </time>
                    </div>

                    {item.kind === 'new_ingredient' ? (
                      <div className="flex flex-col gap-1 text-base font-bold text-black">
                        <p className="!m-0 wrap-anywhere">
                          {cs.list.proposedVi} {item.proposedValue}
                        </p>
                        {item.proposedValueEn && (
                          <p className="!m-0 text-sm font-medium text-ink-muted wrap-anywhere">
                            {cs.list.proposedEn} {item.proposedValueEn}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="flex flex-col gap-1 text-black">
                        {targetLabel && (
                          <p className="!m-0 text-sm text-ink-muted wrap-anywhere">
                            {cs.list.targetLabel} {targetLabel}
                          </p>
                        )}
                        <p className="!m-0 text-base font-bold wrap-anywhere">
                          {item.proposedValue}
                          {item.lang && (
                            <span className="ml-2 font-mono text-xs font-normal text-ink-muted">
                              ({formatMessage(cs.list.langBadge, { lang: item.lang.toUpperCase() })})
                            </span>
                          )}
                        </p>
                      </div>
                    )}

                    {item.status === 'accepted' && item.approvedValue && (
                      <p className="!m-0 rounded-nb border-2 border-black bg-green/30 px-3 py-2 text-sm text-black wrap-anywhere">
                        <strong>{cs.list.approvedLabel}</strong> {item.approvedValue}
                      </p>
                    )}

                    {item.status === 'rejected' && item.decisionNote && (
                      <p className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 text-sm text-black wrap-anywhere">
                        <strong>{cs.list.decisionNoteLabel}</strong> {item.decisionNote}
                      </p>
                    )}

                    {item.status === 'obsolete' && (
                      <div className="flex flex-col gap-2 rounded-nb border-2 border-black bg-paper px-3 py-2.5 text-sm text-ink">
                        <p className="!m-0 wrap-anywhere">{cs.list.obsoleteExplanation}</p>
                        <div>
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => handleResubmit(item)}
                            className="px-4 py-2 text-xs"
                          >
                            {cs.list.resubmit}
                          </Button>
                        </div>
                      </div>
                    )}
                  </Card>
                </li>
              );
            })}
          </ul>
        )}

        {loadMoreError && (
          <SuggestionAlertBox
            alert={loadMoreError}
            locale={locale}
            cs={cs}
            ingredientById={ingredientById}
            loginHref={loginHref}
            onRetry={() => void loadList(nextCursor)}
          />
        )}

        {hasMore && nextCursor && (
          <div>
            <Button
              type="button"
              variant="secondary"
              aria-disabled={loadingMore}
              onClick={() => {
                if (!loadingMore) void loadList(nextCursor);
              }}
            >
              {loadingMore ? cs.list.loadingMore : cs.list.loadMore}
            </Button>
          </div>
        )}
      </section>
    </section>
  );
}
