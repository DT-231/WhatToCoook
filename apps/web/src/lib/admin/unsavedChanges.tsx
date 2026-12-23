'use client';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { getAdminMessages } from '@/lib/i18n';

type UnsavedRegistration = {
  dirty: boolean;
  onConfirmDiscard?: () => void;
};

type RequestLeaveOptions = {
  clearDirtyOnConfirm?: boolean;
};

type UnsavedContextValue = {
  dirty: boolean;
  setRegistration: (reg: UnsavedRegistration) => void;
  requestLeave: (
    proceed: () => void,
    returnFocusTo?: HTMLElement | null,
    options?: RequestLeaveOptions,
  ) => void;
};

const UnsavedChangesContext = createContext<UnsavedContextValue>({
  dirty: false,
  setRegistration: () => {},
  requestLeave: (proceed) => proceed(),
});

const HISTORY_INDEX_KEY = '__wtcHistIdx';
let nextHistorySeq = typeof Date !== 'undefined' ? Date.now() * 1000 : 1000;

function allocateHistoryIndex(minExisting?: number): number {
  const base = typeof Date !== 'undefined' ? Date.now() * 1000 : 1000;
  nextHistorySeq = Math.max(nextHistorySeq, minExisting ?? 0, base) + 1;
  return nextHistorySeq;
}

export function readHistoryIndex(state: unknown): number | undefined {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return undefined;
  const val = (state as Record<string, unknown>)[HISTORY_INDEX_KEY];
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

export function withHistoryIndex(state: unknown, idx: number): Record<string, unknown> {
  if (state && typeof state === 'object' && !Array.isArray(state)) {
    return { ...(state as Record<string, unknown>), [HISTORY_INDEX_KEY]: idx };
  }
  return { [HISTORY_INDEX_KEY]: idx };
}

type HistoryLike = Pick<History, 'state' | 'pushState' | 'replaceState' | 'back' | 'forward'>;
type WindowHistoryHost = {
  history: HistoryLike;
  addEventListener: Window['addEventListener'];
  removeEventListener: Window['removeEventListener'];
};

export function installUnsavedPopStateGuard(
  win: WindowHistoryHost,
  getDirty: () => boolean,
  requestConfirmLeave: (proceedHistory: () => void) => void,
): () => void {
  let active = true;
  let restoringPopstate = false;
  let bypassingPopstate = false;

  const existingIdx = readHistoryIndex(win.history.state);
  let currentIdx = existingIdx ?? allocateHistoryIndex();
  if (existingIdx !== undefined) {
    nextHistorySeq = Math.max(nextHistorySeq, existingIdx);
  }

  const prevPushState = win.history.pushState;
  const prevReplaceState = win.history.replaceState;

  if (existingIdx === undefined) {
    prevReplaceState.call(win.history, withHistoryIndex(win.history.state, currentIdx), '');
  }

  const wtcPushState: History['pushState'] = function pushState(data, unused, url) {
    let nextData = data;
    if (active) {
      const idx = allocateHistoryIndex();
      currentIdx = idx;
      nextData = withHistoryIndex(data, idx);
    }
    return url !== undefined
      ? prevPushState.call(win.history, nextData, unused, url)
      : prevPushState.call(win.history, nextData, unused);
  };

  const wtcReplaceState: History['replaceState'] = function replaceState(data, unused, url) {
    let nextData = data;
    if (active) {
      const idx = readHistoryIndex(data) ?? currentIdx;
      currentIdx = idx;
      nextData = withHistoryIndex(data, idx);
    }
    return url !== undefined
      ? prevReplaceState.call(win.history, nextData, unused, url)
      : prevReplaceState.call(win.history, nextData, unused);
  };

  win.history.pushState = wtcPushState;
  win.history.replaceState = wtcReplaceState;

  const handlePopState = (e: PopStateEvent) => {
    const targetIdx = readHistoryIndex(e.state);

    if (bypassingPopstate) {
      bypassingPopstate = false;
      if (targetIdx !== undefined) {
        currentIdx = targetIdx;
      }
      return;
    }
    if (restoringPopstate) {
      restoringPopstate = false;
      if (targetIdx !== undefined) {
        currentIdx = targetIdx;
      }
      e.stopImmediatePropagation();
      return;
    }
    if (!getDirty()) {
      if (targetIdx !== undefined) {
        currentIdx = targetIdx;
      }
      return;
    }
    if (targetIdx !== undefined && targetIdx === currentIdx) {
      return;
    }

    const isForward = targetIdx !== undefined && targetIdx > currentIdx;
    e.stopImmediatePropagation();
    restoringPopstate = true;
    if (isForward) {
      win.history.back();
    } else {
      win.history.forward();
    }

    requestConfirmLeave(() => {
      bypassingPopstate = true;
      if (isForward) {
        win.history.forward();
      } else {
        win.history.back();
      }
    });
  };

  win.addEventListener('popstate', handlePopState, true);

  return () => {
    active = false;
    win.removeEventListener('popstate', handlePopState, true);
    if (win.history.pushState === wtcPushState) {
      win.history.pushState = prevPushState;
    }
    if (win.history.replaceState === wtcReplaceState) {
      win.history.replaceState = prevReplaceState;
    }
  };
}

export type UnsavedChangesMessages = {
  title: string;
  body: string;
  stay: string;
  leave: string;
  closeDialog?: string;
};

export function UnsavedChangesProvider({
  children,
  messages,
}: {
  children: ReactNode;
  messages?: UnsavedChangesMessages;
}) {
  const router = useRouter();
  const [reg, setReg] = useState<UnsavedRegistration>({ dirty: false });
  const [pendingLeave, setPendingLeave] = useState<{
    proceed: () => void;
    returnFocusTo: HTMLElement | null;
    clearDirtyOnConfirm: boolean;
  } | null>(null);

  const dirtyRef = useRef(false);
  const discardRef = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    dirtyRef.current = reg.dirty;
    discardRef.current = reg.onConfirmDiscard;
  }, [reg]);

  const setRegistration = useCallback((next: UnsavedRegistration) => {
    dirtyRef.current = next.dirty;
    discardRef.current = next.onConfirmDiscard;
    setReg((prev) =>
      prev.dirty === next.dirty && prev.onConfirmDiscard === next.onConfirmDiscard ? prev : next,
    );
    if (!next.dirty) {
      setPendingLeave(null);
    }
  }, []);

  const requestLeave = useCallback(
    (
      proceed: () => void,
      returnFocusTo?: HTMLElement | null,
      options?: RequestLeaveOptions,
    ) => {
      if (!dirtyRef.current) {
        proceed();
        return;
      }
      setPendingLeave({
        proceed,
        returnFocusTo: returnFocusTo ?? null,
        clearDirtyOnConfirm: options?.clearDirtyOnConfirm ?? true,
      });
    },
    [],
  );

  // Cảnh báo trình duyệt khi đóng tab / reload / đi URL ngoài trong lúc form dirty.
  useEffect(() => {
    if (!reg.dirty || typeof window === 'undefined') return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [reg.dirty]);

  // Chặn click link nội bộ khi đang có thay đổi chưa lưu.
  useEffect(() => {
    if (!reg.dirty || typeof document === 'undefined') return;
    const handleDocumentClick = (e: MouseEvent) => {
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }
      const target = e.target;
      if (!(target instanceof Element)) return;
      const anchor = target.closest('a[href]');
      if (!(anchor instanceof HTMLAnchorElement)) return;
      if (anchor.target && anchor.target !== '_self') return;
      if (anchor.hasAttribute('download')) return;

      const rawHref = anchor.getAttribute('href');
      if (!rawHref || rawHref.startsWith('#')) return;

      let resolved: URL;
      try {
        resolved = new URL(anchor.href, window.location.href);
      } catch {
        return;
      }
      if (resolved.origin !== window.location.origin) return;
      const nextUrl = `${resolved.pathname}${resolved.search}${resolved.hash}`;
      const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextUrl === currentUrl) return;

      e.preventDefault();
      e.stopPropagation();
      requestLeave(() => {
        discardRef.current?.();
        dirtyRef.current = false;
        router.push(nextUrl);
      }, anchor);
    };

    document.addEventListener('click', handleDocumentClick, true);
    return () => {
      document.removeEventListener('click', handleDocumentClick, true);
    };
  }, [reg.dirty, requestLeave, router]);

  // Chặn nút Back/Forward của trình duyệt khi form dirty mà không để lại history thừa khi sạch.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    return installUnsavedPopStateGuard(
      window,
      () => dirtyRef.current,
      (proceedHistory) => {
        requestLeave(() => {
          discardRef.current?.();
          dirtyRef.current = false;
          proceedHistory();
        });
      },
    );
  }, [requestLeave]);

  const handleStay = useCallback(() => {
    const focusTarget = pendingLeave?.returnFocusTo;
    setPendingLeave(null);
    if (focusTarget && focusTarget.isConnected) {
      focusTarget.focus();
    }
  }, [pendingLeave]);

  const handleConfirmLeave = useCallback(() => {
    const pending = pendingLeave;
    setPendingLeave(null);
    if (pending?.clearDirtyOnConfirm !== false) {
      setReg({ dirty: false });
    }
    pending?.proceed();
  }, [pendingLeave]);

  const value = useMemo<UnsavedContextValue>(
    () => ({ dirty: reg.dirty, setRegistration, requestLeave }),
    [reg.dirty, setRegistration, requestLeave],
  );

  const adm = getAdminMessages();
  const resolvedMessages: UnsavedChangesMessages = messages ?? adm.unsaved;
  const closeDialogLabel = resolvedMessages.closeDialog ?? adm.common.closeDialog;
  return (
    <UnsavedChangesContext.Provider value={value}>
      {children}
      <Modal
        open={Boolean(pendingLeave)}
        titleId="unsaved-leave-title"
        title={resolvedMessages.title}
        closeLabel={closeDialogLabel}
        onClose={handleStay}
        initialFocusId="unsaved-stay-btn"
      >
        <p className="!m-0 text-sm leading-normal text-ink">
          {resolvedMessages.body}
        </p>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
          <Button
            id="unsaved-stay-btn"
            type="button"
            variant="primary"
            onClick={handleStay}
          >
            {resolvedMessages.stay}
          </Button>
          <Button
            id="unsaved-confirm-btn"
            type="button"
            variant="danger"
            onClick={handleConfirmLeave}
          >
            {resolvedMessages.leave}
          </Button>
        </div>
      </Modal>
    </UnsavedChangesContext.Provider>
  );
}

export function useRegisterUnsavedChanges(dirty: boolean, onConfirmDiscard?: () => void) {
  const { setRegistration } = useContext(UnsavedChangesContext);
  useEffect(() => {
    setRegistration({ dirty, onConfirmDiscard });
  }, [dirty, onConfirmDiscard, setRegistration]);

  useEffect(() => {
    return () => {
      setRegistration({ dirty: false });
    };
  }, [setRegistration]);
}

export function useUnsavedNavigation() {
  return useContext(UnsavedChangesContext);
}
