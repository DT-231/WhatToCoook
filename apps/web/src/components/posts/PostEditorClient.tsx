'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { IngredientCombobox } from '@/components/kitchen/IngredientCombobox';
import { MemberStatusBanner } from '@/components/member/MemberUiParts';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Toast } from '@/components/ui/Toast';
import {
  UnsavedChangesProvider,
  useRegisterUnsavedChanges,
} from '@/lib/admin/unsavedChanges';
import type { FieldError } from '@/lib/api/client';
import { formatMessage, type Locale, type Messages } from '@/lib/i18n';
import type { PublicCatalog } from '@/lib/kitchen/catalog';
import { formatMemberErrorMessage, MemberApiError } from '@/lib/member/client';
import {
  createMemberPost,
  extractConflictLatestPost,
  getMemberPost,
  updateMemberPost,
} from '@/lib/posts/client';
import type { MemberPostDto, PostVisibility } from '@/lib/posts/types';
import {
  buildPostRecipeInput,
  countCodePoints,
  createEmptyPostEditorFields,
  createEmptyPostIngredientRow,
  createEmptyPostStepRow,
  hasEnteredRecipeContent,
  isPostEditorDirty,
  isValidPostVersion,
  parsePostVideoUrlPreview,
  POST_BODY_MAX_LENGTH,
  postEditorFieldsFromMemberPost,
  validatePostEditorFields,
  type PostEditorFields,
  type PostIngredientDraftRow,
} from '@/lib/posts/validation';
import { pickLocalizedName } from '@/lib/recipe/detail';
import {
  formatPostTimestamp,
  getVisibilityLabel,
  MemberReauthModal,
  VisibilitySelector,
} from './PostUiParts';

type Props = {
  mode: 'create' | 'edit';
  postId?: string;
  locale: Locale;
  m: Messages;
  catalog: PublicCatalog;
};

const EMPTY_SET = new Set<string>();

function mapFieldErrors(errors: readonly FieldError[]): Record<string, string> {
  const mapped: Record<string, string> = {};
  for (const err of errors) {
    const key = err.field.trim();
    if (key && !mapped[key]) {
      mapped[key] = err.message;
    }
  }
  return mapped;
}

function resolveFocusTargetId(field: string): string | null {
  if (field === 'body') return 'post-body-input';
  if (field === 'visibility') return 'post-visibility-public';
  if (field === 'video.url') return 'post-video-url';
  if (field === 'recipe.title') return 'post-recipe-title';
  if (field === 'recipe.language') return 'post-recipe-language';
  if (field === 'recipe.servings') return 'post-recipe-servings';
  if (field === 'recipe.ingredients') return 'post-ing-0-combobox';
  if (field === 'recipe.steps') return 'post-step-0-input';
  const ingMatch = /^recipe\.ingredients\[(\d+)\]\.(\w+)$/.exec(field);
  if (ingMatch) {
    const idx = ingMatch[1];
    const sub = ingMatch[2];
    if (sub === 'ingredientId') return `post-ing-${idx}-combobox`;
    if (sub === 'amountText') return `post-ing-${idx}-amount`;
    if (sub === 'unitId') return `post-ing-${idx}-unit`;
    if (sub === 'role') return `post-ing-${idx}-role`;
  }
  const stepMatch = /^recipe\.steps\[(\d+)\]$/.exec(field);
  if (stepMatch) {
    return `post-step-${stepMatch[1]}-input`;
  }
  return null;
}

function focusFirstError(errors: readonly FieldError[]) {
  if (typeof document === 'undefined' || errors.length === 0) return;
  for (const err of errors) {
    if (err.field === 'recipe.cuisineId') {
      const btn = document.querySelector<HTMLElement>('[data-cuisine-option]');
      if (btn) {
        btn.focus();
        return;
      }
    }
    if (err.field === 'visibility') {
      const btn =
        document.querySelector<HTMLElement>('[data-visibility-option][tabindex="0"]') ??
        document.querySelector<HTMLElement>('[data-visibility-option]');
      if (btn) {
        btn.focus();
        return;
      }
    }
    const targetId = resolveFocusTargetId(err.field);
    if (targetId) {
      const el = document.getElementById(targetId);
      if (el) {
        el.focus();
        return;
      }
    }
  }
}

function clearFieldKeys(
  prev: Record<string, string>,
  keys: readonly string[],
): Record<string, string> {
  let changed = false;
  const next = { ...prev };
  for (const k of keys) {
    if (k in next) {
      delete next[k];
      changed = true;
    }
  }
  return changed ? next : prev;
}

export function resolveEditPostLoadDecision(
  post: MemberPostDto,
): { kind: 'not_found' } | { kind: 'error' } | { kind: 'ready'; version: number } {
  if (!post.isAuthor || post.status === 'deleted') {
    return { kind: 'not_found' };
  }
  if (!isValidPostVersion(post.version)) {
    return { kind: 'error' };
  }
  return { kind: 'ready', version: post.version };
}

function PostEditorInner({ mode, postId, locale, m, catalog }: Props) {
  const router = useRouter();
  const pe = m.posts.editor;
  const defaultCuisineId = catalog.cuisines[0]?.id ?? '';

  const [loadState, setLoadState] = useState<'ready' | 'loading' | 'not_found' | 'error'>(
    mode === 'edit' ? 'loading' : 'ready',
  );
  const [postVersion, setPostVersion] = useState<number | null>(null);
  const [postStatus, setPostStatus] = useState<string>('published');
  const [hadServerRecipe, setHadServerRecipe] = useState<boolean>(false);
  const [hadServerVideo, setHadServerVideo] = useState<boolean>(false);

  const initialEmpty = useMemo(
    () => createEmptyPostEditorFields(locale, defaultCuisineId),
    [locale, defaultCuisineId],
  );
  const [savedSnapshot, setSavedSnapshot] = useState<PostEditorFields>(initialEmpty);
  const [form, setForm] = useState<PostEditorFields>(initialEmpty);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [disableModalOpen, setDisableModalOpen] = useState(false);
  const [conflictLatest, setConflictLatest] = useState<MemberPostDto | null>(null);
  const [reauthNeeded, setReauthNeeded] = useState(false);
  const [reauthModalOpen, setReauthModalOpen] = useState(false);
  const [toast, setToast] = useState<{ tone: 'success' | 'error'; message: string } | null>(null);

  const switchRef = useRef<HTMLButtonElement>(null);
  const inFlightRef = useRef(false);

  const applyLoadedPost = useCallback(
    (post: MemberPostDto) => {
      const decision = resolveEditPostLoadDecision(post);
      if (decision.kind !== 'ready') {
        setLoadState(decision.kind);
        return;
      }
      const nextFields = postEditorFieldsFromMemberPost(post, locale, defaultCuisineId);
      setPostVersion(decision.version);
      setPostStatus(post.status);
      setHadServerRecipe(Boolean(post.recipe));
      setHadServerVideo(Boolean(post.video));
      setSavedSnapshot(nextFields);
      setForm(nextFields);
      setFieldErrors({});
      setSubmitError(null);
      setConflictLatest(null);
      setLoadState('ready');
    },
    [locale, defaultCuisineId],
  );

  const handleEditFetchError = useCallback(
    (err: unknown) => {
      if (err instanceof MemberApiError && err.status === 404) {
        setLoadState('not_found');
        return;
      }
      if (err instanceof MemberApiError && err.status === 401) {
        router.replace(
          `/${locale}/login?next=${encodeURIComponent(`/${locale}/posts/${postId}/edit`)}&expired=1`,
        );
        return;
      }
      setLoadState('error');
    },
    [locale, postId, router],
  );

  useEffect(() => {
    if (mode !== 'edit' || !postId) return;
    let cancelled = false;
    void getMemberPost(postId, locale)
      .then((post) => {
        if (!cancelled) applyLoadedPost(post);
      })
      .catch((err: unknown) => {
        if (!cancelled) handleEditFetchError(err);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, postId, locale, applyLoadedPost, handleEditFetchError]);

  const handleRetryLoadEdit = useCallback(async () => {
    if (mode !== 'edit' || !postId) return;
    setLoadState('loading');
    try {
      const post = await getMemberPost(postId, locale);
      applyLoadedPost(post);
    } catch (err) {
      handleEditFetchError(err);
    }
  }, [mode, postId, locale, applyLoadedPost, handleEditFetchError]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const dirty = loadState === 'ready' && isPostEditorDirty(form, savedSnapshot);
  useRegisterUnsavedChanges(dirty);

  const bodyCodePoints = useMemo(() => countCodePoints(form.body), [form.body]);
  const videoPreview = useMemo(() => {
    const trimmed = form.videoUrl.trim();
    return trimmed ? parsePostVideoUrlPreview(trimmed) : null;
  }, [form.videoUrl]);

  function updateIngredient(index: number, patch: Partial<PostIngredientDraftRow>) {
    setForm((prev) => ({
      ...prev,
      ingredients: prev.ingredients.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    }));
    const keys = [`recipe.ingredients`, `recipe.ingredients[${index}]`];
    if ('ingredientId' in patch || 'uncommittedText' in patch) {
      keys.push(`recipe.ingredients[${index}].ingredientId`);
    }
    if ('amountText' in patch) keys.push(`recipe.ingredients[${index}].amountText`);
    if ('unitId' in patch) keys.push(`recipe.ingredients[${index}].unitId`);
    if ('role' in patch) keys.push(`recipe.ingredients[${index}].role`);
    setFieldErrors((prev) => clearFieldKeys(prev, keys));
    if (submitError) setSubmitError(null);
  }

  function handleToggleRecipe() {
    if (submitting) return;
    if (!form.recipeEnabled) {
      setForm((prev) => ({ ...prev, recipeEnabled: true }));
      return;
    }
    const needsConfirm = hasEnteredRecipeContent(form) || (mode === 'edit' && hadServerRecipe);
    if (needsConfirm) {
      setDisableModalOpen(true);
      return;
    }
    setForm((prev) => ({ ...prev, recipeEnabled: false }));
  }

  function handleConfirmDisableRecipe() {
    setDisableModalOpen(false);
    setForm((prev) => ({
      ...prev,
      recipeEnabled: false,
      recipeTitle: '',
      cuisineId: defaultCuisineId,
      servings: '',
      ingredients: [createEmptyPostIngredientRow()],
      steps: [createEmptyPostStepRow()],
    }));
    setFieldErrors((prev) => {
      const next: Record<string, string> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (!k.startsWith('recipe')) next[k] = v;
      }
      return next;
    });
    switchRef.current?.focus();
  }

  async function submitPost(overrideVersion?: number) {
    if (inFlightRef.current || submitting) return;
    setSubmitError(null);
    setReauthNeeded(false);

    const validationErrors = validatePostEditorFields(form, locale, catalog);
    if (validationErrors.length > 0) {
      setFieldErrors(mapFieldErrors(validationErrors));
      setSubmitError(m.msg.m06);
      focusFirstError(validationErrors);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    try {
      const trimmedVideo = form.videoUrl.trim();
      if (mode === 'create') {
        const created = await createMemberPost(
          {
            body: form.body,
            visibility: form.visibility,
            recipe: buildPostRecipeInput(form),
            video: trimmedVideo ? { url: trimmedVideo } : null,
          },
          locale,
        );
        setSavedSnapshot(form);
        router.push(`/${locale}/posts/${created.id}`);
        router.refresh();
        return;
      }

      if (!postId) return;
      const effectiveVersion = overrideVersion ?? postVersion;
      if (!isValidPostVersion(effectiveVersion)) {
        setSubmitError(m.msg.m03);
        return;
      }
      const videoChanged = trimmedVideo !== savedSnapshot.videoUrl.trim();
      const sendVideo = Boolean(trimmedVideo) && (videoChanged || overrideVersion !== undefined);
      const removeVideo = !trimmedVideo && (hadServerVideo || Boolean(conflictLatest?.video));
      const updated = await updateMemberPost(
        postId,
        {
          body: form.body,
          visibility: form.visibility,
          recipe: form.recipeEnabled ? buildPostRecipeInput(form) : null,
          removeRecipe: !form.recipeEnabled && hadServerRecipe,
          video: sendVideo ? { url: trimmedVideo } : null,
          removeVideo,
          version: effectiveVersion,
        },
        locale,
      );
      setSavedSnapshot(form);
      setConflictLatest(null);
      router.push(`/${locale}/posts/${updated.id}`);
      router.refresh();
    } catch (err) {
      if (err instanceof MemberApiError) {
        if (err.status === 401) {
          setReauthNeeded(true);
          setSubmitError(pe.reauthRequiredNotice);
          setReauthModalOpen(true);
          return;
        }
        if (err.status === 409) {
          let latest = extractConflictLatestPost(err);
          if (!latest && postId) {
            try {
              latest = await getMemberPost(postId, locale);
            } catch {
              latest = null;
            }
          }
          setConflictLatest(latest);
          setSubmitError(m.msg.m09);
          return;
        }
        if (err.status === 400 && err.errors.length > 0) {
          setFieldErrors(mapFieldErrors(err.errors));
          setSubmitError(m.msg.m06);
          focusFirstError(err.errors);
          return;
        }
        setSubmitError(formatMemberErrorMessage(err, locale));
        return;
      }
      setSubmitError(m.member.common.connectionFailed);
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  }

  function handleLoadConflictLatest() {
    if (!conflictLatest) return;
    if (!isValidPostVersion(conflictLatest.version)) {
      setSubmitError(m.msg.m03);
      return;
    }
    const nextFields = postEditorFieldsFromMemberPost(conflictLatest, locale, defaultCuisineId);
    setPostVersion(conflictLatest.version);
    setPostStatus(conflictLatest.status);
    setHadServerRecipe(Boolean(conflictLatest.recipe));
    setHadServerVideo(Boolean(conflictLatest.video));
    setForm(nextFields);
    setSavedSnapshot(nextFields);
    setConflictLatest(null);
    setFieldErrors({});
    setSubmitError(null);
    setToast({ tone: 'success', message: pe.conflictLoadedToast });
  }

  if (loadState === 'loading') {
    return (
      <div className="mx-auto flex w-full max-w-[880px] flex-col gap-5" aria-busy="true">
        <p className="m-0 font-mono text-sm font-bold text-ink-muted">{pe.loadingEdit}</p>
        <div className="h-44 rounded-nb border-3 border-black bg-white p-6 shadow-nb motion-safe:animate-pulse" />
        <div className="h-32 rounded-nb border-3 border-black bg-white p-6 shadow-nb motion-safe:animate-pulse" />
      </div>
    );
  }

  if (loadState === 'not_found') {
    return (
      <ErrorPageTemplate
        symbol="?"
        errorKind="404"
        data-post-not-found="true"
        title={m.msg.m04}
        description={m.posts.detail.notFoundHint}
        primaryLink={{ href: `/${locale}/my-posts`, label: m.posts.detail.goMyPosts }}
        secondaryLink={{ href: `/${locale}`, label: m.posts.detail.goHome }}
      />
    );
  }

  if (loadState === 'error') {
    return (
      <ErrorPageTemplate
        symbol="!"
        errorKind="temporary"
        title={pe.loadEditErrorTitle}
        description={m.msg.m03}
        retryLabel={m.common.retry}
        onRetry={() => void handleRetryLoadEdit()}
        secondaryLink={{ href: `/${locale}/my-posts`, label: m.posts.detail.goMyPosts }}
      />
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-7">
      {toast && (
        <div className="fixed right-4 bottom-4 z-40 max-w-md">
          <Toast message={toast.message} tone={toast.tone} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Link
          href={`/${locale}/my-posts`}
          className="inline-flex min-h-11 items-center justify-center rounded-nb border-2 border-black bg-white px-4 py-2 font-mono text-[13px] font-bold text-black no-underline shadow-nb-sm hover:bg-yellow"
        >
          {pe.backToMyPosts}
        </Link>
      </div>

      <header className="flex flex-col gap-1.5">
        <h1 className="!m-0 font-display text-[28px] leading-[34px] font-extrabold text-black md:text-[38px] md:leading-[46px]">
          {mode === 'create' ? pe.createHeading : pe.editHeading}
        </h1>
        <p className="!m-0 font-body text-base leading-6 text-ink-muted">
          {mode === 'create' ? pe.createSubtitle : pe.editSubtitle}
        </p>
      </header>

      {mode === 'edit' && postStatus === 'hidden' && (
        <MemberStatusBanner tone="warning" message={pe.hiddenEditNotice} />
      )}

      {conflictLatest && (
        <Card
          role="alert"
          data-testid="post-conflict-banner"
          className="flex flex-col gap-3 border-red bg-error-bg shadow-nb"
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center rounded-nb border-2 border-ink bg-red px-2.5 py-1 font-body text-xs font-semibold text-ink">
              {pe.conflictBadge}
            </span>
            <p className="!m-0 font-display text-base font-extrabold text-ink">{m.msg.m09}</p>
          </div>

          <p className="!m-0 font-body text-sm leading-normal text-ink">
            {formatMessage(pe.conflictDescription, {
              updatedAt: formatPostTimestamp(conflictLatest.updatedAt, locale),
            })}
          </p>

          <div className="flex flex-col gap-2 rounded-nb border-2 border-ink bg-white p-3.5">
            <p className="!m-0 font-mono text-xs font-bold text-ink-muted uppercase">
              {pe.conflictLatestPreviewLabel}
            </p>
            {conflictLatest.status === 'hidden' ? (
              <p className="!m-0 text-sm font-bold text-ink">{pe.conflictLatestHidden}</p>
            ) : (
              <>
                <p className="!m-0 whitespace-pre-wrap break-words font-body text-sm text-ink">
                  {conflictLatest.body ?? ''}
                </p>
                <p className="!m-0 font-mono text-xs text-ink-muted">
                  {formatMessage(pe.conflictLatestVisibility, {
                    visibility: getVisibilityLabel(conflictLatest.visibility, m),
                  })}
                </p>
                <p className="!m-0 font-mono text-xs text-ink-muted">
                  {conflictLatest.recipe
                    ? formatMessage(pe.conflictLatestRecipe, {
                        title: conflictLatest.recipe.title,
                        ingredients: conflictLatest.recipe.ingredients.length,
                        steps: conflictLatest.recipe.steps.length,
                      })
                    : pe.conflictLatestNoRecipe}
                </p>
                <p className="!m-0 font-mono text-xs break-all text-ink-muted">
                  {conflictLatest.video
                    ? formatMessage(pe.conflictLatestVideo, {
                        provider:
                          conflictLatest.video.provider === 'youtube'
                            ? m.posts.detail.videoProviderYoutube
                            : m.posts.detail.videoProviderTiktok,
                        sourceUrl: conflictLatest.video.sourceUrl,
                      })
                    : pe.conflictLatestNoVideo}
                </p>
              </>
            )}
          </div>

          <div className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="primary"
              disabled={submitting}
              data-testid="conflict-load-latest-btn"
              onClick={handleLoadConflictLatest}
            >
              {pe.conflictLoadLatest}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={submitting || !isValidPostVersion(conflictLatest.version)}
              data-testid="conflict-save-mine-btn"
              onClick={() => {
                if (isValidPostVersion(conflictLatest.version)) {
                  void submitPost(conflictLatest.version);
                }
              }}
            >
              {pe.conflictSaveMine}
            </Button>
          </div>
        </Card>
      )}

      {submitError && !conflictLatest && (
        <div
          role="alert"
          data-testid="post-submit-error-banner"
          className="flex flex-col gap-2.5 rounded-nb border-3 border-red bg-error-bg px-4 py-3 text-sm text-ink shadow-nb-sm"
        >
          <div className="flex items-start gap-2.5">
            <span
              aria-hidden="true"
              className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-red font-mono text-xs font-bold text-ink"
            >
              !
            </span>
            <div className="min-w-0 flex-1">
              <p className="!m-0 font-bold break-words text-ink">{submitError}</p>
              <p className="!m-0 mt-1 text-xs text-ink-muted">{pe.errorPreservedHint}</p>
            </div>
          </div>
          {reauthNeeded && (
            <div>
              <Button
                type="button"
                variant="primary"
                onClick={() => setReauthModalOpen(true)}
              >
                {pe.reauthButton}
              </Button>
            </div>
          )}
        </div>
      )}

      <form
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          void submitPost();
        }}
        noValidate
        className="flex flex-col gap-6"
      >
        {/* Nội dung bài */}
        <Card className="flex flex-col gap-3 shadow-nb-lg">
          <h2 className="!m-0 font-display text-[22px] leading-[28px] font-bold text-black">
            {pe.bodyCardTitle}
          </h2>
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="post-body-input"
              className="font-body text-[15px] leading-[22px] font-bold text-black"
            >
              {pe.bodyLabel}
            </label>
            <textarea
              id="post-body-input"
              name="body"
              rows={4}
              value={form.body}
              placeholder={pe.bodyPlaceholder}
              disabled={submitting}
              aria-invalid={fieldErrors.body ? true : undefined}
              aria-describedby={
                [
                  'post-body-count',
                  fieldErrors.body ? 'post-body-error' : null,
                ]
                  .filter(Boolean)
                  .join(' ')
              }
              onChange={(e) => {
                setForm((prev) => ({ ...prev, body: e.target.value }));
                if (fieldErrors.body) {
                  setFieldErrors((prev) => clearFieldKeys(prev, ['body']));
                }
                if (submitError) setSubmitError(null);
              }}
              className={[
                'min-h-[112px] w-full rounded-nb border-3 bg-white px-3 py-2.5 font-body text-base leading-relaxed text-black shadow-nb-sm focus-visible:shadow-nb',
                fieldErrors.body ? 'border-red' : 'border-ink',
              ].join(' ')}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span id="post-body-count" className="font-mono text-xs text-ink-muted">
                {formatMessage(pe.charCount, {
                  count: bodyCodePoints,
                  max: POST_BODY_MAX_LENGTH,
                })}
              </span>
            </div>
            {fieldErrors.body && (
              <p
                id="post-body-error"
                className="!m-0 rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm text-ink"
              >
                ⚠ {fieldErrors.body}
              </p>
            )}
          </div>
        </Card>

        {/* Link video YouTube/TikTok (tùy chọn) */}
        <Card className="flex flex-col gap-3 shadow-nb">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="!m-0 font-display text-[22px] leading-[28px] font-bold text-black">
              {pe.videoCardTitle}
            </h2>
            {form.videoUrl.length > 0 && (
              <button
                type="button"
                disabled={submitting}
                data-testid="clear-video-url-btn"
                onClick={() => {
                  setForm((prev) => ({ ...prev, videoUrl: '' }));
                  setFieldErrors((prev) => clearFieldKeys(prev, ['video.url']));
                  if (submitError) setSubmitError(null);
                }}
                className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black bg-white px-3 font-mono text-xs font-bold text-ink hover:bg-error-bg disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
              >
                {pe.videoClearButton}
              </button>
            )}
          </div>

          <Input
            id="post-video-url"
            name="video.url"
            type="url"
            label={pe.videoUrlLabel}
            placeholder={pe.videoUrlPlaceholder}
            value={form.videoUrl}
            onChange={(e) => {
              setForm((prev) => ({ ...prev, videoUrl: e.target.value }));
              if (fieldErrors['video.url']) {
                setFieldErrors((prev) => clearFieldKeys(prev, ['video.url']));
              }
              if (submitError) setSubmitError(null);
            }}
            error={fieldErrors['video.url']}
            disabled={submitting}
          />

          <p className="!m-0 font-body text-sm text-ink-muted">{pe.videoUrlHint}</p>

          {videoPreview?.ok && !fieldErrors['video.url'] && (
            <p
              data-testid="post-video-preview-badge"
              data-video-provider={videoPreview.provider}
              data-video-embeddable={videoPreview.embeddable ? 'true' : 'false'}
              className="!m-0 inline-flex w-fit items-center rounded-nb border-2 border-black bg-yellow px-3 py-1 font-mono text-xs font-bold text-black"
            >
              ✓{' '}
              {videoPreview.provider === 'youtube'
                ? pe.videoPreviewYoutube
                : videoPreview.embeddable
                  ? pe.videoPreviewTiktok
                  : pe.videoPreviewTiktokShort}
            </p>
          )}
        </Card>

        {/* Quyền hiển thị */}
        <Card className="flex flex-col gap-3 shadow-nb">
          <VisibilitySelector
            value={form.visibility}
            onChange={(visibility: PostVisibility) => {
              setForm((prev) => ({ ...prev, visibility }));
              if (fieldErrors.visibility) {
                setFieldErrors((prev) => clearFieldKeys(prev, ['visibility']));
              }
            }}
            m={m}
            disabled={submitting}
            error={fieldErrors.visibility}
            errorId="post-visibility-error"
          />
        </Card>

        {/* Công tắc Thêm công thức */}
        <Card className="flex flex-col gap-2.5 shadow-nb">
          <div className="flex min-h-12 items-center gap-3">
            <span id="post-recipe-toggle-label" className="flex-1 font-body text-base font-bold text-black">
              {pe.toggleLabel}
            </span>
            <button
              ref={switchRef}
              type="button"
              role="switch"
              aria-checked={form.recipeEnabled}
              aria-labelledby="post-recipe-toggle-label"
              disabled={submitting}
              data-testid="toggle-recipe-switch"
              onClick={handleToggleRecipe}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2.5 rounded-nb px-1 py-1"
            >
              <span
                aria-hidden="true"
                className={[
                  'flex h-[34px] w-16 items-center border-3 border-black p-[3px]',
                  form.recipeEnabled ? 'justify-end bg-yellow' : 'justify-start bg-white',
                ].join(' ')}
              >
                <span className="block size-[22px] bg-black" />
              </span>
              <span className="font-mono text-xs font-bold text-black">
                {form.recipeEnabled ? pe.toggleOn : pe.toggleOff}
              </span>
            </button>
          </div>
          <p className="!m-0 font-body text-sm text-ink-muted">
            {form.recipeEnabled ? pe.toggleOnHint : pe.toggleOffHint}
          </p>
        </Card>

        {/* Phần công thức (tùy chọn) */}
        {form.recipeEnabled && (
          <>
            <Card className="flex flex-col gap-4 shadow-nb-lg">
              <h2 className="!m-0 font-display text-[22px] leading-[28px] font-bold text-black">
                {pe.sectionGeneral}
              </h2>

              <Input
                id="post-recipe-title"
                name="recipe.title"
                label={pe.recipeTitleLabel}
                placeholder={pe.recipeTitlePlaceholder}
                value={form.recipeTitle}
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, recipeTitle: e.target.value }));
                  setFieldErrors((prev) => clearFieldKeys(prev, ['recipe.title']));
                }}
                error={fieldErrors['recipe.title']}
                disabled={submitting}
              />

              <div className="flex flex-col gap-2">
                <span className="font-body text-[15px] font-bold text-black">
                  {pe.cuisineLabel}
                </span>
                <div
                  role="group"
                  aria-label={pe.cuisineLabel}
                  className="flex flex-wrap gap-2"
                >
                  {catalog.cuisines.map((c) => {
                    const selected = form.cuisineId === c.id;
                    const label = pickLocalizedName(c, locale) ?? c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        data-cuisine-option={c.id}
                        aria-pressed={selected}
                        disabled={submitting}
                        onClick={() => {
                          setForm((prev) => ({ ...prev, cuisineId: c.id }));
                          setFieldErrors((prev) => clearFieldKeys(prev, ['recipe.cuisineId']));
                        }}
                        className={[
                          'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black px-4 py-1 font-mono text-sm shadow-nb-sm',
                          selected ? 'bg-yellow font-bold text-black' : 'bg-white font-medium text-black hover:bg-paper',
                        ].join(' ')}
                      >
                        {selected ? `✓ ${label}` : label}
                      </button>
                    );
                  })}
                </div>
                {fieldErrors['recipe.cuisineId'] && (
                  <p
                    id="post-recipe-cuisine-error"
                    className="!m-0 rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm text-ink"
                  >
                    ⚠ {fieldErrors['recipe.cuisineId']}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Input
                  id="post-recipe-servings"
                  name="recipe.servings"
                  type="text"
                  inputMode="numeric"
                  label={pe.servingsLabel}
                  placeholder={pe.servingsPlaceholder}
                  value={form.servings}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, servings: e.target.value }));
                    setFieldErrors((prev) => clearFieldKeys(prev, ['recipe.servings']));
                  }}
                  error={fieldErrors['recipe.servings']}
                  disabled={submitting}
                />

                <div className="flex flex-col gap-1">
                  <label
                    htmlFor="post-recipe-language"
                    className="font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black"
                  >
                    {pe.recipeLanguageLabel}
                  </label>
                  <select
                    id="post-recipe-language"
                    name="recipe.language"
                    value={form.recipeLanguage}
                    disabled={submitting}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        recipeLanguage: e.target.value === 'en' ? 'en' : 'vi',
                      }))
                    }
                    className="min-h-11 w-full rounded-nb border-3 border-ink bg-white px-3 py-2.5 text-base text-black shadow-nb-sm focus-visible:shadow-nb"
                  >
                    <option value="vi">{pe.recipeLanguageVi}</option>
                    <option value="en">{pe.recipeLanguageEn}</option>
                  </select>
                </div>
              </div>
            </Card>

            {/* 2 · Nguyên liệu */}
            <Card className="flex flex-col gap-4 shadow-nb-lg">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="!m-0 font-display text-[22px] leading-[28px] font-bold text-black">
                  {pe.sectionIngredients}
                </h2>
                <span className="font-mono text-xs text-ink-muted">
                  {formatMessage(pe.ingredientRowCount, { count: form.ingredients.length })}
                </span>
              </div>
              <p className="!m-0 font-body text-sm text-ink-muted">{pe.ingredientsHint}</p>

              {fieldErrors['recipe.ingredients'] && (
                <p
                  role="alert"
                  className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 text-sm text-ink"
                >
                  ⚠ {fieldErrors['recipe.ingredients']}
                </p>
              )}

              <div className="flex flex-col gap-4">
                {form.ingredients.map((row, idx) => {
                  const ingError = fieldErrors[`recipe.ingredients[${idx}].ingredientId`];
                  const amountError = fieldErrors[`recipe.ingredients[${idx}].amountText`];
                  const unitError = fieldErrors[`recipe.ingredients[${idx}].unitId`];
                  const roleError = fieldErrors[`recipe.ingredients[${idx}].role`];
                  return (
                    <div
                      key={row.rowKey}
                      data-post-ingredient-row={idx}
                      className="flex flex-col gap-3 rounded-nb border-2 border-black bg-paper p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-nb border-2 border-ink bg-yellow font-mono text-sm font-bold text-ink">
                            {idx + 1}
                          </span>
                          <span className="font-body text-base font-bold break-words text-ink">
                            {row.ingredientName || pe.ingredientUnselected}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={formatMessage(pe.moveIngredientUp, { index: idx + 1 })}
                            disabled={submitting || idx === 0}
                            onClick={() =>
                              setForm((prev) => {
                                const next = [...prev.ingredients];
                                [next[idx - 1], next[idx]] = [next[idx]!, next[idx - 1]!];
                                return { ...prev, ingredients: next };
                              })
                            }
                            className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black bg-white px-2.5 font-mono text-sm font-bold text-ink disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            aria-label={formatMessage(pe.moveIngredientDown, { index: idx + 1 })}
                            disabled={submitting || idx === form.ingredients.length - 1}
                            onClick={() =>
                              setForm((prev) => {
                                const next = [...prev.ingredients];
                                [next[idx], next[idx + 1]] = [next[idx + 1]!, next[idx]!];
                                return { ...prev, ingredients: next };
                              })
                            }
                            className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black bg-white px-2.5 font-mono text-sm font-bold text-ink disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            aria-label={formatMessage(pe.removeIngredient, { index: idx + 1 })}
                            disabled={submitting || form.ingredients.length <= 1}
                            onClick={() =>
                              setForm((prev) => ({
                                ...prev,
                                ingredients: prev.ingredients.filter((_, i) => i !== idx),
                              }))
                            }
                            className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black bg-white px-3 font-mono text-xs font-bold text-ink hover:bg-error-bg disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
                          >
                            {pe.removeRow}
                          </button>
                        </div>
                      </div>

                      <IngredientCombobox
                        locale={locale}
                        m={m}
                        mode="catalog"
                        inputId={`post-ing-${idx}-combobox`}
                        label={formatMessage(pe.selectIngredientLabel, { index: idx + 1 })}
                        placeholder={pe.selectIngredientPlaceholder}
                        hint={null}
                        allowSuggestLink
                        ingredients={catalog.ingredients}
                        selectedIds={EMPTY_SET}
                        offIds={EMPTY_SET}
                        error={ingError}
                        onUncommittedChange={(hasText) =>
                          updateIngredient(idx, { uncommittedText: hasText })
                        }
                        onSelect={(selected) =>
                          updateIngredient(idx, {
                            ingredientId: selected.id,
                            ingredientName: pickLocalizedName(selected, locale) ?? selected.id,
                            uncommittedText: false,
                          })
                        }
                      />

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
                        <div className="lg:col-span-4">
                          <Input
                            id={`post-ing-${idx}-amount`}
                            name={`recipe.ingredients[${idx}].amountText`}
                            label={pe.amountLabel}
                            placeholder={pe.amountPlaceholder}
                            value={row.amountText}
                            onChange={(e) =>
                              updateIngredient(idx, { amountText: e.target.value })
                            }
                            error={amountError}
                            disabled={submitting}
                          />
                        </div>

                        <div className="flex flex-col gap-1 lg:col-span-4">
                          <label
                            htmlFor={`post-ing-${idx}-unit`}
                            className="font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black"
                          >
                            {pe.unitLabel}
                          </label>
                          <select
                            id={`post-ing-${idx}-unit`}
                            name={`recipe.ingredients[${idx}].unitId`}
                            value={row.unitId}
                            disabled={submitting}
                            aria-invalid={unitError ? true : undefined}
                            aria-describedby={unitError ? `post-ing-${idx}-unit-error` : undefined}
                            onChange={(e) => updateIngredient(idx, { unitId: e.target.value })}
                            className={[
                              'min-h-11 w-full rounded-nb border-3 bg-white px-3 py-2.5 text-base text-black shadow-nb-sm focus-visible:shadow-nb',
                              unitError ? 'border-red' : 'border-ink',
                            ].join(' ')}
                          >
                            <option value="">{pe.noUnitOption}</option>
                            {catalog.units.map((u) => (
                              <option key={u.id} value={u.id}>
                                {pickLocalizedName(u, locale) ?? u.id}
                              </option>
                            ))}
                          </select>
                          {unitError && (
                            <p
                              id={`post-ing-${idx}-unit-error`}
                              className="!m-0 rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm text-ink"
                            >
                              ⚠ {unitError}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-col gap-1 lg:col-span-4">
                          <span className="font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black">
                            {pe.roleLabel}
                          </span>
                          <div id={`post-ing-${idx}-role`} className="flex flex-wrap gap-2">
                            {(['main', 'secondary'] as const).map((roleOption) => {
                              const active = row.role === roleOption;
                              const label = roleOption === 'main' ? pe.roleMain : pe.roleSecondary;
                              return (
                                <button
                                  key={roleOption}
                                  type="button"
                                  aria-pressed={active}
                                  disabled={submitting}
                                  onClick={() => updateIngredient(idx, { role: roleOption })}
                                  className={[
                                    'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black px-3 font-mono text-[13px] shadow-nb-sm',
                                    active ? 'bg-yellow font-bold text-black' : 'bg-white font-medium text-black',
                                  ].join(' ')}
                                >
                                  {active ? `✓ ${label}` : label}
                                </button>
                              );
                            })}
                          </div>
                          {roleError && (
                            <p className="!m-0 rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm text-ink">
                              ⚠ {roleError}
                            </p>
                          )}
                        </div>
                      </div>

                      <label className="inline-flex min-h-11 w-fit cursor-pointer items-center gap-2.5 font-body text-sm font-semibold text-ink">
                        <input
                          type="checkbox"
                          checked={row.optional}
                          disabled={submitting}
                          onChange={(e) => updateIngredient(idx, { optional: e.target.checked })}
                          className="size-6 cursor-pointer accent-yellow"
                        />
                        <span>{pe.optionalLabel}</span>
                      </label>
                    </div>
                  );
                })}
              </div>

              <div>
                <Button
                  id="post-add-ingredient-btn"
                  type="button"
                  variant="secondary"
                  disabled={submitting}
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      ingredients: [...prev.ingredients, createEmptyPostIngredientRow()],
                    }))
                  }
                >
                  {pe.addIngredientButton}
                </Button>
              </div>
            </Card>

            {/* 3 · Các bước */}
            <Card className="flex flex-col gap-4 shadow-nb-lg">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="!m-0 font-display text-[22px] leading-[28px] font-bold text-black">
                  {pe.sectionSteps}
                </h2>
                <span className="font-mono text-xs text-ink-muted">
                  {formatMessage(pe.stepRowCount, { count: form.steps.length })}
                </span>
              </div>

              {fieldErrors['recipe.steps'] && (
                <p
                  role="alert"
                  className="!m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 text-sm text-ink"
                >
                  ⚠ {fieldErrors['recipe.steps']}
                </p>
              )}

              <div className="flex flex-col gap-3">
                {form.steps.map((step, idx) => {
                  const stepError = fieldErrors[`recipe.steps[${idx}]`];
                  return (
                    <div
                      key={step.rowKey}
                      data-post-step-row={idx}
                      className="flex flex-col gap-2 rounded-nb border-2 border-black bg-paper p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label
                          htmlFor={`post-step-${idx}-input`}
                          className="inline-flex items-center gap-2 font-mono text-sm font-bold text-black"
                        >
                          <span className="inline-flex size-8 items-center justify-center rounded-nb border-2 border-black bg-yellow font-mono text-sm font-bold text-black">
                            {idx + 1}
                          </span>
                          <span>{formatMessage(pe.stepLabel, { index: idx + 1 })}</span>
                        </label>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            aria-label={formatMessage(pe.moveStepUp, { index: idx + 1 })}
                            disabled={submitting || idx === 0}
                            onClick={() =>
                              setForm((prev) => {
                                const next = [...prev.steps];
                                [next[idx - 1], next[idx]] = [next[idx]!, next[idx - 1]!];
                                return { ...prev, steps: next };
                              })
                            }
                            className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black bg-white px-2.5 font-mono text-sm font-bold text-ink disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
                          >
                            ↑
                          </button>
                          <button
                            type="button"
                            aria-label={formatMessage(pe.moveStepDown, { index: idx + 1 })}
                            disabled={submitting || idx === form.steps.length - 1}
                            onClick={() =>
                              setForm((prev) => {
                                const next = [...prev.steps];
                                [next[idx], next[idx + 1]] = [next[idx + 1]!, next[idx]!];
                                return { ...prev, steps: next };
                              })
                            }
                            className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black bg-white px-2.5 font-mono text-sm font-bold text-ink disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
                          >
                            ↓
                          </button>
                          <button
                            type="button"
                            aria-label={formatMessage(pe.removeStep, { index: idx + 1 })}
                            disabled={submitting || form.steps.length <= 1}
                            onClick={() =>
                              setForm((prev) => ({
                                ...prev,
                                steps: prev.steps.filter((_, i) => i !== idx),
                              }))
                            }
                            className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-2 border-black bg-white px-3 font-mono text-xs font-bold text-ink hover:bg-error-bg disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted"
                          >
                            {pe.removeRow}
                          </button>
                        </div>
                      </div>

                      <textarea
                        id={`post-step-${idx}-input`}
                        name={`recipe.steps[${idx}]`}
                        rows={2}
                        value={step.content}
                        placeholder={formatMessage(pe.stepPlaceholder, { index: idx + 1 })}
                        disabled={submitting}
                        aria-invalid={stepError ? true : undefined}
                        aria-describedby={stepError ? `post-step-${idx}-error` : undefined}
                        onChange={(e) => {
                          const val = e.target.value;
                          setForm((prev) => ({
                            ...prev,
                            steps: prev.steps.map((s, i) =>
                              i === idx ? { ...s, content: val } : s,
                            ),
                          }));
                          setFieldErrors((prev) =>
                            clearFieldKeys(prev, [`recipe.steps[${idx}]`, 'recipe.steps']),
                          );
                        }}
                        className={[
                          'min-h-[72px] w-full rounded-nb border-3 bg-white px-3 py-2 font-body text-base text-black shadow-nb-sm focus-visible:shadow-nb',
                          stepError ? 'border-red' : 'border-ink',
                        ].join(' ')}
                      />
                      {stepError && (
                        <p
                          id={`post-step-${idx}-error`}
                          className="!m-0 rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm text-ink"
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
                  id="post-add-step-btn"
                  type="button"
                  variant="secondary"
                  disabled={submitting}
                  onClick={() =>
                    setForm((prev) => ({
                      ...prev,
                      steps: [...prev.steps, createEmptyPostStepRow()],
                    }))
                  }
                >
                  {pe.addStepButton}
                </Button>
              </div>
            </Card>
          </>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            variant="primary"
            disabled={submitting}
            aria-busy={submitting || undefined}
            data-testid="submit-post-btn"
          >
            {submitting
              ? mode === 'create'
                ? pe.submittingCreate
                : pe.submittingEdit
              : mode === 'create'
                ? pe.submitCreate
                : pe.submitEdit}
          </Button>
          <Link
            href={mode === 'edit' && postId ? `/${locale}/posts/${postId}` : `/${locale}/my-posts`}
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-black bg-white px-5 py-2.5 font-mono text-sm font-bold text-black no-underline shadow-nb-sm hover:bg-paper"
          >
            {pe.cancelEdit}
          </Link>
        </div>
      </form>

      <Modal
        open={disableModalOpen}
        titleId="disable-recipe-modal-title"
        title={pe.disableRecipeModalTitle}
        closeLabel={m.member.common.closeDialog}
        onClose={() => setDisableModalOpen(false)}
        initialFocusId="disable-recipe-keep-btn"
      >
        <p className="!m-0 font-body text-[15px] leading-relaxed text-ink">
          {mode === 'edit' && hadServerRecipe
            ? pe.disableRecipeModalEditBody
            : pe.disableRecipeModalCreateBody}
        </p>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
          <Button
            type="button"
            variant="danger"
            data-testid="confirm-disable-recipe-btn"
            onClick={handleConfirmDisableRecipe}
          >
            {pe.disableRecipeConfirm}
          </Button>
          <Button
            id="disable-recipe-keep-btn"
            type="button"
            variant="secondary"
            onClick={() => setDisableModalOpen(false)}
          >
            {pe.disableRecipeKeep}
          </Button>
        </div>
      </Modal>

      <MemberReauthModal
        open={reauthModalOpen}
        locale={locale}
        m={m}
        onClose={() => setReauthModalOpen(false)}
        onAuthenticated={() => {
          setReauthModalOpen(false);
          setReauthNeeded(false);
          setSubmitError(null);
          setToast({ tone: 'success', message: pe.reauthSuccessToast });
        }}
      />
    </div>
  );
}

export function PostEditorClient(props: Props) {
  return (
    <UnsavedChangesProvider messages={props.m.posts.unsaved}>
      <PostEditorInner {...props} />
    </UnsavedChangesProvider>
  );
}
