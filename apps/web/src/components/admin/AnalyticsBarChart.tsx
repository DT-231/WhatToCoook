'use client';

import { formatFullVnDate, formatShortVnDate, type DailyViewBucket } from '@/lib/admin/analytics';
import { formatDashboardCount } from '@/lib/admin/dashboard';
import { formatMessage, getAdminMessages } from '@/lib/i18n';

export function AnalyticsBarChart({
  measurementStatus,
  daily,
  timezone,
}: {
  measurementStatus: 'ok' | 'unmeasured';
  daily: DailyViewBucket[];
  timezone: string;
}) {
  const adm = getAdminMessages();
  const maxViews = daily.reduce((acc, item) => Math.max(acc, item.views), 0);

  return (
    <section
      aria-labelledby="analytics-daily-chart-heading"
      className="flex w-full flex-col gap-3.5 rounded-nb border-3 border-black bg-white p-4 shadow-nb-lg md:p-6"
    >
      <h2
        id="analytics-daily-chart-heading"
        className="!m-0 font-display text-lg leading-[26px] font-bold text-black md:text-xl"
      >
        {adm.analytics.chartHeading}
      </h2>

      {measurementStatus === 'unmeasured' ? (
        <div
          data-analytics-unmeasured="chart"
          className="flex items-start gap-2.5 rounded-nb border-2 border-black bg-paper px-3.5 py-3 text-sm text-ink"
        >
          <span
            aria-hidden="true"
            className="grid size-6 shrink-0 place-items-center rounded-nb border-2 border-black bg-yellow font-mono text-xs font-bold text-ink"
          >
            !
          </span>
          <p className="!m-0 min-w-0 flex-1 font-body font-bold text-ink">
            {adm.analytics.chartUnmeasured}
          </p>
        </div>
      ) : daily.length === 0 ? (
        <p className="!m-0 font-body text-sm text-ink-muted">{adm.analytics.chartNoDays}</p>
      ) : (
        <div className="overflow-x-auto pb-1">
          <div
            className="flex min-w-0 items-end gap-2 px-1 pt-2 pb-1 sm:gap-3"
            role="list"
            aria-label={adm.analytics.chartAriaLabel}
          >
            {daily.map((bucket) => {
              const isPeak = maxViews > 0 && bucket.views === maxViews;
              const heightPx =
                maxViews === 0 || bucket.views === 0
                  ? 8
                  : Math.max(18, Math.round((bucket.views / maxViews) * 160));
              const fillClass =
                bucket.views === 0 ? 'bg-paper' : isPeak ? 'bg-orange' : 'bg-yellow';
              const minColWidth = daily.length > 10 ? 'min-w-[40px]' : 'min-w-0 flex-1';

              return (
                <div
                  key={bucket.date}
                  role="listitem"
                  aria-label={formatMessage(adm.analytics.chartBarAria, {
                    date: formatFullVnDate(bucket.date),
                    count: formatDashboardCount(bucket.views),
                  })}
                  className={`flex flex-col items-center gap-1.5 ${minColWidth}`}
                >
                  <span className="font-mono text-[11px] leading-[15px] font-bold text-black">
                    {formatDashboardCount(bucket.views)}
                  </span>
                  <div
                    className={`w-full max-w-[36px] border-3 border-black ${fillClass}`}
                    style={{ height: `${heightPx}px` }}
                    aria-hidden="true"
                  />
                  <span className="font-mono text-[11px] leading-[15px] font-medium text-ink-muted">
                    {formatShortVnDate(bucket.date)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <p className="!m-0 font-body text-xs leading-[18px] text-ink-muted">
        {formatMessage(adm.analytics.chartFootnote, { timezone })}
      </p>
    </section>
  );
}
