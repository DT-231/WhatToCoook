'use client';

import { useParams, useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
import { getMessages, isLocale } from '@/lib/i18n';

export default function PostError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const { locale: rawLocale } = useParams<{ locale: string }>();
  const locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const handleRetry = () => {
    startTransition(() => {
      router.refresh();
      reset();
    });
  };

  return (
    <ErrorPageTemplate
      symbol="!"
      errorKind="temporary"
      data-post-error="true"
      ariaBusy={isPending}
      title={m.errors.temporaryTitle}
      description={m.msg.m03}
      retryLabel={m.common.retry}
      retryDisabled={isPending}
      onRetry={handleRetry}
      secondaryLink={{ href: `/${locale}`, label: m.posts.detail.goHome }}
    />
  );
}
