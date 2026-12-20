'use client';

import { useParams, useRouter } from 'next/navigation';
import { startTransition } from 'react';
import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
import { getMessages, isLocale } from '@/lib/i18n';

export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { locale: rawLocale } = useParams<{ locale: string }>();
  const locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const router = useRouter();
  const m = getMessages(locale);

  return (
    <ErrorPageTemplate
      symbol="!"
      errorKind="temporary"
      title={m.errors.temporaryTitle}
      description={m.msg.m03}
      hint={m.errors.temporaryHint}
      retryLabel={m.common.retry}
      onRetry={() => {
        startTransition(() => {
          router.refresh();
          reset();
        });
      }}
      secondaryLink={{ href: `/${locale}`, label: m.errors.goHome }}
    />
  );
}
