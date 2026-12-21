'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
import { AdminApiError, logoutAndClearAdminDrafts } from '@/lib/admin/clientAuth';
import { formatMessage, getAdminMessages } from '@/lib/i18n';

export function AdminForbiddenView({ username }: { username?: string }) {
  const router = useRouter();
  const adm = getAdminMessages();
  const [switching, setSwitching] = useState(false);
  const [switchError, setSwitchError] = useState<string | null>(null);

  async function handleSwitchAccount() {
    setSwitchError(null);
    setSwitching(true);
    try {
      await logoutAndClearAdminDrafts();
      router.replace('/admin/login');
      router.refresh();
    } catch (err) {
      setSwitchError(
        err instanceof AdminApiError
          ? err.detail
          : adm.forbidden.switchErrorFallback,
      );
      setSwitching(false);
    }
  }

  return (
    <ErrorPageTemplate
      symbol="!"
      errorKind="403"
      title={adm.forbidden.title}
      description={adm.forbidden.description}
      hint={
        username
          ? formatMessage(adm.forbidden.hintWithUser, { username })
          : undefined
      }
      primaryLink={{ href: '/vi', label: adm.common.backToPublic }}
      secondaryButton={{
        label: switching ? adm.forbidden.switchingAccount : adm.forbidden.switchAccount,
        onClick: handleSwitchAccount,
        disabled: switching,
        busy: switching,
      }}
    >
      {switchError && (
        <p
          role="alert"
          className="m-0 rounded-nb border-2 border-red bg-error-bg px-3 py-2 text-sm text-ink"
        >
          {switchError}
        </p>
      )}
    </ErrorPageTemplate>
  );
}
