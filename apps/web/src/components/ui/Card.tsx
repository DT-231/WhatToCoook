import type { HTMLAttributes } from 'react';

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={['rounded-nb border-3 border-ink bg-white p-4 shadow-nb md:p-6', className].filter(Boolean).join(' ')}
      {...rest}
    />
  );
}
