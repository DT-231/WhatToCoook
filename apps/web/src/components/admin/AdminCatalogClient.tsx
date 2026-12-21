'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { AdminModal } from '@/components/admin/AdminModal';
import {
  addAliasTag,
  buildCatalogDraftKey,
  commitPendingAliasDraft,
  createClosedFormState,
  createEditItemFormState,
  createNewItemFormState,
  isCatalogFormDirty,
  mapServerCatalogFieldErrors,
  restoreCatalogFormWithDraft,
  updateFormNameField,
  validateCatalogFormClient,
  type CatalogFormFieldErrors,
  type CatalogFormState,
  type PersistedCatalogDraft,
} from '@/components/admin/catalogFormState';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Input } from '@/components/ui/Input';
import { Toast } from '@/components/ui/Toast';
import {
  createAdminCuisine,
  createAdminIngredient,
  createAdminUnit,
  deleteAdminCuisine,
  deleteAdminIngredient,
  deleteAdminUnit,
  formatCatalogInUseMessage,
  getAdminCuisine,
  getAdminIngredient,
  getAdminUnit,
  listAdminCuisines,
  listAdminIngredients,
  listAdminUnits,
  updateAdminCuisine,
  updateAdminIngredient,
  updateAdminUnit,
  type AdminCatalogIngredient,
  type AdminCatalogRef,
  type CatalogTab,
} from '@/lib/admin/catalog';
import { AdminApiError } from '@/lib/admin/clientAuth';
import { clearAdminDraft, readAdminDraft, writeAdminDraft } from '@/lib/admin/draftStore';
import { useRegisterUnsavedChanges, useUnsavedNavigation } from '@/lib/admin/unsavedChanges';
import { formatMessage, getAdminMessages } from '@/lib/i18n';

const PAGE_SIZE = 20;

const TAB_META: Record<
  CatalogTab,
  {
    label: string;
    heading: string;
    countSuffix: string;
    addLabel: string;
    searchPlaceholder: string;
    refHeader: string;
    refUnit: string;
    emptyText: string;
    emptyFilterText: string;
  }
> = (() => {
  const c = getAdminMessages().catalog;
  return {
    ingredients: {
      label: c.tabIngredients,
      heading: c.headingIngredients,
      countSuffix: c.countIngredients,
      addLabel: c.addIngredients,
      searchPlaceholder: c.searchIngredients,
      refHeader: c.refHeader,
      refUnit: c.refUnit,
      emptyText: c.emptyIngredients,
      emptyFilterText: c.emptyFilterIngredients,
    },
    units: {
      label: c.tabUnits,
      heading: c.headingUnits,
      countSuffix: c.countUnits,
      addLabel: c.addUnits,
      searchPlaceholder: c.searchUnits,
      refHeader: c.refHeader,
      refUnit: c.refUnit,
      emptyText: c.emptyUnits,
      emptyFilterText: c.emptyFilterUnits,
    },
    cuisines: {
      label: c.tabCuisines,
      heading: c.headingCuisines,
      countSuffix: c.countCuisines,
      addLabel: c.addCuisines,
      searchPlaceholder: c.searchCuisines,
      refHeader: c.cuisineRefHeader,
      refUnit: c.cuisineRefUnit,
      emptyText: c.emptyCuisines,
      emptyFilterText: c.emptyFilterCuisines,
    },
  };
})();

const TABS: readonly CatalogTab[] = ['ingredients', 'units', 'cuisines'];

type CatalogRow = AdminCatalogIngredient | AdminCatalogRef;

export function AdminCatalogClient() {
  const adm = getAdminMessages();
  const c = adm.catalog;
  const { requestLeave } = useUnsavedNavigation();

  const [tab, setTab] = useState<CatalogTab>('ingredients');
  const [searchInput, setSearchInput] = useState('');
  const [committedQuery, setCommittedQuery] = useState('');
  const [page, setPage] = useState(0);

  const [items, setItems] = useState<CatalogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const requestCounterRef = useRef(0);

  const [toast, setToast] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);
  const [defaultAvailableWarning, setDefaultAvailableWarning] = useState<string | null>(null);

  const [formState, setFormState] = useState<CatalogFormState>(() =>
    createClosedFormState('ingredients'),
  );
  const [fieldErrors, setFieldErrors] = useState<CatalogFormFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [staleConflict, setStaleConflict] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reloadingLatest, setReloadingLatest] = useState(false);
  const [pendingReloadItem, setPendingReloadItem] = useState<CatalogRow | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<CatalogRow | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const formDirty = isCatalogFormDirty(formState);
  const activeDraftKey = formState.open
    ? buildCatalogDraftKey(formState.tab, formState.mode, formState.targetId)
    : null;

  useEffect(() => {
    if (!activeDraftKey) return;
    if (formDirty) {
      const payload: PersistedCatalogDraft = {
        mode: formState.mode,
        tab: formState.tab,
        targetId: formState.targetId,
        baseVersion: formState.baseVersion,
        values: formState.values,
      };
      writeAdminDraft(activeDraftKey, payload);
    } else {
      clearAdminDraft(activeDraftKey);
    }
  }, [
    activeDraftKey,
    formDirty,
    formState.mode,
    formState.tab,
    formState.targetId,
    formState.baseVersion,
    formState.values,
  ]);

  const handleConfirmDiscardDraft = useCallback(() => {
    if (activeDraftKey) {
      clearAdminDraft(activeDraftKey);
    }
  }, [activeDraftKey]);

  useRegisterUnsavedChanges(formDirty, handleConfirmDiscardDraft);

  const triggerReload = useCallback(() => {
    setLoading(true);
    setLoadError(null);
    setReloadNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    const reqId = ++requestCounterRef.current;
    const params = {
      q: committedQuery || undefined,
      page,
      size: PAGE_SIZE,
    };

    const fetcher =
      tab === 'ingredients'
        ? listAdminIngredients(params)
        : tab === 'units'
          ? listAdminUnits(params)
          : listAdminCuisines(params);

    fetcher
      .then((res) => {
        if (reqId !== requestCounterRef.current) return;
        setItems(res.items);
        setTotal(res.total);
        setLoadError(null);
      })
      .catch((err) => {
        if (reqId !== requestCounterRef.current) return;
        const catalogAdm = getAdminMessages();
        if (err instanceof AdminApiError && err.status === 401) {
          setLoadError(catalogAdm.common.sessionExpiredReload);
          return;
        }
        setLoadError(
          err instanceof AdminApiError && err.status === 400
            ? err.detail
            : catalogAdm.catalog.loadError,
        );
      })
      .finally(() => {
        if (reqId === requestCounterRef.current) {
          setLoading(false);
        }
      });
  }, [tab, committedQuery, page, reloadNonce]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  function resetFormErrors() {
    setFieldErrors({});
    setFormError(null);
    setStaleConflict(false);
    setPendingReloadItem(null);
  }

  function applyPersistedDraftIfAny(nextState: CatalogFormState): CatalogFormState {
    const key = buildCatalogDraftKey(nextState.tab, nextState.mode, nextState.targetId);
    const persisted = readAdminDraft<unknown>(key, null);
    const restored = restoreCatalogFormWithDraft(nextState, persisted);
    if (restored.staleVersionConflict) {
      setStaleConflict(true);
      setFormError(restored.conflictMessage);
    }
    return restored.formState;
  }

  function handleTabChange(nextTab: CatalogTab) {
    if (nextTab === tab) return;
    requestLeave(() => {
      if (activeDraftKey) clearAdminDraft(activeDraftKey);
      setFormState(createClosedFormState(nextTab));
      resetFormErrors();
      setDefaultAvailableWarning(null);
      setSearchInput('');
      setCommittedQuery('');
      setPage(0);
      setTab(nextTab);
      setLoading(true);
      setLoadError(null);
    });
  }

  function handleOpenCreate(triggerEl?: HTMLElement | null) {
    requestLeave(() => {
      if (activeDraftKey) clearAdminDraft(activeDraftKey);
      resetFormErrors();
      const next = applyPersistedDraftIfAny(createNewItemFormState(tab));
      setFormState(next);
    }, triggerEl);
  }

  function handleOpenEdit(item: CatalogRow, triggerEl?: HTMLElement | null) {
    requestLeave(() => {
      if (activeDraftKey) clearAdminDraft(activeDraftKey);
      resetFormErrors();
      const next = applyPersistedDraftIfAny(createEditItemFormState(tab, item));
      setFormState(next);
    }, triggerEl);
  }

  function handleCancelForm(triggerEl?: HTMLElement | null) {
    requestLeave(() => {
      if (activeDraftKey) clearAdminDraft(activeDraftKey);
      resetFormErrors();
      setFormState(createClosedFormState(tab));
    }, triggerEl);
  }

  function handleAddAlias() {
    const res = addAliasTag(formState.values.aliases, formState.values.aliasDraft);
    if (res.error) {
      setFieldErrors((prev) => ({ ...prev, aliases: res.error }));
      return;
    }
    setFieldErrors((prev) => ({ ...prev, aliases: undefined }));
    setFormState((prev) => ({
      ...prev,
      values: { ...prev.values, aliases: res.nextAliases, aliasDraft: '' },
    }));
  }

  function handleAliasKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleAddAlias();
    }
  }

  function handleRemoveAlias(idx: number) {
    setFieldErrors((prev) => ({ ...prev, aliases: undefined }));
    setFormState((prev) => ({
      ...prev,
      values: {
        ...prev.values,
        aliases: prev.values.aliases.filter((_, i) => i !== idx),
      },
    }));
  }

  async function handleSaveForm(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;

    resetFormErrors();
    const clientErrors = validateCatalogFormClient(formState);
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      setFormError(c.validationError);
      return;
    }

    const committed =
      formState.tab === 'ingredients'
        ? commitPendingAliasDraft(formState.values)
        : { aliases: [] };
    if (committed.aliasDraftError) {
      setFieldErrors({ aliases: committed.aliasDraftError });
      setFormError(committed.aliasDraftError);
      return;
    }

    setSaving(true);
    try {
      const name = {
        vi: formState.values.nameVi.trim(),
        en: formState.values.nameEn.trim(),
      };
      let warnings: string[] = [];

      if (formState.tab === 'ingredients') {
        const payload = {
          ...(formState.mode === 'create' ? { id: formState.values.id.trim() } : {}),
          name,
          aliases: committed.aliases,
          defaultAvailable: formState.values.defaultAvailable,
          ...(formState.mode === 'edit' ? { version: formState.baseVersion ?? 0 } : {}),
        };
        const saved =
          formState.mode === 'create'
            ? await createAdminIngredient(payload)
            : await updateAdminIngredient(formState.targetId!, payload);
        warnings = saved.warnings ?? [];
      } else if (formState.tab === 'units') {
        const payload = {
          ...(formState.mode === 'create' ? { id: formState.values.id.trim() } : {}),
          name,
          ...(formState.mode === 'edit' ? { version: formState.baseVersion ?? 0 } : {}),
        };
        if (formState.mode === 'create') {
          await createAdminUnit(payload);
        } else {
          await updateAdminUnit(formState.targetId!, payload);
        }
      } else {
        const payload = {
          ...(formState.mode === 'create' ? { id: formState.values.id.trim() } : {}),
          name,
          ...(formState.mode === 'edit' ? { version: formState.baseVersion ?? 0 } : {}),
        };
        if (formState.mode === 'create') {
          await createAdminCuisine(payload);
        } else {
          await updateAdminCuisine(formState.targetId!, payload);
        }
      }

      if (activeDraftKey) clearAdminDraft(activeDraftKey);
      const savedLabel = name.vi;
      const wasCreate = formState.mode === 'create';
      setFormState(createClosedFormState(formState.tab));
      setDefaultAvailableWarning(warnings.length > 0 ? warnings.join(' ') : null);
      setToast({
        tone: 'success',
        message: wasCreate
          ? formatMessage(c.createSuccess, { name: savedLabel })
          : formatMessage(c.updateSuccess, { name: savedLabel }),
      });
      triggerReload();
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.status === 401) {
          setFormError(c.saveConflictSession);
          return;
        }
        if (err.code === 'STALE_VERSION') {
          setStaleConflict(true);
          setFormError(err.detail);
          return;
        }
        if (err.code === 'DUPLICATE_ID') {
          setFieldErrors({ id: err.detail });
          setFormError(err.detail);
          return;
        }
        const mapped = mapServerCatalogFieldErrors(err.errors);
        setFieldErrors(mapped);
        setFormError(err.detail);
      } else {
        setFormError(c.saveErrorFallback);
      }
    } finally {
      setSaving(false);
    }
  }

  function applyFreshItemToEditForm(freshItem: CatalogRow) {
    if (activeDraftKey) clearAdminDraft(activeDraftKey);
    resetFormErrors();
    setFormState(createEditItemFormState(tab, freshItem));
    setItems((prev) => prev.map((it) => (it.id === freshItem.id ? freshItem : it)));
    setToast({ tone: 'success', message: c.loadedLatestToast });
  }

  async function handleReloadLatestForEdit() {
    if (!formState.targetId || reloadingLatest || saving) return;
    setReloadingLatest(true);
    try {
      const freshItem =
        tab === 'ingredients'
          ? await getAdminIngredient(formState.targetId)
          : tab === 'units'
            ? await getAdminUnit(formState.targetId)
            : await getAdminCuisine(formState.targetId);

      setItems((prev) => prev.map((it) => (it.id === freshItem.id ? freshItem : it)));
      if (isCatalogFormDirty(formState)) {
        setPendingReloadItem(freshItem);
      } else {
        applyFreshItemToEditForm(freshItem);
      }
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.status === 401) {
          setFormError(c.reloadSessionError);
          return;
        }
        if (err.status === 404) {
          setFormError(c.reloadNotFoundError);
          return;
        }
        setFormError(err.detail);
      } else {
        setFormError(c.reloadErrorFallback);
      }
    } finally {
      setReloadingLatest(false);
    }
  }

  function handleSearchSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLoading(true);
    setLoadError(null);
    setPage(0);
    setCommittedQuery(searchInput.trim());
    setReloadNonce((n) => n + 1);
  }

  function handleClearSearch() {
    setLoading(true);
    setLoadError(null);
    setSearchInput('');
    setCommittedQuery('');
    setPage(0);
    setReloadNonce((n) => n + 1);
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleteError(null);
    setDeleting(true);
    const target = deleteTarget;
    try {
      if (tab === 'ingredients') {
        await deleteAdminIngredient(target.id);
      } else if (tab === 'units') {
        await deleteAdminUnit(target.id);
      } else {
        await deleteAdminCuisine(target.id);
      }
      setDeleteTarget(null);
      if (formState.open && formState.mode === 'edit' && formState.targetId === target.id) {
        if (activeDraftKey) clearAdminDraft(activeDraftKey);
        resetFormErrors();
        setFormState(createClosedFormState(tab));
      }
      setToast({
        tone: 'success',
        message: formatMessage(c.deleteSuccess, { name: target.name.vi }),
      });
      triggerReload();
    } catch (err) {
      if (err instanceof AdminApiError) {
        if (err.status === 401) {
          setDeleteError(adm.common.sessionExpiredAction);
          return;
        }
        if (err.code === 'IN_USE') {
          setDeleteError(
            formatCatalogInUseMessage(target.name.vi, err.recipeCount, err.detail),
          );
          triggerReload();
          return;
        }
        if (err.status === 404) {
          setDeleteError(c.deleteNotFound);
          triggerReload();
          return;
        }
        setDeleteError(err.detail);
      } else {
        setDeleteError(c.deleteErrorFallback);
      }
    } finally {
      setDeleting(false);
    }
  }

  const meta = TAB_META[tab];
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-1">
          <h1 className="!m-0 font-display text-xl leading-tight font-extrabold text-ink md:text-2xl">
            {meta.heading}
          </h1>
          <p className="!m-0 font-mono text-xs text-ink-muted">
            {loading ? adm.recipes.loadingList : `${total} ${meta.countSuffix}`}
          </p>
        </div>

        <Button
          type="button"
          onClick={(e) => handleOpenCreate(e.currentTarget)}
          className="w-full enabled:!bg-orange sm:w-auto"
        >
          {meta.addLabel}
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label={c.tabsLabel}>
        {TABS.map((t) => {
          const active = tab === t;
          return (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleTabChange(t)}
              className={[
                'inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-nb border-3 border-black px-4 py-2 font-mono text-sm font-bold text-black',
                active ? 'bg-yellow shadow-nb-sm' : 'bg-white hover:bg-paper',
              ].join(' ')}
            >
              {active && <span aria-hidden="true">✓</span>}
              <span>{TAB_META[t].label}</span>
            </button>
          );
        })}
      </div>

      {toast && <Toast tone={toast.tone} message={toast.message} />}

      {defaultAvailableWarning && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-nb border-3 border-ink bg-orange/25 px-4 py-3 text-sm text-ink shadow-nb-sm"
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <span
              aria-hidden="true"
              className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-orange font-mono text-xs font-bold text-ink"
            >
              !
            </span>
            <p className="!m-0 min-w-0 flex-1 break-words font-medium">
              {defaultAvailableWarning}
            </p>
          </div>
          <button
            type="button"
            aria-label={c.dismissWarning}
            onClick={() => setDefaultAvailableWarning(null)}
            className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-nb border-2 border-ink bg-white font-mono text-sm font-bold text-ink"
          >
            ×
          </button>
        </div>
      )}

      {formState.open && (
        <Card className="flex flex-col gap-4 shadow-nb">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="!m-0 font-display text-lg leading-tight font-extrabold text-ink">
              {formState.mode === 'create'
                ? meta.addLabel.replace(/^\+\s*/, '')
                : formatMessage(c.editTitle, { name: formState.baseline.nameVi })}
            </h2>
            {formState.mode === 'edit' && formState.targetId && (
              <span className="inline-flex items-center rounded-nb border-2 border-ink bg-paper px-2.5 py-1 font-mono text-xs font-bold text-ink">
                {formState.targetId} · v{formState.baseVersion ?? 0}
              </span>
            )}
          </div>

          {formError && (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-nb border-3 border-red bg-error-bg px-3.5 py-3 text-sm text-ink"
            >
              <div className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-red font-mono text-xs font-bold text-ink"
                >
                  !
                </span>
                <p className="!m-0 min-w-0 flex-1 break-words font-bold">{formError}</p>
              </div>
              {staleConflict && formState.mode === 'edit' && (
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={reloadingLatest || saving}
                    aria-busy={reloadingLatest || undefined}
                    onClick={() => void handleReloadLatestForEdit()}
                    className="px-3.5 py-2 text-xs"
                  >
                    {reloadingLatest ? c.reloadingLatest : adm.common.reloadLatest}
                  </Button>
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleSaveForm} noValidate className="flex flex-col gap-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {formState.mode === 'create' && (
                <Input
                  id="catalog-form-id"
                  label={c.idLabel}
                  placeholder={
                    tab === 'units'
                      ? c.idPlaceholderUnit
                      : tab === 'cuisines'
                        ? c.idPlaceholderCuisine
                        : c.idPlaceholderIngredient
                  }
                  value={formState.values.id}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setFieldErrors((prev) => ({ ...prev, id: undefined }));
                    setFormState((prev) => ({
                      ...prev,
                      idManuallyEdited: true,
                      values: { ...prev.values, id: nextId },
                    }));
                  }}
                  error={fieldErrors.id}
                  disabled={saving}
                />
              )}

              <Input
                id="catalog-form-name-vi"
                label={c.nameViLabel}
                placeholder={
                  tab === 'units'
                    ? c.nameViPlaceholderUnit
                    : tab === 'cuisines'
                      ? c.nameViPlaceholderCuisine
                      : c.nameViPlaceholderIngredient
                }
                value={formState.values.nameVi}
                onChange={(e) => {
                  setFieldErrors((prev) => ({ ...prev, nameVi: undefined }));
                  setFormState((prev) => updateFormNameField(prev, 'nameVi', e.target.value));
                }}
                error={fieldErrors.nameVi}
                disabled={saving}
              />

              <Input
                id="catalog-form-name-en"
                label={c.nameEnLabel}
                placeholder={
                  tab === 'units'
                    ? c.nameEnPlaceholderUnit
                    : tab === 'cuisines'
                      ? c.nameEnPlaceholderCuisine
                      : c.nameEnPlaceholderIngredient
                }
                value={formState.values.nameEn}
                onChange={(e) => {
                  setFieldErrors((prev) => ({ ...prev, nameEn: undefined }));
                  setFormState((prev) => updateFormNameField(prev, 'nameEn', e.target.value));
                }}
                error={fieldErrors.nameEn}
                disabled={saving}
              />
            </div>

            {tab === 'ingredients' && (
              <>
                <div className="flex flex-col gap-2">
                  <label
                    htmlFor="catalog-form-alias-input"
                    className="font-display text-sm leading-[normal] font-bold text-ink"
                  >
                    {c.aliasLabel}
                  </label>

                  <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
                    <input
                      id="catalog-form-alias-input"
                      type="text"
                      value={formState.values.aliasDraft}
                      onChange={(e) => {
                        setFieldErrors((prev) => ({ ...prev, aliases: undefined }));
                        const nextAlias = e.target.value;
                        setFormState((prev) => ({
                          ...prev,
                          values: { ...prev.values, aliasDraft: nextAlias },
                        }));
                      }}
                      onKeyDown={handleAliasKeyDown}
                      placeholder={c.aliasPlaceholder}
                      disabled={saving}
                      aria-invalid={fieldErrors.aliases ? true : undefined}
                      aria-describedby={fieldErrors.aliases ? 'catalog-form-aliases-error' : undefined}
                      className={[
                        'min-h-11 min-w-0 flex-1 rounded-nb border-3 bg-white px-3.5 py-2.5 text-base text-ink focus-visible:shadow-nb',
                        fieldErrors.aliases ? 'border-red' : 'border-ink',
                      ].join(' ')}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleAddAlias}
                      disabled={saving}
                      className="sm:shrink-0"
                    >
                      {c.addAliasButton}
                    </Button>
                  </div>

                  {fieldErrors.aliases && (
                    <p
                      id="catalog-form-aliases-error"
                      role="alert"
                      className="!m-0 rounded-nb bg-error-bg px-2.5 py-1 text-sm font-bold text-ink"
                    >
                      ⚠ {fieldErrors.aliases}
                    </p>
                  )}

                  {formState.values.aliases.length > 0 && (
                    <ul
                      aria-label={c.aliasListLabel}
                      className="m-0 flex list-none flex-wrap gap-2 p-0 pt-1"
                    >
                      {formState.values.aliases.map((alias, idx) => (
                        <li
                          key={`${alias}-${idx}`}
                          className="inline-flex min-h-11 max-w-full items-center gap-1.5 rounded-sm border-2 border-black bg-paper py-0.5 pr-0.5 pl-3 font-body text-sm font-bold text-black shadow-nb-sm"
                        >
                          <span className="min-w-0 break-all">{alias}</span>
                          <button
                            type="button"
                            aria-label={formatMessage(c.removeAlias, { alias })}
                            onClick={() => handleRemoveAlias(idx)}
                            disabled={saving}
                            className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-nb border-2 border-black bg-white font-mono text-sm font-bold text-black hover:bg-yellow"
                          >
                            ×
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <label className="inline-flex min-h-11 cursor-pointer items-start gap-3 rounded-nb border-2 border-ink bg-paper px-3.5 py-2.5">
                  <input
                    id="catalog-form-default-available"
                    type="checkbox"
                    checked={formState.values.defaultAvailable}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setFormState((prev) => ({
                        ...prev,
                        values: { ...prev.values, defaultAvailable: checked },
                      }));
                    }}
                    disabled={saving}
                    className="mt-0.5 size-5 shrink-0 cursor-pointer accent-ink"
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-display text-sm font-bold text-ink">
                      {c.defaultAvailableTitle}
                    </span>
                    <span className="text-xs text-ink-muted">
                      {c.defaultAvailableHint}
                    </span>
                  </span>
                </label>
              </>
            )}

            <p className="!m-0 text-xs text-ink-muted">
              {c.auditHint}
            </p>

            <div className="flex flex-wrap gap-2.5">
              <Button
                type="submit"
                disabled={saving}
                aria-busy={saving || undefined}
                className="enabled:!bg-orange"
              >
                {saving
                  ? adm.recipeForm.saving
                  : formState.mode === 'create'
                    ? meta.addLabel.replace(/^\+\s*/, '')
                    : adm.recipeForm.saveChanges}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={saving}
                onClick={(e) => handleCancelForm(e.currentTarget)}
              >
                {adm.common.cancel}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <form onSubmit={handleSearchSubmit} className="flex flex-col gap-2 sm:flex-row sm:gap-0">
        <label htmlFor="admin-catalog-search" className="sr-only">
          {meta.searchPlaceholder}
        </label>
        <input
          id="admin-catalog-search"
          type="search"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          placeholder={meta.searchPlaceholder}
          className="min-h-11 min-w-0 flex-1 rounded-nb border-3 border-ink bg-white px-3.5 py-2.5 text-base text-ink shadow-nb-sm focus-visible:shadow-nb sm:rounded-r-none"
        />
        <Button
          type="submit"
          variant="primary"
          className="sm:rounded-l-none sm:border-l-0"
        >
          {adm.common.search}
        </Button>
        {committedQuery && (
          <Button
            type="button"
            variant="secondary"
            onClick={handleClearSearch}
            className="sm:ml-2"
          >
            {adm.common.clearSearch}
          </Button>
        )}
      </form>

      {loading ? (
        <Card className="flex flex-col gap-3 p-4" aria-busy="true" aria-label={c.loadingAria}>
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="h-14 rounded-nb border-2 border-ink/30 bg-paper motion-safe:animate-pulse"
            />
          ))}
        </Card>
      ) : loadError ? (
        <Card>
          <ErrorState
            message={loadError}
            retryLabel={adm.common.retry}
            onRetry={() => triggerReload()}
          />
        </Card>
      ) : items.length === 0 ? (
        <Card className="flex flex-col items-center gap-4 text-center">
          <EmptyState message={committedQuery ? meta.emptyFilterText : meta.emptyText} />
          {committedQuery ? (
            <Button type="button" variant="secondary" onClick={handleClearSearch}>
              {adm.common.clearSearch}
            </Button>
          ) : (
            <Button
              type="button"
              onClick={(e) => handleOpenCreate(e.currentTarget)}
              className="enabled:!bg-orange"
            >
              {meta.addLabel}
            </Button>
          )}
        </Card>
      ) : (
        <>
          {/* Bảng desktop >= 1024px */}
          <div className="hidden overflow-hidden rounded-nb border-3 border-black bg-white shadow-nb lg:block">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b-3 border-black bg-yellow font-mono text-xs font-bold tracking-wider text-black uppercase">
                  <th scope="col" className="px-4 py-3">
                    {c.colNameVi}
                  </th>
                  <th scope="col" className="px-4 py-3">
                    {c.colNameEn}
                  </th>
                  <th scope="col" className="px-4 py-3">
                    {meta.refHeader}
                  </th>
                  <th scope="col" className="px-4 py-3 text-right">
                    {c.colActions}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y-2 divide-black">
                {items.map((item) => {
                  const isIng = tab === 'ingredients' && 'aliases' in item;
                  return (
                    <tr key={item.id} className="align-middle hover:bg-paper/45">
                      <td className="max-w-[340px] px-4 py-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-body text-base leading-snug font-bold break-words text-black">
                            {item.name.vi}
                          </span>
                          {isIng && item.defaultAvailable && (
                            <span className="inline-flex items-center rounded-nb border-2 border-black bg-green px-2 py-0.5 font-mono text-xs font-bold text-black">
                              {c.defaultBadge}
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-xs break-all text-ink-muted">
                          {item.id}
                        </div>
                        {isIng && item.aliases.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {item.aliases.map((alias) => (
                              <span
                                key={alias}
                                className="inline-flex items-center rounded-sm border-2 border-black/50 bg-paper px-2 py-0.5 font-body text-xs text-black"
                              >
                                {alias}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-sm font-medium text-ink">
                        {item.name.en}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-ink">
                        {item.recipeCount} {meta.refUnit}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap justify-end gap-2">
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={(e) => handleOpenEdit(item, e.currentTarget)}
                            className="px-3.5 py-2 text-sm shadow-nb-sm"
                          >
                            {c.editAction}
                          </Button>
                          <Button
                            type="button"
                            variant="danger"
                            onClick={() => {
                              setDeleteError(null);
                              setDeleteTarget(item);
                            }}
                            className="px-3.5 py-2 text-sm shadow-nb-sm"
                          >
                            {c.deleteAction}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Danh sách thẻ 375px / 768px */}
          <div className="divide-y-2 divide-black overflow-hidden rounded-nb border-3 border-black bg-white shadow-nb lg:hidden">
            {items.map((item) => {
              const isIng = tab === 'ingredients' && 'aliases' in item;
              return (
                <article key={item.id} className="flex flex-col gap-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <h2 className="!m-0 font-body text-base leading-snug font-bold break-words text-black">
                        {item.name.vi}
                      </h2>
                      <p className="!m-0 mt-0.5 font-mono text-xs break-all text-ink-muted">
                        {c.mobileNameEnPrefix} {item.name.en} · {item.id} · {item.recipeCount}{' '}
                        {meta.refUnit}
                      </p>
                    </div>
                    {isIng && item.defaultAvailable && (
                      <span className="inline-flex shrink-0 items-center rounded-nb border-2 border-black bg-green px-2.5 py-0.5 font-mono text-xs font-bold text-black">
                        {c.defaultBadge}
                      </span>
                    )}
                  </div>

                  {isIng && item.aliases.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {item.aliases.map((alias) => (
                        <span
                          key={alias}
                          className="inline-flex items-center rounded-sm border-2 border-black/50 bg-paper px-2.5 py-0.5 font-body text-xs text-black"
                        >
                          {alias}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={(e) => handleOpenEdit(item, e.currentTarget)}
                      className="px-3.5 py-2 text-sm shadow-nb-sm"
                    >
                      {c.editAction}
                    </Button>
                    <Button
                      type="button"
                      variant="danger"
                      onClick={() => {
                        setDeleteError(null);
                        setDeleteTarget(item);
                      }}
                      className="px-3.5 py-2 text-sm shadow-nb-sm"
                    >
                      {c.deleteAction}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <nav
              aria-label={c.paginationLabel}
              className="flex flex-wrap items-center justify-between gap-3 pt-1"
            >
              <p className="!m-0 font-mono text-xs text-ink-muted">
                {formatMessage(adm.common.pageSummary, {
                  page: page + 1,
                  totalPages,
                  total,
                  unit: c.unitLabel,
                })}
              </p>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={page === 0}
                  onClick={() => {
                    setLoading(true);
                    setLoadError(null);
                    setPage((p) => Math.max(0, p - 1));
                  }}
                  className="px-4 py-2 text-sm"
                >
                  {adm.common.prevPage}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={page + 1 >= totalPages}
                  onClick={() => {
                    setLoading(true);
                    setLoadError(null);
                    setPage((p) => p + 1);
                  }}
                  className="px-4 py-2 text-sm"
                >
                  {adm.common.nextPage}
                </Button>
              </div>
            </nav>
          )}
        </>
      )}

      <AdminModal
        open={Boolean(deleteTarget)}
        titleId="admin-catalog-delete-title"
        title={
          deleteTarget
            ? formatMessage(c.deleteTitle, { name: deleteTarget.name.vi })
            : c.deleteTitleFallback
        }
        onClose={() => {
          if (deleting) return;
          setDeleteError(null);
          setDeleteTarget(null);
        }}
        initialFocusId="admin-catalog-delete-cancel"
      >
        <div className="flex items-start gap-2.5 rounded-nb border-3 border-ink bg-paper px-3 py-2.5 text-sm text-ink">
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-mono text-xs font-bold text-ink"
          >
            !
          </span>
          <p className="!m-0 min-w-0 flex-1 break-words">
            {c.deleteWarning}
            {deleteTarget && deleteTarget.recipeCount > 0
              ? formatMessage(c.deleteRefCount, { count: deleteTarget.recipeCount })
              : ''}
          </p>
        </div>

        {deleteError && (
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
            <p className="!m-0 min-w-0 flex-1 break-words font-bold">{deleteError}</p>
          </div>
        )}

        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
          <Button
            type="button"
            variant="danger"
            disabled={deleting}
            aria-busy={deleting || undefined}
            onClick={() => void handleConfirmDelete()}
          >
            {deleting ? c.deleting : c.confirmDelete}
          </Button>
          <Button
            id="admin-catalog-delete-cancel"
            type="button"
            variant="secondary"
            disabled={deleting}
            onClick={() => {
              setDeleteError(null);
              setDeleteTarget(null);
            }}
          >
            {adm.common.cancel}
          </Button>
        </div>
      </AdminModal>

      <AdminModal
        open={Boolean(pendingReloadItem)}
        titleId="admin-catalog-reload-latest-title"
        title={c.reloadModalTitle}
        onClose={() => setPendingReloadItem(null)}
        initialFocusId="admin-catalog-reload-latest-cancel"
      >
        <div className="flex items-start gap-2.5 rounded-nb border-3 border-ink bg-paper px-3 py-2.5 text-sm text-ink">
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-mono text-xs font-bold text-ink"
          >
            !
          </span>
          <p className="!m-0 min-w-0 flex-1 break-words">
            {pendingReloadItem
              ? formatMessage(c.reloadModalBodyWithItem, {
                  name: pendingReloadItem.name.vi,
                  version: pendingReloadItem.version,
                })
              : c.reloadModalBodyGeneric}
          </p>
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
          <Button
            type="button"
            variant="danger"
            onClick={() => {
              if (pendingReloadItem) {
                applyFreshItemToEditForm(pendingReloadItem);
              }
            }}
          >
            {c.reloadModalConfirm}
          </Button>
          <Button
            id="admin-catalog-reload-latest-cancel"
            type="button"
            variant="secondary"
            onClick={() => setPendingReloadItem(null)}
          >
            {c.reloadModalKeep}
          </Button>
        </div>
      </AdminModal>
    </div>
  );
}
