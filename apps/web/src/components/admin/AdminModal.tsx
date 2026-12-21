'use client';

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { getAdminMessages } from '@/lib/i18n';

type Props = {
  open: boolean;
  titleId: string;
  title: string;
  onClose: () => void;
  closeLabel?: string;
  initialFocusId?: string;
  maxWidthClassName?: string;
  children: ReactNode;
};

/** Hộp thoại Neo-Brutalism dùng chung: lớp phủ 60% ink, bẫy focus, Esc và trả focus về điểm mở. */
export function AdminModal({
  open,
  titleId,
  title,
  onClose,
  closeLabel = getAdminMessages().common.closeDialog,
  initialFocusId,
  maxWidthClassName = 'max-w-[580px]',
  children,
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement;
    }
    const target =
      (initialFocusId ? document.getElementById(initialFocusId) : null) ??
      dialogRef.current?.querySelector<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      );
    target?.focus();
    return () => {
      const prev = previousFocusRef.current;
      previousFocusRef.current = null;
      if (prev && prev.isConnected) {
        prev.focus();
      }
    };
  }, [open, initialFocusId]);

  if (!open) return null;

  function handleKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab' || !dialogRef.current) return;
    const focusables = dialogRef.current.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
    );
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last?.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first?.focus();
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4"
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`flex max-h-[90vh] w-full ${maxWidthClassName} flex-col gap-4 overflow-y-auto rounded-nb border-3 border-black bg-white p-5 shadow-nb-lg md:p-7`}
      >
        <div className="flex items-start justify-between gap-3">
          <h2
            id={titleId}
            className="!m-0 min-w-0 flex-1 font-display text-lg leading-tight font-extrabold break-words text-black md:text-xl"
          >
            {title}
          </h2>
          <button
            type="button"
            aria-label={closeLabel}
            onClick={onClose}
            className="inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-nb border-3 border-black bg-white font-mono text-lg font-bold text-black shadow-nb-sm"
          >
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
