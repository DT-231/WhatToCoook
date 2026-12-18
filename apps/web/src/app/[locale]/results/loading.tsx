'use client';

import { useParams } from 'next/navigation';
import { Card } from '@/components/ui/Card';
import { getMessages, isLocale } from '@/lib/i18n';

export default function ResultsLoading() {
  const { locale } = useParams<{ locale: string }>();
  const m = getMessages(isLocale(locale) ? locale : 'vi');

  return (
    <div className="flex flex-col gap-6 md:gap-8" role="status" aria-live="polite" aria-busy="true">
      <section className="flex flex-col gap-1.5">
        <h1 className="m-0 text-2xl leading-tight sm:text-3xl">{m.results.title}</h1>
        <p className="m-0 text-sm font-bold text-ink-muted">{m.results.subtitleLoading}</p>
      </section>

      <Card className="flex flex-col gap-4 shadow-nb-lg">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-ink bg-yellow font-display text-sm leading-none font-extrabold text-ink"
          >
            …
          </span>
          <p className="m-0 font-display text-lg leading-snug font-bold text-ink">{m.results.loadingTitle}</p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              aria-hidden="true"
              className="flex flex-col gap-2.5 rounded-nb border-2 border-ink bg-paper p-3.5 motion-safe:animate-pulse"
            >
              <div className="h-5 w-3/4 rounded-nb border-2 border-ink bg-white" />
              <div className="h-5 w-1/2 rounded-nb border-2 border-ink bg-white" />
              <div className="h-11 w-full rounded-nb border-2 border-ink bg-white" />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
