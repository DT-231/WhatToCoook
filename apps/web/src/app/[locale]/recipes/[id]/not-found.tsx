import type { Metadata } from 'next';
import Link from 'next/link';
import { locale as getLocale } from 'next/root-params';
import { Card } from '@/components/ui/Card';
import { getMessages, isLocale } from '@/lib/i18n';

export async function generateMetadata(): Promise<Metadata> {
  const rawLocale = await getLocale();
  const locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);
  return {
    title: `${m.msg.m04} · ${m.app.name}`,
    description: m.msg.m04,
    robots: { index: false, follow: false },
  };
}

const primaryLinkClass =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-black bg-orange px-5 py-2.5 font-mono text-sm leading-[normal] font-bold tracking-[0.02em] text-black no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:shadow-nb-hover active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(4px,4px)] motion-reduce:transition-none';

const secondaryLinkClass =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-black bg-white px-5 py-2.5 font-mono text-sm leading-[normal] font-bold tracking-[0.02em] text-black no-underline shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) hover:bg-yellow hover:shadow-nb-hover active:shadow-nb-none motion-safe:hover:[transform:translate(-2px,-2px)] motion-safe:active:[transform:translate(4px,4px)] motion-reduce:transition-none';

export default async function RecipeNotFound() {
  const rawLocale = await getLocale();
  const locale = isLocale(rawLocale) ? rawLocale : 'vi';
  const m = getMessages(locale);

  return (
    <Card
      role="alert"
      data-recipe-not-found="true"
      className="mx-auto flex max-w-[960px] flex-col gap-6 p-6 shadow-nb-lg sm:flex-row sm:items-start md:p-8"
    >
      <div
        aria-hidden="true"
        className="grid size-24 shrink-0 place-items-center rounded-nb border-3 border-ink bg-paper font-display text-xl leading-none font-extrabold text-ink shadow-nb sm:size-32 sm:text-2xl"
      >
        {m.recipe.notFoundBadge}
      </div>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <h1 className="m-0 text-2xl leading-tight font-extrabold text-ink sm:text-3xl">
          {m.msg.m04}
        </h1>
        <p className="m-0 max-w-[62ch] text-base leading-normal text-ink-muted">
          {m.recipe.notFoundHint}
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Link href={`/${locale}/results`} className={primaryLinkClass}>
            {m.recipe.browseOtherRecipes}
          </Link>
          <Link href={`/${locale}`} className={secondaryLinkClass}>
            {m.recipe.goHome}
          </Link>
        </div>
      </div>
    </Card>
  );
}
