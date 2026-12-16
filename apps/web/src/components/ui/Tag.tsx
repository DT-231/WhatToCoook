import type { HTMLAttributes } from 'react';
import s from './ui.module.css';

export function Tag({ className, ...rest }: HTMLAttributes<HTMLSpanElement>) {
  return <span className={[s.tag, className].filter(Boolean).join(' ')} {...rest} />;
}
