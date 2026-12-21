'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from 'react';
import { AdminModal } from '@/components/admin/AdminModal';
import { PolicyMarkdownContent } from '@/components/policy/PolicyArticle';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Toast } from '@/components/ui/Toast';
import { AdminApiError } from '@/lib/admin/clientAuth';
import {
  clearAdminDraft,
  readRawAdminDraft,
  subscribeAdminDrafts,
  writeAdminDraft,
} from '@/lib/admin/draftStore';
import { useRegisterUnsavedChanges, useUnsavedNavigation } from '@/lib/admin/unsavedChanges';
import type { FieldError } from '@/lib/api/client';
import { formatMessage, getPolicyAdminMessages, type Locale } from '@/lib/i18n';
import { usePolicyAdminUiLocale } from '@/lib/policy/adminUiLocale';
import {
  getAdminPolicy,
  getAdminPolicyVersion,
  listAdminPolicyVersions,
  publishAdminPolicy,
  saveAdminPolicyDraft,
} from '@/lib/policy/api';
import {
  validatePolicyFormClient,
  type PolicyFieldErrors,
  type PolicyFormValues,
} from '@/lib/policy/markdown';
import {
  formatPolicyDate,
  formatPolicyDateTime,
  type AdminPolicyDetail,
  type AdminPolicyVersion,
  type PolicyType,
} from '@/lib/policy/types';

const HISTORY_PAGE_SIZE = 10;

export type PersistedPolicyDraft = {
  type: PolicyType;
  basePageVersion: number;
  values: PolicyFormValues;
};

export function buildPolicyDraftKey(type: PolicyType): string {
  return `policy:${type}`;
}

export function extractPolicyBaselineValues(detail: AdminPolicyDetail): PolicyFormValues {
  const source = detail.draft ?? detail.published;
  return {
    title: source?.title ?? '',
    bodyMarkdown: source?.bodyMarkdown ?? '',
    changeSummary: source?.changeSummary ?? '',
  };
}

export function isPolicyFormDirty(
  values: PolicyFormValues,
  baseline: PolicyFormValues,
): boolean {
  return (
    values.title !== baseline.title ||
    values.bodyMarkdown !== baseline.bodyMarkdown ||
    values.changeSummary !== baseline.changeSummary
  );
}

export function mapPolicyServerFieldErrors(errors: readonly FieldError[]): PolicyFieldErrors {
  const mapped: PolicyFieldErrors = {};
  for (const err of errors) {
    if (err.field === 'title' && !mapped.title) {
      mapped.title = err.message;
    } else if (err.field === 'bodyMarkdown' && !mapped.bodyMarkdown) {
      mapped.bodyMarkdown = err.message;
    } else if (err.field === 'changeSummary' && !mapped.changeSummary) {
      mapped.changeSummary = err.message;
    }
  }
  return mapped;
}

function isValidPersistedPolicyDraft(
  raw: unknown,
  expectedType: PolicyType,
): raw is PersistedPolicyDraft {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const candidate = raw as Partial<PersistedPolicyDraft>;
  if (candidate.type !== expectedType) return false;
  if (typeof candidate.basePageVersion !== 'number' || !Number.isInteger(candidate.basePageVersion)) {
    return false;
  }
  if (!candidate.values || typeof candidate.values !== 'object') return false;
  return (
    typeof candidate.values.title === 'string' &&
    typeof candidate.values.bodyMarkdown === 'string' &&
    typeof candidate.values.changeSummary === 'string'
  );
}

export function resolvePolicySubmitPageVersion(
  storedDraft: PersistedPolicyDraft | null,
  serverPageVersion: number,
): number {
  return storedDraft?.basePageVersion ?? serverPageVersion;
}

export function AdminPolicyEditorClient({
  type,
  initialDetail,
  initialUiLocale = 'vi',
}: {
  type: PolicyType;
  initialDetail: AdminPolicyDetail;
  initialUiLocale?: Locale;
}) {
  const router = useRouter();
  const { requestLeave } = useUnsavedNavigation();
  const { uiLocale, toggleUiLocale } = usePolicyAdminUiLocale(initialUiLocale);
  const p = getPolicyAdminMessages(uiLocale);

  const [serverDetail, setServerDetail] = useState<AdminPolicyDetail>(initialDetail);
  const baseline = useMemo(() => extractPolicyBaselineValues(serverDetail), [serverDetail]);

  const draftKey = buildPolicyDraftKey(type);
  const storedDraftRaw = useSyncExternalStore(
    subscribeAdminDrafts,
    () => readRawAdminDraft(draftKey),
    () => null,
  );
  const storedDraft = useMemo(() => {
    if (!storedDraftRaw) return null;
    try {
      const parsed = JSON.parse(storedDraftRaw) as unknown;
      return isValidPersistedPolicyDraft(parsed, type) ? parsed : null;
    } catch {
      return null;
    }
  }, [storedDraftRaw, type]);

  const values = storedDraft ? storedDraft.values : baseline;
  const dirty = isPolicyFormDirty(values, baseline);
  const submitPageVersion = resolvePolicySubmitPageVersion(storedDraft, serverDetail.pageVersion);
  const restoredVersionConflict =
    storedDraft !== null && storedDraft.basePageVersion !== serverDetail.pageVersion;

  const [fieldErrors, setFieldErrors] = useState<PolicyFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [staleConflict, setStaleConflict] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [reloadingLatest, setReloadingLatest] = useState(false);
  const [reloadConfirmOpen, setReloadConfirmOpen] = useState(false);
  const [pendingLatestDetail, setPendingLatestDetail] = useState<AdminPolicyDetail | null>(null);
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [previewUnsavedOpen, setPreviewUnsavedOpen] = useState(false);
  const [toast, setToast] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);

  const [historyItems, setHistoryItems] = useState<AdminPolicyVersion[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyReloadNonce, setHistoryReloadNonce] = useState(0);
  const historyReqRef = useRef(0);

  const [inspectedVersion, setInspectedVersion] = useState<AdminPolicyVersion | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const busy = savingDraft || publishing || reloadingLatest;

  const updateValues = useCallback(
    (updater: (prev: PolicyFormValues) => PolicyFormValues) => {
      const next = updater(values);
      if (isPolicyFormDirty(next, baseline)) {
        writeAdminDraft(draftKey, {
          type,
          basePageVersion: submitPageVersion,
          values: next,
        } satisfies PersistedPolicyDraft);
      } else {
        clearAdminDraft(draftKey);
      }
    },
    [baseline, draftKey, submitPageVersion, type, values],
  );

  const handleDiscardOnLeave = useCallback(() => {
    clearAdminDraft(draftKey);
  }, [draftKey]);

  useRegisterUnsavedChanges(dirty, handleDiscardOnLeave);

  useEffect(() => {
    const reqId = ++historyReqRef.current;
    listAdminPolicyVersions(type, historyPage, HISTORY_PAGE_SIZE)
      .then((res) => {
        if (reqId !== historyReqRef.current) return;
        setHistoryItems(res.items);
        setHistoryTotal(res.total);
        setHistoryError(null);
      })
      .catch(() => {
        if (reqId !== historyReqRef.current) return;
        setHistoryError(getPolicyAdminMessages(uiLocale).editor.historyLoadError);
      })
      .finally(() => {
        if (reqId === historyReqRef.current) {
          setHistoryLoading(false);
        }
      });
  }, [type, historyPage, historyReloadNonce, uiLocale]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const liveFieldErrors = validatePolicyFormClient(values, p.validation);
  const titleValid = !liveFieldErrors.title;
  const bodyValid = !liveFieldErrors.bodyMarkdown;

  function insertMarkdownSnippet(snippet: string) {
    const el = bodyTextareaRef.current;
    if (!el) {
      updateValues((prev) => ({
        ...prev,
        bodyMarkdown: prev.bodyMarkdown ? `${prev.bodyMarkdown}\n${snippet}` : snippet,
      }));
      return;
    }
    const start = el.selectionStart ?? values.bodyMarkdown.length;
    const end = el.selectionEnd ?? start;
    const before = values.bodyMarkdown.slice(0, start);
    const after = values.bodyMarkdown.slice(end);
    const needsLeadingNewline = before.length > 0 && !before.endsWith('\n');
    const inserted = `${needsLeadingNewline ? '\n' : ''}${snippet}`;
    const next = `${before}${inserted}${after}`;
    setFieldErrors((prev) => ({ ...prev, bodyMarkdown: undefined }));
    updateValues((prev) => ({ ...prev, bodyMarkdown: next }));
    requestAnimationFrame(() => {
      el.focus();
      const pos = before.length + inserted.length;
      el.setSelectionRange(pos, pos);
    });
  }

  function applyFreshServerDetail(fresh: AdminPolicyDetail, showToast = true) {
    clearAdminDraft(draftKey);
    setServerDetail(fresh);
    setFieldErrors({});
    setFormError(null);
    setStaleConflict(false);
    setPendingLatestDetail(null);
    setReloadConfirmOpen(false);
    setHistoryLoading(true);
    setHistoryPage(0);
    setHistoryReloadNonce((n) => n + 1);
    if (showToast) {
      setToast({ tone: 'success', message: p.editor.loadedLatestToast });
    }
  }

  async function handleReloadLatest() {
    if (busy) return;
    setReloadingLatest(true);
    try {
      const fresh = await getAdminPolicy(type);
      if (dirty) {
        setPendingLatestDetail(fresh);
        setReloadConfirmOpen(true);
      } else {
        applyFreshServerDetail(fresh, true);
      }
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setFormError(p.editor.sessionExpiredSave);
      } else {
        setFormError(p.editor.saveErrorGeneric);
      }
    } finally {
      setReloadingLatest(false);
    }
  }

  function validateBeforeSubmit(): PolicyFormValues | null {
    setFieldErrors({});
    setFormError(null);
    setStaleConflict(false);
    const clientErrs = validatePolicyFormClient(values, p.validation);
    if (Object.keys(clientErrs).length > 0) {
      setFieldErrors(clientErrs);
      setFormError(p.editor.validationSummary);
      return null;
    }
    return {
      title: values.title.trim(),
      bodyMarkdown: values.bodyMarkdown.replace(/\r\n/g, '\n').replace(/\r/g, '\n'),
      changeSummary: values.changeSummary.trim(),
    };
  }

  function handleSaveApiError(err: unknown) {
    if (err instanceof AdminApiError) {
      if (err.status === 401) {
        setFormError(p.editor.sessionExpiredSave);
        return;
      }
      if (err.code === 'STALE_VERSION') {
        setStaleConflict(true);
        setFormError(
          formatMessage(p.editor.conflictBanner, {
            baseVersion: submitPageVersion,
          }),
        );
        return;
      }
      const mapped = mapPolicyServerFieldErrors(err.errors);
      setFieldErrors(mapped);
      setFormError(err.detail || p.editor.saveErrorGeneric);
      return;
    }
    setFormError(p.editor.saveErrorGeneric);
  }

  async function performSaveDraft(): Promise<boolean> {
    const clean = validateBeforeSubmit();
    if (!clean || busy) return false;
    setSavingDraft(true);
    try {
      const updated = await saveAdminPolicyDraft(type, {
        version: submitPageVersion,
        title: clean.title,
        bodyMarkdown: clean.bodyMarkdown,
        changeSummary: clean.changeSummary || null,
      });
      applyFreshServerDetail(updated, false);
      setToast({ tone: 'success', message: p.editor.saveDraftSuccess });
      return true;
    } catch (err) {
      handleSaveApiError(err);
      return false;
    } finally {
      setSavingDraft(false);
    }
  }

  async function handleFormSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    await performSaveDraft();
  }

  function handleOpenPublishConfirm() {
    const clean = validateBeforeSubmit();
    if (!clean || busy) return;
    setPublishConfirmOpen(true);
  }

  async function handleConfirmPublish() {
    const clean = validateBeforeSubmit();
    if (!clean || busy) return;
    setPublishing(true);
    try {
      const updated = await publishAdminPolicy(type, {
        version: submitPageVersion,
        title: clean.title,
        bodyMarkdown: clean.bodyMarkdown,
        changeSummary: clean.changeSummary || null,
      });
      setPublishConfirmOpen(false);
      applyFreshServerDetail(updated, false);
      setToast({
        tone: 'success',
        message: formatMessage(p.editor.publishSuccess, {
          version: updated.published?.versionNumber ?? 1,
        }),
      });
    } catch (err) {
      setPublishConfirmOpen(false);
      handleSaveApiError(err);
    } finally {
      setPublishing(false);
    }
  }

  function handleOpenPreview() {
    const previewHref = `/admin/policies/${type}/preview`;
    if (dirty) {
      setPreviewUnsavedOpen(true);
      return;
    }
    router.push(previewHref);
  }

  async function handleSaveAndOpenPreview() {
    const ok = await performSaveDraft();
    if (ok) {
      setPreviewUnsavedOpen(false);
      router.push(`/admin/policies/${type}/preview`);
    } else {
      setPreviewUnsavedOpen(false);
    }
  }

  function handleDiscardUnsaved() {
    clearAdminDraft(draftKey);
    setFieldErrors({});
    setFormError(null);
    setStaleConflict(false);
  }

  async function handleInspectVersion(versionId: number) {
    setInspectLoading(true);
    try {
      const v = await getAdminPolicyVersion(type, versionId);
      setInspectedVersion(v);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 401) {
        setFormError(p.editor.sessionExpiredSave);
      } else {
        setToast({ tone: 'error', message: p.editor.historyLoadError });
      }
    } finally {
      setInspectLoading(false);
    }
  }

  const totalHistoryPages = Math.max(1, Math.ceil(historyTotal / HISTORY_PAGE_SIZE));
  const statusBadge = serverDetail.draft
    ? { label: p.editor.badgeDraft, cls: 'bg-yellow' }
    : serverDetail.published
      ? {
          label: formatMessage(p.editor.badgePublished, {
            version: serverDetail.published.versionNumber ?? 1,
          }),
          cls: 'bg-green',
        }
      : { label: p.editor.badgeEmpty, cls: 'bg-white' };

  const statusText = dirty
    ? p.editor.statusDirty
    : serverDetail.draft
      ? formatMessage(p.editor.statusSavedDraftAt, {
          time: formatPolicyDateTime(serverDetail.draft.updatedAt, uiLocale),
        })
      : p.editor.statusNotSaved;

  return (
    <div lang={uiLocale} className="mx-auto flex w-full max-w-[1040px] flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/admin/policies"
            onClick={(e) => {
              if (dirty) {
                e.preventDefault();
                requestLeave(() => {
                  clearAdminDraft(draftKey);
                  router.push('/admin/policies');
                }, e.currentTarget);
              }
            }}
            className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-white px-4 py-1 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
          >
            {p.editor.backToList}
          </Link>
          <span
            className={`inline-flex items-center rounded-nb border-2 border-black px-2.5 py-1 font-mono text-xs leading-[18px] font-bold text-black ${statusBadge.cls}`}
          >
            {statusBadge.label}
          </span>
          <span className="font-mono text-xs leading-[18px] font-medium text-ink-muted">
            {statusText}
          </span>
        </div>

        <Button
          type="button"
          variant="secondary"
          data-policy-ui-switch="true"
          aria-label={p.uiSwitchAria}
          onClick={toggleUiLocale}
          className="px-4 py-2 font-mono text-xs"
        >
          {p.uiSwitchLabel}
        </Button>
      </div>

      <h1 className="!m-0 font-display text-[26px] leading-[32px] font-extrabold text-black lg:text-[34px] lg:leading-[42px]">
        {formatMessage(p.editor.heading, { policy: p.types[type] })}
      </h1>

      <div className="flex flex-wrap items-start gap-2">
        <span className="inline-flex min-h-11 items-center rounded-nb border-2 border-black bg-yellow px-3.5 py-1 font-mono text-[13px] font-bold text-black shadow-nb-sm">
          ✓ {p.editor.tabEditor}
        </span>
        <Button
          type="button"
          variant="secondary"
          onClick={handleOpenPreview}
          disabled={busy}
          className="min-h-11 border-2 px-3.5 py-1 text-[13px] shadow-nb-sm"
        >
          {p.editor.tabPreview}
        </Button>
      </div>

      {toast && <Toast tone={toast.tone} message={toast.message} />}

      {dirty && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-nb border-3 border-black bg-yellow px-4 py-3 text-sm font-bold text-black shadow-nb-sm"
        >
          <span aria-hidden="true" className="font-mono">
            !
          </span>
          <p className="!m-0 min-w-0 flex-1">{p.editor.draftRestoredBanner}</p>
        </div>
      )}

      {(formError || restoredVersionConflict) && (
        <div
          role="alert"
          className="flex flex-col gap-2.5 rounded-nb border-3 border-red bg-error-bg px-4 py-3 text-sm text-ink"
        >
          <div className="flex items-start gap-2.5">
            <span
              aria-hidden="true"
              className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-black bg-red font-mono text-xs font-bold text-black"
            >
              !
            </span>
            <p className="!m-0 min-w-0 flex-1 break-words font-bold">
              {formError ??
                (restoredVersionConflict
                  ? formatMessage(p.editor.conflictWithServerBanner, {
                      baseVersion: storedDraft.basePageVersion,
                      serverVersion: serverDetail.pageVersion,
                    })
                  : null)}
            </p>
          </div>
          {(staleConflict || restoredVersionConflict) && (
            <div>
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                aria-busy={reloadingLatest || undefined}
                onClick={() => void handleReloadLatest()}
                className="px-3.5 py-2 text-xs"
              >
                {reloadingLatest ? p.editor.reloadingLatest : p.editor.reloadLatest}
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <form
          id="policy-editor-form"
          onSubmit={handleFormSubmit}
          noValidate
          className="flex min-w-0 flex-1 flex-col gap-4 rounded-nb border-3 border-black bg-white p-5 shadow-nb-lg"
        >
          <Input
            id="policy-title-input"
            label={p.editor.titleLabel}
            placeholder={p.editor.titlePlaceholder}
            value={values.title}
            onChange={(e) => {
              const next = e.target.value;
              setFieldErrors((prev) => ({ ...prev, title: undefined }));
              updateValues((prev) => ({ ...prev, title: next }));
            }}
            error={fieldErrors.title}
            disabled={busy}
          />

          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="policy-body-input"
                className="font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black"
              >
                {p.editor.bodyLabel}
              </label>
              <div
                role="group"
                aria-label={p.editor.toolbarGroup}
                className="flex flex-wrap items-center gap-1.5"
              >
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => insertMarkdownSnippet(p.editor.insertHeadingSample)}
                  className="inline-flex min-h-11 cursor-pointer items-center rounded-nb border-2 border-black bg-paper px-2.5 py-1 font-mono text-xs font-bold text-black hover:bg-yellow disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {p.editor.insertHeading}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => insertMarkdownSnippet(p.editor.insertListSample)}
                  className="inline-flex min-h-11 cursor-pointer items-center rounded-nb border-2 border-black bg-paper px-2.5 py-1 font-mono text-xs font-bold text-black hover:bg-yellow disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {p.editor.insertList}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => insertMarkdownSnippet(p.editor.insertLinkSample)}
                  className="inline-flex min-h-11 cursor-pointer items-center rounded-nb border-2 border-black bg-paper px-2.5 py-1 font-mono text-xs font-bold text-black hover:bg-yellow disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {p.editor.insertLink}
                </button>
              </div>
            </div>

            <textarea
              ref={bodyTextareaRef}
              id="policy-body-input"
              rows={11}
              value={values.bodyMarkdown}
              onChange={(e) => {
                const next = e.target.value;
                setFieldErrors((prev) => ({ ...prev, bodyMarkdown: undefined }));
                updateValues((prev) => ({ ...prev, bodyMarkdown: next }));
              }}
              placeholder={p.editor.bodyPlaceholder}
              disabled={busy}
              aria-invalid={fieldErrors.bodyMarkdown ? true : undefined}
              aria-describedby={
                fieldErrors.bodyMarkdown ? 'policy-body-error policy-body-hint' : 'policy-body-hint'
              }
              className={[
                'min-h-[220px] w-full rounded-nb border-3 bg-white px-3.5 py-2.5 font-body text-base leading-6 text-black shadow-nb-sm focus-visible:shadow-nb',
                fieldErrors.bodyMarkdown ? 'border-red' : 'border-ink',
              ].join(' ')}
            />
            <p id="policy-body-hint" className="!m-0 font-mono text-xs leading-[18px] text-ink-muted">
              {p.editor.bodyHint}
            </p>
            {fieldErrors.bodyMarkdown && (
              <p
                id="policy-body-error"
                role="alert"
                className="!m-0 rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm font-bold text-black"
              >
                ⚠ {fieldErrors.bodyMarkdown}
              </p>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="policy-summary-input"
              className="font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black"
            >
              {p.editor.summaryLabel}
            </label>
            <textarea
              id="policy-summary-input"
              rows={2}
              value={values.changeSummary}
              onChange={(e) => {
                const next = e.target.value;
                setFieldErrors((prev) => ({ ...prev, changeSummary: undefined }));
                updateValues((prev) => ({ ...prev, changeSummary: next }));
              }}
              placeholder={p.editor.summaryPlaceholder}
              disabled={busy}
              aria-invalid={fieldErrors.changeSummary ? true : undefined}
              aria-describedby={fieldErrors.changeSummary ? 'policy-summary-error' : undefined}
              className={[
                'min-h-[72px] w-full rounded-nb border-3 bg-white px-3.5 py-2.5 font-body text-base leading-6 text-black shadow-nb-sm focus-visible:shadow-nb',
                fieldErrors.changeSummary ? 'border-red' : 'border-ink',
              ].join(' ')}
            />
            {fieldErrors.changeSummary && (
              <p
                id="policy-summary-error"
                role="alert"
                className="!m-0 rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm font-bold text-black"
              >
                ⚠ {fieldErrors.changeSummary}
              </p>
            )}
          </div>
        </form>

        <aside className="flex w-full flex-col gap-5 lg:w-[340px] lg:shrink-0">
          <section className="flex flex-col gap-3 rounded-nb border-3 border-black bg-white p-5 shadow-nb-lg">
            <h2 className="!m-0 font-display text-xl leading-[26px] font-bold text-black">
              {p.editor.publishCardHeading}
            </h2>

            <ul className="!m-0 flex list-none flex-col gap-2.5 !p-0">
              <li className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className={`grid size-6 shrink-0 place-items-center border-2 border-black font-mono text-xs font-bold text-black ${titleValid ? 'bg-green' : 'bg-yellow'}`}
                >
                  {titleValid ? '✓' : '!'}
                </span>
                <span className="min-w-0 flex-1 font-body text-sm leading-[21px] text-black">
                  {titleValid ? p.editor.checkViTitleOk : p.editor.checkViTitleMissing}
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className={`grid size-6 shrink-0 place-items-center border-2 border-black font-mono text-xs font-bold text-black ${bodyValid ? 'bg-green' : 'bg-yellow'}`}
                >
                  {bodyValid ? '✓' : '!'}
                </span>
                <span className="min-w-0 flex-1 font-body text-sm leading-[21px] text-black">
                  {bodyValid ? p.editor.checkViBodyOk : p.editor.checkViBodyMissing}
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span
                  aria-hidden="true"
                  className="grid size-6 shrink-0 place-items-center border-2 border-black bg-green font-mono text-xs font-bold text-black"
                >
                  ✓
                </span>
                <span className="min-w-0 flex-1 font-body text-sm leading-[21px] text-black">
                  {p.editor.checkImmediate}
                </span>
              </li>
            </ul>

            <Button
              type="button"
              variant="primary"
              disabled={busy}
              aria-busy={publishing || undefined}
              onClick={handleOpenPublishConfirm}
              className="w-full px-5 py-2.5 text-sm"
            >
              {publishing ? p.editor.publishingButton : p.editor.publishButton}
            </Button>

            <Button
              type="submit"
              form="policy-editor-form"
              variant="secondary"
              disabled={busy}
              aria-busy={savingDraft || undefined}
              className="w-full px-5 py-2.5 text-sm"
            >
              {savingDraft ? p.editor.savingDraftButton : p.editor.saveDraftButton}
            </Button>

            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={handleOpenPreview}
              className="w-full px-5 py-2.5 text-sm"
            >
              {p.editor.previewButton}
            </Button>

            {dirty && (
              <Button
                type="button"
                variant="secondary"
                disabled={busy}
                onClick={handleDiscardUnsaved}
                className="w-full px-5 py-2.5 text-xs"
              >
                {p.editor.discardButton}
              </Button>
            )}

            <p className="!m-0 font-body text-[13px] leading-[19px] text-ink-muted">
              {serverDetail.published
                ? formatMessage(p.editor.publishHelpWithCurrent, {
                    version: serverDetail.published.versionNumber ?? 1,
                  })
                : p.editor.publishHelpFirst}
            </p>
          </section>

          <section className="flex flex-col gap-2.5 rounded-nb border-3 border-black bg-white p-5 shadow-nb">
            <h2 className="!m-0 font-display text-xl leading-[26px] font-bold text-black">
              {p.editor.historyHeading}
            </h2>

            {historyLoading && historyItems.length === 0 ? (
              <p className="!m-0 font-mono text-xs text-ink-muted">{p.editor.historyLoading}</p>
            ) : historyError ? (
              <div className="flex flex-col gap-2">
                <p className="!m-0 font-body text-xs font-bold text-black">{historyError}</p>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setHistoryLoading(true);
                    setHistoryReloadNonce((n) => n + 1);
                  }}
                  className="px-3 py-1.5 text-xs"
                >
                  {p.common.retry}
                </Button>
              </div>
            ) : historyItems.length === 0 ? (
              <p className="!m-0 font-body text-sm text-ink-muted">{p.editor.historyEmpty}</p>
            ) : (
              <>
                <ul className="!m-0 flex list-none flex-col gap-2 !p-0">
                  {historyItems.map((ver) => {
                    const chip =
                      ver.status === 'draft'
                        ? { label: p.editor.historyDraftChip, cls: 'bg-yellow' }
                        : ver.status === 'published'
                          ? { label: p.editor.historyPublishedChip, cls: 'bg-green' }
                          : { label: p.editor.historySupersededChip, cls: 'bg-white' };
                    return (
                      <li
                        key={ver.id}
                        className={`flex flex-wrap items-center justify-between gap-2 border-2 border-black px-2.5 py-2 ${ver.status === 'draft' ? 'bg-yellow/35' : 'bg-white'}`}
                      >
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                          <span className="font-mono text-[13px] font-bold text-black">
                            {ver.versionNumber ? `v${ver.versionNumber}` : '—'}
                          </span>
                          <span
                            className={`inline-flex items-center border-2 border-black px-2 py-0.5 font-mono text-[11px] font-bold text-black ${chip.cls}`}
                          >
                            {chip.label}
                          </span>
                          <span className="font-mono text-xs text-ink-muted">
                            {ver.effectiveFrom
                              ? formatPolicyDate(ver.effectiveFrom, uiLocale)
                              : formatPolicyDateTime(ver.updatedAt, uiLocale)}
                          </span>
                        </div>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={inspectLoading}
                          onClick={() => void handleInspectVersion(ver.id)}
                          className="min-h-11 border-2 px-3 py-1 text-xs shadow-nb-sm"
                        >
                          {p.editor.historyView}
                        </Button>
                      </li>
                    );
                  })}
                </ul>

                {historyTotal > HISTORY_PAGE_SIZE && (
                  <nav
                    aria-label={p.editor.historyPaginationLabel}
                    className="flex flex-wrap items-center justify-between gap-2 pt-1"
                  >
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={historyPage === 0 || historyLoading}
                      onClick={() => {
                        setHistoryLoading(true);
                        setHistoryPage((prev) => Math.max(0, prev - 1));
                      }}
                      className="px-3 py-1.5 text-xs"
                    >
                      {p.common.prevPage}
                    </Button>
                    <span className="font-mono text-xs text-ink-muted">
                      {formatMessage(p.common.pageSummary, {
                        page: historyPage + 1,
                        totalPages: totalHistoryPages,
                        total: historyTotal,
                        unit: p.editor.historyUnit,
                      })}
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={historyPage + 1 >= totalHistoryPages || historyLoading}
                      onClick={() => {
                        setHistoryLoading(true);
                        setHistoryPage((prev) => prev + 1);
                      }}
                      className="px-3 py-1.5 text-xs"
                    >
                      {p.common.nextPage}
                    </Button>
                  </nav>
                )}
              </>
            )}
          </section>
        </aside>
      </div>

      <AdminModal
        open={publishConfirmOpen}
        titleId="policy-publish-confirm-title"
        title={p.editor.publishConfirmTitle}
        closeLabel={p.common.closeDialog}
        onClose={() => {
          if (!publishing) setPublishConfirmOpen(false);
        }}
      >
        <p className="!m-0 font-body text-sm leading-6 text-ink">
          {serverDetail.published
            ? formatMessage(p.editor.publishConfirmBodyReplace, {
                version: serverDetail.published.versionNumber ?? 1,
              })
            : p.editor.publishConfirmBodyFirst}
        </p>
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <Button
            type="button"
            variant="secondary"
            disabled={publishing}
            onClick={() => setPublishConfirmOpen(false)}
          >
            {p.common.cancel}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={publishing}
            aria-busy={publishing || undefined}
            onClick={() => void handleConfirmPublish()}
          >
            {publishing ? p.editor.publishingButton : p.editor.publishConfirmButton}
          </Button>
        </div>
      </AdminModal>

      <AdminModal
        open={reloadConfirmOpen}
        titleId="policy-reload-confirm-title"
        title={p.editor.reloadConfirmTitle}
        closeLabel={p.common.closeDialog}
        onClose={() => setReloadConfirmOpen(false)}
      >
        <p className="!m-0 font-body text-sm leading-6 text-ink">{p.editor.reloadConfirmBody}</p>
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setReloadConfirmOpen(false)}
          >
            {p.editor.reloadKeepButton}
          </Button>
          <Button
            type="button"
            variant="danger"
            onClick={() => {
              if (pendingLatestDetail) {
                applyFreshServerDetail(pendingLatestDetail, true);
              }
            }}
          >
            {p.editor.reloadConfirmButton}
          </Button>
        </div>
      </AdminModal>

      <AdminModal
        open={previewUnsavedOpen}
        titleId="policy-preview-unsaved-title"
        title={p.editor.previewUnsavedTitle}
        closeLabel={p.common.closeDialog}
        onClose={() => setPreviewUnsavedOpen(false)}
      >
        <p className="!m-0 font-body text-sm leading-6 text-ink">{p.editor.previewUnsavedBody}</p>
        <div className="flex flex-wrap items-center justify-end gap-2.5">
          <Button
            type="button"
            variant="secondary"
            onClick={() => setPreviewUnsavedOpen(false)}
          >
            {p.editor.previewStay}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setPreviewUnsavedOpen(false);
              router.push(`/admin/policies/${type}/preview`);
            }}
          >
            {p.editor.previewOpenSaved}
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={savingDraft}
            onClick={() => void handleSaveAndOpenPreview()}
          >
            {savingDraft ? p.editor.savingDraftButton : p.editor.previewSaveAndOpen}
          </Button>
        </div>
      </AdminModal>

      <AdminModal
        open={Boolean(inspectedVersion)}
        titleId="policy-version-detail-title"
        title={p.editor.versionModalTitle}
        closeLabel={p.common.closeDialog}
        onClose={() => setInspectedVersion(null)}
        maxWidthClassName="max-w-[760px]"
      >
        {inspectedVersion && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1 rounded-nb border-2 border-black bg-paper p-3 font-mono text-xs text-ink">
              <p className="!m-0 font-bold">
                {inspectedVersion.versionNumber
                  ? formatMessage(p.editor.versionModalStatus, {
                      status:
                        inspectedVersion.status === 'published'
                          ? p.editor.historyPublishedChip
                          : p.editor.historySupersededChip,
                      versionNumber: `v${inspectedVersion.versionNumber}`,
                    })
                  : formatMessage(p.editor.versionModalDraftStatus, {
                      status: p.editor.historyDraftChip,
                    })}
              </p>
              <p className="!m-0">
                {formatMessage(p.editor.versionModalActorTime, {
                  createdBy: inspectedVersion.createdBy,
                  updatedAt: formatPolicyDateTime(inspectedVersion.updatedAt, uiLocale),
                })}
              </p>
              {inspectedVersion.publishedBy && (
                <p className="!m-0">
                  {formatMessage(p.editor.versionModalPublishedMeta, {
                    publishedBy: inspectedVersion.publishedBy,
                    effectiveFrom: formatPolicyDateTime(inspectedVersion.effectiveFrom, uiLocale),
                  })}
                </p>
              )}
              {inspectedVersion.changeSummary && (
                <p className="!m-0 break-words">
                  {p.editor.versionModalSummaryLabel} {inspectedVersion.changeSummary}
                </p>
              )}
            </div>

            <h3 lang="vi" className="!m-0 font-display text-xl font-extrabold text-black">
              {inspectedVersion.title}
            </h3>

            <div className="max-h-[340px] overflow-y-auto rounded-nb border-2 border-black bg-white p-4">
              <PolicyMarkdownContent bodyMarkdown={inspectedVersion.bodyMarkdown} />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5">
              <Link
                href={`/admin/policies/${type}/preview?versionId=${inspectedVersion.id}`}
                className="inline-flex min-h-11 items-center rounded-nb border-3 border-black bg-white px-4 py-2 font-mono text-xs font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
              >
                {p.editor.versionModalOpenFullPreview}
              </Link>
              <Button type="button" onClick={() => setInspectedVersion(null)}>
                {p.common.close}
              </Button>
            </div>
          </div>
        )}
      </AdminModal>
    </div>
  );
}
