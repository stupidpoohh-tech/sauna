import { create } from 'zustand';

export interface Toast {
  id: number;
  message: string;
  tone: 'default' | 'error';
  action?: { label: string; onClick: () => void };
}

interface ToastState {
  toasts: Toast[];
  push: (message: string, opts?: { tone?: Toast['tone']; action?: Toast['action']; duration?: number }) => void;
  dismiss: (id: number) => void;
}

let seq = 0;

export const useToast = create<ToastState>((set, get) => ({
  toasts: [],
  push: (message, opts = {}) => {
    const id = ++seq;
    set({ toasts: [...get().toasts.slice(-2), { id, message, tone: opts.tone ?? 'default', action: opts.action }] });
    window.setTimeout(() => get().dismiss(id), opts.duration ?? (opts.tone === 'error' ? 6000 : 3200));
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));

export const toast = {
  show: (m: string, action?: Toast['action']) => useToast.getState().push(m, { action }),
  error: (e: unknown) => useToast.getState().push(e instanceof Error ? e.message : String(e), { tone: 'error' }),
};
