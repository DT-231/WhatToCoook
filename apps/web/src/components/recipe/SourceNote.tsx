import type { Locale, Messages } from '@/lib/i18n';
import { sanitizeHttpsSourceUrl, type RecipeSource } from '@/lib/recipe/detail';

type Props = {
  locale: Locale;
  contentLocale: Locale;
  m: Messages;
  source: RecipeSource | null;
};

export function SourceNote({ locale, contentLocale, m, source }: Props) {
  const title = typeof source?.title === 'string' ? source.title.trim() : '';
  const safeUrl = sanitizeHttpsSourceUrl(source?.url);
  const accessedOn = typeof source?.accessedOn === 'string' ? source.accessedOn.trim() : '';

  if (!title && !safeUrl && !accessedOn) {
    return null;
  }

  return (
    <aside
      aria-label={m.recipe.sourceLabel}
      lang={locale}
      data-recipe-source="true"
      className="flex flex-col gap-1.5 rounded-nb border-3 border-ink bg-paper p-4 shadow-nb-sm"
    >
      <p className="m-0 font-display text-xs leading-[normal] font-bold tracking-wider text-ink-muted uppercase">
        {m.recipe.sourceLabel}
      </p>

      {safeUrl ? (
        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer nofollow"
          lang={title ? contentLocale : undefined}
          className="inline-flex min-h-11 w-fit max-w-full items-center rounded-nb py-1 font-body text-base leading-snug font-bold break-words text-ink no-underline hover:bg-yellow focus-visible:bg-yellow"
        >
          <span className="min-w-0 break-words">
            <span className="underline decoration-2 underline-offset-4">{title || safeUrl}</span>
            <span aria-hidden="true">{' →'}</span>
          </span>
        </a>
      ) : title ? (
        <p lang={contentLocale} className="m-0 text-base leading-snug font-bold break-words text-ink">
          {title}
        </p>
      ) : null}

      {accessedOn && (
        <p className="m-0 text-xs font-bold text-ink-muted">
          {m.recipe.sourceAccessedOn.replace('{date}', accessedOn)}
        </p>
      )}

      <p className="m-0 text-sm leading-normal text-ink-muted">{m.recipe.sourceNote}</p>
    </aside>
  );
}
