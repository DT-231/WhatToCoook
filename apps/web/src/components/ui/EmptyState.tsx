import s from './ui.module.css';

export function EmptyState({ message }: { message: string }) {
  return (
    <div className={s.state}>
      <div className={s.stateIcon} aria-hidden="true">?</div>
      <p>{message}</p>
    </div>
  );
}
