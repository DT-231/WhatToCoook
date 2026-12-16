import type { InputHTMLAttributes } from 'react';
import s from './ui.module.css';

type Props = InputHTMLAttributes<HTMLInputElement> & { id: string; label: string; error?: string };

export function Input({ id, label, error, className, ...rest }: Props) {
  return (
    <div className={s.field}>
      <label htmlFor={id} className={s.label}>{label}</label>
      <input
        id={id}
        className={[s.input, error ? s.inputError : '', className].filter(Boolean).join(' ')}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        {...rest}
      />
      {error && <p id={`${id}-error`} className={s.errorText}>⚠ {error}</p>}
    </div>
  );
}
