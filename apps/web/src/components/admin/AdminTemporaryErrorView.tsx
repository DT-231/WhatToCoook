'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { ErrorPageTemplate, type ErrorLinkAction } from '@/components/ui/ErrorPageTemplate';
import { getAdminMessages } from '@/lib/i18n';

type Props = {
  reset: () => void;
  title: string;
  hint: string;
  secondaryLink: ErrorLinkAction;
};

/** Shared temporary-error UI for admin error boundaries with RSC refresh recovery. */
export function AdminTemporaryErrorView({ reset, title, hint, secondaryLink }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const adm = getAdminMessages();

  return (
    <ErrorPageTemplate
      symbol="!"
      errorKind="temporary"
      ariaBusy={isPending}
      title={title}
      description={adm.dashboard.errorMessage}
      hint={hint}
      retryLabel={adm.common.retry}
      retryDisabled={isPending}
      onRetry={() => {
        startTransition(() => {
          router.refresh();
          reset();
        });
      }}
      secondaryLink={secondaryLink}
    />
  );
}
