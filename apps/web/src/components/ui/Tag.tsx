import type { HTMLAttributes } from 'react';

export function Tag({ className, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={[
        'inline-block rounded-full border-2 border-ink bg-yellow px-2.5 py-0.5 font-body text-xs leading-[normal] font-bold text-ink shadow-nb-sm',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    />
  );
}
