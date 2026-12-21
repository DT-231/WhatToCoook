'use client';

import { AdminPublicFrame } from '@/components/admin/AdminShell';
import { AdminTemporaryErrorView } from '@/components/admin/AdminTemporaryErrorView';
import { getAdminMessages } from '@/lib/i18n';

export default function AdminError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const adm = getAdminMessages();
  return (
    <AdminPublicFrame>
      <AdminTemporaryErrorView
        reset={reset}
        title={adm.errors.rootTitle}
        hint={adm.errors.rootHint}
        secondaryLink={{ href: '/vi', label: adm.common.backToPublic }}
      />
    </AdminPublicFrame>
  );
}
