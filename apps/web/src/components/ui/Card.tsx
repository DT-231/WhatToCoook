import type { HTMLAttributes } from 'react';
import s from './ui.module.css';

export function Card({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={[s.card, className].filter(Boolean).join(' ')} {...rest} />;
}
