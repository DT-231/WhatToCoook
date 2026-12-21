'use client';

import Link from 'next/link';
import { AdminModal } from '@/components/admin/AdminModal';
import { Button } from '@/components/ui/Button';
import {
  formatAuditAction,
  formatAuditSnapshotLines,
  formatAuditTargetType,
  type AuditLogEntry,
} from '@/lib/admin/audit';
import { formatAdminDateTime } from '@/lib/admin/recipes';
import { formatMessage, getAdminMessages } from '@/lib/i18n';
import { isPolicyType } from '@/lib/policy/types';
import { isRecipeIdCandidate } from '@/lib/recipe/detail';

const CATALOG_TARGET_TYPES = new Set(['ingredient', 'unit', 'cuisine']);

export function AdminAuditDetailModal({
  entry,
  onClose,
}: {
  entry: AuditLogEntry | null;
  onClose: () => void;
}) {
  if (!entry) return null;

  const adm = getAdminMessages();
  const targetTypeLabel = formatAuditTargetType(entry.targetType);
  const actionLabel = formatAuditAction(entry.action);
  const beforeLines = formatAuditSnapshotLines(entry.before);
  const afterLines = formatAuditSnapshotLines(entry.after);
  const hasBeforeOrAfter = beforeLines.length > 0 || afterLines.length > 0;

  const relatedHref =
    entry.targetType === 'recipe' && isRecipeIdCandidate(entry.targetId)
      ? `/admin/recipes/${encodeURIComponent(entry.targetId)}`
      : CATALOG_TARGET_TYPES.has(entry.targetType)
        ? '/admin/catalog'
        : entry.targetType === 'policy_page' && isPolicyType(entry.targetId)
          ? `/admin/policies/${entry.targetId}`
          : null;
  const relatedLabel =
    entry.targetType === 'recipe'
      ? adm.history.modal.openRecipe
      : entry.targetType === 'policy_page'
        ? adm.history.modal.openPolicy
        : adm.history.modal.openCatalog;

  return (
    <AdminModal
      open={Boolean(entry)}
      titleId="admin-audit-detail-title"
      title={formatMessage(adm.history.modal.title, { id: entry.id })}
      onClose={onClose}
      maxWidthClassName="max-w-[660px]"
    >
      <div className="flex flex-col gap-0.5 text-sm font-bold break-words text-ink">
        <p className="!m-0">
          {formatMessage(adm.history.modal.timeAndActor, {
            time: formatAdminDateTime(entry.createdAt),
            actor: entry.actor,
          })}
        </p>
        <p className="!m-0">
          {formatMessage(adm.history.modal.targetAndAction, {
            targetType: targetTypeLabel,
            targetId: entry.targetId,
            action: actionLabel,
          })}
        </p>
      </div>

      {entry.changedFields.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-xs font-bold text-ink-muted">
            {adm.history.modal.changedFieldsLabel}
          </span>
          {entry.changedFields.map((field) => (
            <span
              key={field}
              className="inline-flex items-center rounded-nb border-2 border-ink bg-paper px-2 py-0.5 font-mono text-xs font-bold text-ink"
            >
              {field}
            </span>
          ))}
        </div>
      )}

      {hasBeforeOrAfter ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5 rounded-nb border-3 border-ink bg-paper p-3.5">
            <span className="inline-flex w-fit items-center rounded-nb border-2 border-ink bg-white px-2.5 py-1 font-body text-xs font-bold text-ink">
              {adm.history.modal.beforeBadge}
            </span>
            {beforeLines.length > 0 ? (
              <div className="flex flex-col gap-1 font-mono text-xs break-words whitespace-pre-wrap text-ink">
                {beforeLines.map((line, idx) => (
                  <p key={idx} className="!m-0">
                    {line}
                  </p>
                ))}
              </div>
            ) : (
              <p className="!m-0 font-mono text-xs text-ink-muted">
                {adm.history.modal.beforeEmpty}
              </p>
            )}
          </div>

          <div className="flex min-w-0 flex-col gap-1.5 rounded-nb border-3 border-ink bg-white p-3.5 shadow-nb-sm">
            <span className="inline-flex w-fit items-center rounded-nb border-2 border-ink bg-green px-2.5 py-1 font-body text-xs font-bold text-ink">
              {adm.history.modal.afterBadge}
            </span>
            {afterLines.length > 0 ? (
              <div className="flex flex-col gap-1 font-mono text-xs font-bold break-words whitespace-pre-wrap text-ink">
                {afterLines.map((line, idx) => (
                  <p key={idx} className="!m-0">
                    {line}
                  </p>
                ))}
              </div>
            ) : (
              <p className="!m-0 font-mono text-xs text-ink-muted">
                {adm.history.modal.afterEmpty}
              </p>
            )}
          </div>
        </div>
      ) : entry.summary ? (
        <div className="flex flex-col gap-1.5 rounded-nb border-3 border-ink bg-paper p-3.5">
          <span className="inline-flex w-fit items-center rounded-nb border-2 border-ink bg-white px-2.5 py-1 font-body text-xs font-bold text-ink">
            {adm.history.modal.summaryBadge}
          </span>
          <p className="!m-0 font-mono text-xs break-words whitespace-pre-wrap text-ink">
            {entry.summary}
          </p>
        </div>
      ) : null}

      {entry.reason && (
        <p className="!m-0 text-sm break-words text-ink-muted">
          {formatMessage(adm.history.modal.reasonLine, { reason: entry.reason })}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2.5 pt-1">
        {relatedHref && (
          <Link
            href={relatedHref}
            className="inline-flex min-h-11 items-center justify-center rounded-nb border-3 border-ink bg-white px-4 py-2 font-body text-sm font-bold text-ink no-underline shadow-nb-sm hover:bg-paper"
          >
            {relatedLabel}
          </Link>
        )}
        <Button type="button" onClick={onClose} className="enabled:!bg-orange">
          {adm.common.close}
        </Button>
      </div>
    </AdminModal>
  );
}
