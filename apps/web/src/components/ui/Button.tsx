import type { ButtonHTMLAttributes } from 'react';
import s from './ui.module.css';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'danger' };

export function Button({ variant = 'primary', className, type = 'button', ...rest }: Props) {
  const v = variant === 'primary' ? '' : s[variant];
  return <button type={type} className={[s.button, v, className].filter(Boolean).join(' ')} {...rest} />;
}
