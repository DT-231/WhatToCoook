'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { getVnTodayDateString, shiftIsoDate } from '@/lib/admin/analytics';
import { getAdminMessages } from '@/lib/i18n';

export type AnalyticsPeriodPreset = 'today' | '7d' | '30d' | 'custom';

export function AnalyticsPeriodControls({
  activePreset,
  customFrom,
  customTo,
  disabled,
  onSelectPreset,
  onApplyCustomRange,
}: {
  activePreset: AnalyticsPeriodPreset;
  customFrom: string;
  customTo: string;
  disabled?: boolean;
  onSelectPreset: (preset: 'today' | '7d' | '30d', from: string, to: string) => void;
  onApplyCustomRange: (from: string, to: string) => void;
}) {
  const adm = getAdminMessages();
  const [customOpen, setCustomOpen] = useState(activePreset === 'custom');
  const [draftFrom, setDraftFrom] = useState(customFrom);
  const [draftTo, setDraftTo] = useState(customTo);
  const [rangeError, setRangeError] = useState<string | null>(null);

  function choosePreset(preset: 'today' | '7d' | '30d') {
    setRangeError(null);
    setCustomOpen(false);
    const today = getVnTodayDateString();
    const from =
      preset === 'today'
        ? today
        : preset === '7d'
          ? shiftIsoDate(today, -6)
          : shiftIsoDate(today, -29);
    setDraftFrom(from);
    setDraftTo(today);
    onSelectPreset(preset, from, today);
  }

  function handleCustomSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!draftFrom || !draftTo) {
      setRangeError(adm.analytics.rangeRequired);
      return;
    }
    if (draftFrom > draftTo) {
      setRangeError(adm.analytics.rangeInvalid);
      return;
    }
    setRangeError(null);
    onApplyCustomRange(draftFrom, draftTo);
  }

  const presets: ReadonlyArray<{ key: 'today' | '7d' | '30d'; label: string }> = [
    { key: 'today', label: adm.analytics.presetToday },
    { key: '7d', label: adm.analytics.preset7d },
    { key: '30d', label: adm.analytics.preset30d },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label={adm.analytics.periodGroupLabel}>
        <span className="mr-1 font-mono text-xs font-bold text-ink-muted">{adm.analytics.periodGroupHeading}</span>
        {presets.map((p) => {
          const active = !customOpen && activePreset === p.key;
          return (
            <button
              key={p.key}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => choosePreset(p.key)}
              className={[
                'inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-nb border-2 border-black px-3.5 py-1.5 font-mono text-[13px] font-bold text-black shadow-nb-sm disabled:cursor-not-allowed disabled:bg-disabled-bg',
                active ? 'bg-yellow' : 'bg-white hover:bg-paper',
              ].join(' ')}
            >
              {active && <span aria-hidden="true">✓</span>}
              <span>{p.label}</span>
            </button>
          );
        })}

        <button
          type="button"
          disabled={disabled}
          aria-expanded={customOpen}
          aria-pressed={customOpen || activePreset === 'custom'}
          onClick={() => {
            setRangeError(null);
            setCustomOpen((prev) => !prev);
          }}
          className={[
            'inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-nb border-2 border-black px-3.5 py-1.5 font-mono text-[13px] font-bold text-black shadow-nb-sm disabled:cursor-not-allowed disabled:bg-disabled-bg',
            customOpen || activePreset === 'custom' ? 'bg-yellow' : 'bg-white hover:bg-paper',
          ].join(' ')}
        >
          {(customOpen || activePreset === 'custom') && <span aria-hidden="true">✓</span>}
          <span>{adm.analytics.presetCustom}</span>
        </button>
      </div>

      {customOpen && (
        <form
          onSubmit={handleCustomSubmit}
          className="flex flex-col gap-3 rounded-nb border-3 border-black bg-white p-3.5 shadow-nb-sm sm:flex-row sm:flex-wrap sm:items-end"
        >
          <div className="flex flex-col gap-1">
            <label htmlFor="analytics-from-date" className="font-mono text-xs font-bold text-ink">
              {adm.analytics.fromDateLabel}
            </label>
            <input
              id="analytics-from-date"
              type="date"
              value={draftFrom}
              onChange={(e) => setDraftFrom(e.target.value)}
              className="min-h-11 rounded-nb border-3 border-black bg-white px-3 py-1.5 font-mono text-sm text-ink"
            />
          </div>
          <div className="flex flex-col gap-1">
            <label htmlFor="analytics-to-date" className="font-mono text-xs font-bold text-ink">
              {adm.analytics.toDateLabel}
            </label>
            <input
              id="analytics-to-date"
              type="date"
              value={draftTo}
              onChange={(e) => setDraftTo(e.target.value)}
              className="min-h-11 rounded-nb border-3 border-black bg-white px-3 py-1.5 font-mono text-sm text-ink"
            />
          </div>
          <Button type="submit" variant="primary" disabled={disabled} className="px-4 py-2 text-xs">
            {adm.analytics.applyRange}
          </Button>
          {rangeError && (
            <p
              role="alert"
              className="!m-0 w-full rounded-nb border-2 border-red bg-red-tint px-3 py-1.5 font-body text-xs font-bold text-ink"
            >
              {rangeError}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
