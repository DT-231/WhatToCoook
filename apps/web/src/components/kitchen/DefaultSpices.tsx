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
      className="flex flex-col gap-3 rounded-nb border-2 border-ink bg-paper p-3.5 md:p-4"
    >
      <div className="flex flex-col gap-1">
        <h3 id="default-spices-heading" className="m-0 font-display text-sm leading-[normal] font-bold text-ink">
          {m.kitchen.spicesTitle}
        </h3>
        <p className="m-0 text-sm leading-snug text-ink-muted">{m.kitchen.spicesHint}</p>
      </div>

      <div className="grid grid-cols-1 gap-2.5 min-[420px]:grid-cols-2">
        {spices.map((spice) => {
          const enabled = !offIds.has(spice.id);
          return (
            <button
              key={spice.id}
              type="button"
              aria-pressed={enabled}
              onClick={() => onToggle(spice.id)}
              className={[
                'flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-nb border-3 border-ink px-3 py-2 text-left font-display text-sm leading-[normal] font-bold text-ink transition-[transform,box-shadow] duration-(--dur) ease-(--ease) motion-reduce:transition-none',
                enabled
                  ? 'bg-white shadow-nb-sm hover:shadow-nb active:shadow-nb-none motion-safe:hover:[transform:translate(-1px,-1px)] motion-safe:active:[transform:translate(2px,2px)]'
                  : 'bg-paper text-ink-muted shadow-none hover:bg-white',
              ].join(' ')}
            >
              <span
                aria-hidden="true"
                className={[
                  'grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink font-display text-sm leading-none font-extrabold text-ink',
                  enabled ? 'bg-yellow' : 'bg-white',
                ].join(' ')}
              >
                {enabled ? '✓' : ''}
              </span>
              <span className="min-w-0 break-words">{spice.name[locale]}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
