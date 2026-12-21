'use client';

import { AdminTemporaryErrorView } from '@/components/admin/AdminTemporaryErrorView';
import { getAdminMessages } from '@/lib/i18n';

export default function AdminProtectedError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const adm = getAdminMessages();
  return (
    <AdminTemporaryErrorView
      reset={reset}
      title={adm.errors.temporaryTitle}
      hint={adm.errors.temporaryProtectedHint}
      secondaryLink={{ href: '/admin', label: adm.common.backToOverview }}
    />
  );
}
