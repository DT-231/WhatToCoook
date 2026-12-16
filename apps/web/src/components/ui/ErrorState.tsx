import { Button } from './Button';
import s from './ui.module.css';

type Props = { message: string; retryLabel?: string; onRetry?: () => void };

export function ErrorState({ message, retryLabel, onRetry }: Props) {
  return (
    <div className={s.state} role="alert">
      <div className={`${s.stateIcon} ${s.stateError}`} aria-hidden="true">!</div>
      <p>{message}</p>
      {onRetry && <Button onClick={onRetry}>{retryLabel}</Button>}
    </div>
  );
}
