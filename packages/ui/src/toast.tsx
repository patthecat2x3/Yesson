import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useUiLabels } from './labels.js';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastInput {
  id?: string | undefined;
  message: string;
  action?: ToastAction | undefined;
  durationMs?: number | undefined;
}

export interface ToastItem {
  id: string;
  message: string;
  action?: ToastAction | undefined;
  durationMs: number;
}

interface ToastContextValue {
  pushToast: (input: ToastInput) => string;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

let toastSeq = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const labels = useUiLabels();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (input: ToastInput): string => {
      const id = input.id ?? `toast-${++toastSeq}`;
      const durationMs = input.durationMs ?? (input.action ? 6000 : 2600);

      const existingTimer = timersRef.current.get(id);
      if (existingTimer !== undefined) {
        window.clearTimeout(existingTimer);
        timersRef.current.delete(id);
      }

      setToasts((prev) => {
        const filtered = prev.filter((t) => t.id !== id);
        return [
          ...filtered.slice(-2),
          { id, message: input.message, action: input.action, durationMs },
        ];
      });

      if (durationMs > 0 && typeof window !== 'undefined') {
        const handle = window.setTimeout(() => {
          dismissToast(id);
        }, durationMs);
        timersRef.current.set(id, handle);
      }

      return id;
    },
    [dismissToast],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const t of timers.values()) {
        window.clearTimeout(t);
      }
      timers.clear();
    };
  }, []);

  return (
    <ToastContext.Provider value={{ pushToast, dismissToast }}>
      {children}
      {toasts.length > 0 &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-testid="toast-viewport"
            aria-live="polite"
            className="pointer-events-none fixed bottom-5 left-1/2 z-[var(--yesson-z-toast,80)] flex -translate-x-1/2 flex-col items-center gap-2"
          >
            {toasts.map((toast) => (
              <div
                key={toast.id}
                data-testid="global-toast"
                className="yesson-animate-toast-in pointer-events-auto inline-flex min-h-[36px] items-center gap-2.5 rounded-[8px] py-2 pl-3.5 pr-2.5 text-[13px] font-medium leading-none shadow-xl"
                style={{
                  backgroundColor: 'var(--yesson-tooltip-bg, #252525)',
                  color: 'var(--yesson-tooltip-fg, #f1f1ef)',
                  boxShadow: '0 8px 28px rgba(0,0,0,0.35), 0 0 0 1px rgba(255,255,255,0.08)',
                }}
              >
                <span className="leading-[1.2]">{toast.message}</span>
                {toast.action && (
                  <button
                    type="button"
                    data-testid="global-toast-action"
                    className="inline-flex h-6 shrink-0 items-center rounded px-2 text-[12px] font-semibold leading-none transition-opacity hover:opacity-85 cursor-pointer"
                    style={{ color: '#6cb3f8' }}
                    onClick={() => {
                      toast.action?.onClick();
                      dismissToast(toast.id);
                    }}
                  >
                    {toast.action.label}
                  </button>
                )}
                <button
                  type="button"
                  aria-label={labels.dismissNotification}
                  data-testid="global-toast-dismiss"
                  className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] opacity-65 transition-opacity hover:opacity-100 cursor-pointer"
                  onClick={() => dismissToast(toast.id)}
                >
                  <svg
                    width="13"
                    height="13"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M18 6 6 18" />
                    <path d="m6 6 12 12" />
                  </svg>
                </button>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    return {
      pushToast: () => '',
      dismissToast: () => {},
    };
  }
  return ctx;
}
