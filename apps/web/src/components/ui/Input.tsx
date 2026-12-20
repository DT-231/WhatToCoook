import type { InputHTMLAttributes } from 'react';

type Props = InputHTMLAttributes<HTMLInputElement> & { id: string; label: string; error?: string };

export function Input({ id, label, error, className, ...rest }: Props) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black">
        {label}
      </label>
      <input
        id={id}
        className={[
          'min-h-11 w-full rounded-nb border-3 bg-white px-3.5 py-2.5 text-base text-black shadow-nb-sm focus-visible:shadow-nb',
          error ? 'border-red' : 'border-ink',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        {...rest}
      />
      {error && (
        <p id={`${id}-error`} className="rounded-nb border-2 border-red bg-error-bg px-2.5 py-1 text-sm text-black">
          ⚠ {error}
        </p>
      )}
    </div>
  );
}
