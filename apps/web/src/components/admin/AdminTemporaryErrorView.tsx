'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { ErrorPageTemplate, type ErrorLinkAction } from '@/components/ui/ErrorPageTemplate';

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

  return (
    <ErrorPageTemplate
      symbol="!"
      errorKind="temporary"
      ariaBusy={isPending}
      title={title}
      description="Chưa tải được dữ liệu. Thử lại."
      hint={hint}
      retryLabel="Thử lại"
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
