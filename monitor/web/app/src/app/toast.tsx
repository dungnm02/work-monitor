import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';

// One message at a time, at the bottom of the page, for 5 s (the old board's toast). Errors are role=alert, ok messages
// role=status. Mounted once in main.tsx; any component gets the function with useToast().
export interface ToastOptions {
  ok?: boolean;
}
export type ToastFn = (message: string, options?: ToastOptions) => void;

const SHOW_MS = 5000;

interface Current {
  id: number;
  message: string;
  ok: boolean;
}

const ToastContext = createContext<ToastFn | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<Current | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const seq = useRef(0);

  const toast = useCallback<ToastFn>((message, options) => {
    clearTimeout(timer.current);
    seq.current += 1;
    const id = seq.current;
    setCurrent({ id, message, ok: options?.ok === true });
    timer.current = setTimeout(() => {
      setCurrent((prev) => (prev?.id === id ? null : prev));
    }, SHOW_MS);
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <ToastContext.Provider value={toast}>
      {children}
      {/* bottom-20 keeps the toast above the worklog reminder, which sits bottom-right on the same baseline. */}
      {current && (
        <div
          key={current.id}
          role={current.ok ? 'status' : 'alert'}
          className={`fixed bottom-20 left-1/2 z-[60] max-w-[min(90vw,520px)] -translate-x-1/2 rounded-xl px-3.5 py-2.5 text-sm shadow-card ${current.ok ? 'bg-ok text-on-accent' : 'bg-danger text-on-accent'}`}
        >
          {current.message}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastFn {
  const toast = useContext(ToastContext);
  if (!toast) throw new Error('useToast must be used inside ToastProvider');
  return toast;
}
