'use client';

import { useParams, useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { ErrorPageTemplate } from '@/components/ui/ErrorPageTemplate';
import { getMessages, isLocale } from '@/lib/i18n';

export default function RecipeError({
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
      data-recipe-error="true"
      ariaBusy={isPending}
      title={m.recipe.errorTitle}
      description={m.msg.m03}
      hint={m.recipe.errorHint}
      retryLabel={m.common.retry}
      retryDisabled={isPending}
      onRetry={handleRetry}
      secondaryLink={{ href: `/${locale}`, label: m.recipe.goHome }}
    />
  );
}
