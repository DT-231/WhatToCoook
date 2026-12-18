'use client';

import { useParams, useRouter } from 'next/navigation';
import { startTransition } from 'react';
import { ErrorState } from '@/components/ui/ErrorState';
import { getMessages, isLocale } from '@/lib/i18n';

export default function Error({ reset }: { error: Error; reset: () => void }) {
  const { locale } = useParams<{ locale: string }>();
  const router = useRouter();
  const m = getMessages(isLocale(locale) ? locale : 'vi');
  return (
    <ErrorState
      message={m.msg.m03}
      retryLabel={m.common.retry}
      onRetry={() => {
        startTransition(() => {
          router.refresh();
          reset();
        });
      }}
    />
  );
}
