'use client';

import type { Locale, Messages } from '@/lib/i18n';
import type { CatalogIngredient } from '@/lib/kitchen/catalog';

type Props = {
  locale: Locale;
  m: Messages;
  spices: readonly CatalogIngredient[];
  offIds: ReadonlySet<string>;
  onToggle: (spiceId: string) => void;
};

export function DefaultSpices({ locale, m, spices, offIds, onToggle }: Props) {
  return (
    <section
      aria-labelledby="default-spices-heading"
      className="flex flex-col gap-2.5 rounded-nb border-2 border-black bg-paper p-3"
    >
      <h3
        id="default-spices-heading"
        className="m-0 font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black"
      >
        {m.kitchen.spicesTitle}
      </h3>
      <p className="m-0 font-body text-sm leading-[21px] text-ink-muted">{m.kitchen.spicesHint}</p>

      <div className="grid grid-cols-2 gap-2.5">
        {spices.map((spice) => {
          const enabled = !offIds.has(spice.id);
          return (
            <button
              key={spice.id}
              type="button"
              aria-pressed={enabled}
              onClick={() => onToggle(spice.id)}
              className={[
                'flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-sm border-2 border-black px-3 py-2 text-left font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] transition-[transform,box-shadow] duration-(--dur) ease-(--ease) motion-reduce:transition-none',
                enabled
                  ? 'bg-white text-black shadow-nb-sm hover:shadow-nb active:shadow-nb-none motion-safe:hover:[transform:translate(-1px,-1px)] motion-safe:active:[transform:translate(2px,2px)]'
                  : 'bg-paper text-ink-muted shadow-none hover:bg-white',
              ].join(' ')}
            >
              <span
                aria-hidden="true"
                className={[
                  'grid size-5 shrink-0 place-items-center rounded-nb border-2 border-black',
                  enabled ? 'bg-yellow' : 'bg-white',
                ].join(' ')}
              >
                {enabled ? (
                  /* eslint-disable-next-line @next/next/no-img-element */
                  <img src="/figma/icon-check.svg" alt="" width={12} height={12} className="size-3" />
                ) : null}
              </span>
              <span className="min-w-0 break-words">{spice.name[locale]}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
