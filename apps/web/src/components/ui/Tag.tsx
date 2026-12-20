import type { HTMLAttributes } from 'react';

export function Tag({ className, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={[
        'inline-flex items-center rounded-nb border-2 border-black bg-yellow px-2 py-1 font-mono text-xs leading-4 font-medium tracking-[0.02em] text-black',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    />
  );
}
