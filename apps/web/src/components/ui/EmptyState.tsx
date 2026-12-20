export function EmptyState({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center gap-4 px-4 py-12 text-center">
      <div
        className="grid size-16 place-items-center rounded-nb border-3 border-black bg-yellow font-display text-2xl leading-[normal] font-extrabold text-black shadow-nb"
        aria-hidden="true"
      >
        ?
      </div>
      <p>{message}</p>
    </div>
  );
}
