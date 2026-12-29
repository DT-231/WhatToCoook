'use client';

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';

type Props = {
  open: boolean;
  titleId: string;
  title: string;
  onClose: () => void;
  closeLabel: string;
  closeOnBackdropClick?: boolean;
  initialFocusId?: string;
  maxWidthClassName?: string;
  children: ReactNode;
};

function getFocusableElements(container: HTMLElement | null): NodeListOf<HTMLElement> | null {
  if (!container) return null;
  return container.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
  );
}

/** Hộp thoại Neo-Brutalism dùng chung: lớp phủ 60% ink, bẫy focus, Esc và trả focus về điểm mở. */
export function Modal({
  open,
  titleId,
  title,
  onClose,
  closeLabel,
  closeOnBackdropClick = false,
  initialFocusId,
  maxWidthClassName = 'max-w-[580px]',
  children,
}: Props) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const backdropPressRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      previousFocusRef.current = document.activeElement;
    }
    const target =
      (initialFocusId ? document.getElementById(initialFocusId) : null) ??
      getFocusableElements(dialogRef.current)?.[0];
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
    const focusables = getFocusableElements(dialogRef.current);
    if (!focusables || focusables.length === 0) {
      e.preventDefault();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first || document.activeElement === dialogRef.current) {
        e.preventDefault();
        last?.focus();
      }
    } else if (document.activeElement === last || document.activeElement === dialogRef.current) {
      e.preventDefault();
      first?.focus();
    }
  }

  return (
    <div
      data-testid="modal-backdrop"
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/60 p-4"
      onMouseDown={(e) => {
        const isBackdrop = e.target === e.currentTarget;
        if (isBackdrop) {
          e.preventDefault();
        }
        backdropPressRef.current = closeOnBackdropClick && isBackdrop;
      }}
      onClick={(e) => {
        if (closeOnBackdropClick && backdropPressRef.current && e.target === e.currentTarget) {
          onClose();
        }
        backdropPressRef.current = false;
      }}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`flex max-h-[90vh] w-full ${maxWidthClassName} flex-col gap-4 overflow-y-auto rounded-nb border-3 border-black bg-white p-5 shadow-nb-lg focus:outline-none md:p-7`}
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
