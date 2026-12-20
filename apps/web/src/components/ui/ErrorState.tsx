import { Button } from './Button';

type Props = { message: string; retryLabel?: string; onRetry?: () => void };

export function ErrorState({ message, retryLabel, onRetry }: Props) {
  return (
    <div className="flex flex-col items-center gap-4 px-4 py-12 text-center" role="alert">
      <div
        className="grid size-16 place-items-center rounded-nb border-3 border-red bg-error-bg font-display text-2xl leading-[normal] font-extrabold text-black shadow-nb"
        aria-hidden="true"
      >
        !
      </div>
      <p>{message}</p>
      {onRetry && <Button onClick={onRetry}>{retryLabel}</Button>}
    </div>
  );
}
