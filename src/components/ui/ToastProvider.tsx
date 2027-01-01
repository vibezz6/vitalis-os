'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { FOCUS_CLASS } from '@/components/ui/tokens';

const DEFAULT_DURATION_MS = 5000;
const MAX_TOAST_QUEUE = 5;

export type ToastAction = {
  label: string;
  onClick: () => void;
};

export type ToastOptions = {
  message: string;
  action?: ToastAction;
  durationMs?: number;
};

type ActiveToast = ToastOptions & { id: number };

type ToastContextValue = {
  showToast: (options: ToastOptions | string) => void;
  dismissToast: () => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

function nodeContainsDialog(node: Node): boolean {
  if (node instanceof HTMLDialogElement) return true;
  if (node instanceof Element) {
    return node.tagName === 'DIALOG' || node.querySelector('dialog') !== null;
  }
  return false;
}

function mutationTouchesDialog(record: MutationRecord): boolean {
  if (record.type === 'attributes') {
    return (
      record.target instanceof HTMLDialogElement ||
      (record.target instanceof Element && record.target.tagName === 'DIALOG')
    );
  }
  if (record.type === 'childList') {
    for (const node of record.addedNodes) {
      if (nodeContainsDialog(node)) return true;
    }
    for (const node of record.removedNodes) {
      if (nodeContainsDialog(node)) return true;
    }
  }
  return false;
}

function getDialogOpenSnapshot(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('dialog[open]'));
}

function getDialogOpenServerSnapshot(): boolean {
  return false;
}

function subscribeDialogOpen(onStoreChange: () => void): () => void {
  if (typeof document === 'undefined' || !document.body || typeof MutationObserver === 'undefined') {
    return () => undefined;
  }
  let lastOpen = getDialogOpenSnapshot();
  const observer = new MutationObserver((records) => {
    if (!records.some(mutationTouchesDialog)) return;
    const nextOpen = getDialogOpenSnapshot();
    if (nextOpen !== lastOpen) {
      lastOpen = nextOpen;
      onStoreChange();
    }
  });
  observer.observe(document.body, {
    subtree: true,
    attributes: true,
    attributeFilter: ['open'],
    childList: true,
  });
  return () => observer.disconnect();
}

function ToastViewport({
  toast,
  onDismiss,
}: {
  toast: ActiveToast;
  onDismiss: () => void;
}) {
  const dialogOpen = useSyncExternalStore(
    subscribeDialogOpen,
    getDialogOpenSnapshot,
    getDialogOpenServerSnapshot,
  );
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(toast.durationMs ?? DEFAULT_DURATION_MS);
  const startedAtRef = useRef<number | null>(null);
  const timeoutRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timeoutRef.current != null) {
      window.clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    if (startedAtRef.current != null) {
      remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAtRef.current));
      startedAtRef.current = null;
    }
  }, []);

  const armTimer = useCallback(() => {
    clearTimer();
    if (remainingRef.current <= 0) {
      onDismiss();
      return;
    }
    startedAtRef.current = Date.now();
    timeoutRef.current = window.setTimeout(() => {
      timeoutRef.current = null;
      startedAtRef.current = null;
      onDismiss();
    }, remainingRef.current);
  }, [clearTimer, onDismiss]);

  useEffect(() => {
    remainingRef.current = toast.durationMs ?? DEFAULT_DURATION_MS;
    armTimer();
    return () => clearTimer();
  }, [toast.durationMs, toast.id, armTimer, clearTimer]);

  useEffect(() => {
    if (paused || dialogOpen) {
      clearTimer();
      return;
    }
    armTimer();
  }, [paused, dialogOpen, armTimer, clearTimer]);

  if (dialogOpen) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={(event) => {
        const next = event.relatedTarget;
        if (next instanceof Node && event.currentTarget.contains(next)) return;
        setPaused(false);
      }}
      className="fixed inset-x-0 bottom-20 z-40 flex justify-center px-4 sm:bottom-6"
    >
      <div className="inline-flex min-h-11 max-w-[min(28rem,calc(100vw-2rem))] items-center gap-1 rounded-full border border-outline-subtle bg-surface py-1 pr-1 pl-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
        <p className="min-w-0 truncate font-body text-[13px] text-on-surface text-pretty">{toast.message}</p>
        {toast.action ? (
          <button
            type="button"
            onClick={() => {
              toast.action?.onClick();
              onDismiss();
            }}
            className={`inline-flex min-h-11 shrink-0 items-center rounded-full px-2.5 font-body text-[12px] font-medium text-on-surface transition-[background-color,transform] duration-100 hover:bg-surface-container active:scale-[0.985] motion-reduce:active:scale-100 ${FOCUS_CLASS}`}
          >
            {toast.action.label}
          </button>
        ) : null}
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-surface-muted transition-colors duration-100 hover:text-on-surface ${FOCUS_CLASS}`}
        >
          <span aria-hidden="true">×</span>
        </button>
      </div>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ActiveToast | null>(null);
  const toastRef = useRef<ActiveToast | null>(null);
  const queueRef = useRef<ActiveToast[]>([]);
  const idRef = useRef(0);

  const presentToast = useCallback((next: ActiveToast | null) => {
    toastRef.current = next;
    setToast(next);
  }, []);

  const dismissToast = useCallback(() => {
    const queued = queueRef.current.shift() ?? null;
    presentToast(queued);
  }, [presentToast]);

  const showToast = useCallback((options: ToastOptions | string) => {
    const next = typeof options === 'string' ? { message: options } : options;
    idRef.current += 1;
    const incoming: ActiveToast = { ...next, id: idRef.current };
    const current = toastRef.current;
    if (current?.action && !incoming.action) {
      if (queueRef.current.length >= MAX_TOAST_QUEUE) {
        queueRef.current.shift();
      }
      queueRef.current.push(incoming);
      return;
    }
    presentToast(incoming);
  }, [presentToast]);

  const value = useMemo<ToastContextValue>(
    () => ({ showToast, dismissToast }),
    [showToast, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {toast ? <ToastViewport key={toast.id} toast={toast} onDismiss={dismissToast} /> : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within ToastProvider');
  }
  return ctx;
}
