'use client';

import Link from 'next/link';
import { useMemo, useSyncExternalStore } from 'react';
import {
  buildPolicyDraftKey,
  extractPolicyBaselineValues,
  isPolicyFormDirty,
} from '@/components/admin/AdminPolicyEditorClient';
import { PolicyArticle } from '@/components/policy/PolicyArticle';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { readRawAdminDraft, subscribeAdminDrafts } from '@/lib/admin/draftStore';
import { formatMessage, getMessages, getPolicyAdminMessages, type Locale } from '@/lib/i18n';
import { usePolicyAdminUiLocale } from '@/lib/policy/adminUiLocale';
import {
  formatPolicyDate,
  type AdminPolicyDetail,
  type AdminPolicyVersion,
  type PolicyType,
} from '@/lib/policy/types';

export function AdminPolicyPreviewClient({
  type,
  detail,
  version,
  initialUiLocale = 'vi',
}: {
  type: PolicyType;
  detail: AdminPolicyDetail | null;
  version: AdminPolicyVersion | null;
  initialUiLocale?: Locale;
}) {
  const { uiLocale, toggleUiLocale } = usePolicyAdminUiLocale(initialUiLocale);
  const p = getPolicyAdminMessages(uiLocale);
  const pubM = getMessages(uiLocale);

  const storedDraftRaw = useSyncExternalStore(
    subscribeAdminDrafts,
    () => readRawAdminDraft(buildPolicyDraftKey(type)),
    () => null,
  );

  const hasUnsavedDraft = useMemo(() => {
    if (!detail || !storedDraftRaw) return false;
    try {
      const parsed = JSON.parse(storedDraftRaw) as { values?: unknown } | null;
      if (!parsed || typeof parsed !== 'object' || !parsed.values || typeof parsed.values !== 'object') {
        return false;
      }
      const vals = parsed.values as { title?: unknown; bodyMarkdown?: unknown; changeSummary?: unknown };
      if (
        typeof vals.title !== 'string' ||
        typeof vals.bodyMarkdown !== 'string' ||
        typeof vals.changeSummary !== 'string'
      ) {
        return false;
      }
      const baseline = extractPolicyBaselineValues(detail);
      return isPolicyFormDirty(
        { title: vals.title, bodyMarkdown: vals.bodyMarkdown, changeSummary: vals.changeSummary },
        baseline,
      );
    } catch {
      return false;
    }
  }, [detail, storedDraftRaw]);

  const editorHref = `/admin/policies/${type}`;

  if (!version) {
    return (
      <div lang={uiLocale} className="mx-auto flex w-full max-w-[1100px] flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href={editorHref}
            className="inline-flex min-h-11 items-center rounded-nb border-3 border-ink bg-white px-4 py-2 font-body text-[15px] font-bold text-ink no-underline shadow-nb-sm hover:bg-yellow"
          >
            {p.preview.backToEditor}
          </Link>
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

        <Card className="flex flex-col gap-2">
          <h1 className="!m-0 font-display text-xl font-extrabold text-black">
            {p.preview.emptyTitle}
          </h1>
          <p className="!m-0 font-body text-sm text-ink-muted">{p.preview.emptyDesc}</p>
        </Card>
      </div>
    );
  }

  const bannerText =
    version.status === 'draft'
      ? p.preview.bannerDraft
      : version.status === 'published'
        ? formatMessage(p.preview.bannerPublished, {
            version: version.versionNumber ?? 1,
            date: formatPolicyDate(version.effectiveFrom, uiLocale),
          })
        : formatMessage(p.preview.bannerSuperseded, {
            version: version.versionNumber ?? 1,
          });

  const versionBadgeText =
    version.status === 'draft'
      ? p.preview.draftBadge
      : version.status === 'superseded'
        ? formatMessage(p.preview.supersededBadge, { version: version.versionNumber ?? 1 })
        : formatMessage(pubM.policies.versionBadge, { version: version.versionNumber ?? 1 });

  const effectiveBadgeText = version.effectiveFrom
    ? formatMessage(pubM.policies.effectiveFromBadge, {
        date: formatPolicyDate(version.effectiveFrom, uiLocale),
      })
    : p.editor.checkImmediate;

  return (
    <div lang={uiLocale} className="mx-auto flex w-full max-w-[1100px] flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href={editorHref}
          className="inline-flex min-h-11 items-center rounded-nb border-3 border-ink bg-white px-4 py-2 font-body text-[15px] font-bold text-ink no-underline shadow-nb-sm hover:bg-yellow"
        >
          {p.preview.backToEditor}
        </Link>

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

      <div
        role="status"
        data-policy-preview-banner="true"
        className="border-3 border-black bg-yellow px-4 py-3.5 font-body text-base leading-6 font-bold text-black"
      >
        {bannerText}
      </div>

      {hasUnsavedDraft && (
        <div
          role="status"
          className="rounded-nb border-2 border-black bg-white px-4 py-2.5 font-mono text-xs font-bold text-ink"
        >
          {p.preview.unsavedWarning}
        </div>
      )}

      <PolicyArticle
        uiLocale={uiLocale}
        type={type}
        title={version.title}
        bodyMarkdown={version.bodyMarkdown}
        versionBadgeText={versionBadgeText}
        effectiveBadgeText={effectiveBadgeText}
        isPreview={true}
      />
    </div>
  );
}
