import type { ButtonHTMLAttributes } from 'react';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' };

const variants = {
  primary: 'bg-orange',
  secondary: 'bg-white',
  danger: 'bg-red',
} as const;

const base =
  'inline-flex min-h-11 cursor-pointer items-center justify-center rounded-nb border-3 border-black px-6 py-3 font-mono text-[15px] leading-[normal] font-bold tracking-[0.02em] text-black shadow-nb transition-[transform,box-shadow] duration-(--dur) ease-(--ease) enabled:hover:shadow-nb-hover enabled:active:shadow-nb-none motion-safe:enabled:hover:[transform:translate(-2px,-2px)] motion-safe:enabled:active:[transform:translate(4px,4px)] motion-reduce:transition-none disabled:cursor-not-allowed disabled:bg-disabled-bg disabled:text-ink-muted disabled:shadow-none';

export function Button({ variant = 'primary', className, type = 'button', ...rest }: Props) {
  return <button type={type} className={[base, variants[variant], className].filter(Boolean).join(' ')} {...rest} />;
}
