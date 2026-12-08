import { X } from 'lucide-react';
import { useToast } from '@/stores/toast';
import { cn } from '@/lib/cn';

export function Toaster() {
  const toasts = useToast((s) => s.toasts);
  const dismiss = useToast((s) => s.dismiss);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-[80] flex flex-col items-center gap-2 px-4 lg:bottom-6" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.tone === 'error' ? 'alert' : 'status'}
          className={cn('pointer-events-auto flex max-w-md items-center gap-3 rounded-md px-4 py-2.5 text-[13px] shadow-float', t.tone === 'error' ? 'bg-danger text-white' : 'bg-ink text-white')}
        >
          <span className="flex-1">{t.message}</span>
          {t.action && (
            <button type="button" className="font-semibold underline-offset-2 hover:underline" onClick={() => (t.action!.onClick(), dismiss(t.id))}>
              {t.action.label}
            </button>
          )}
          <button type="button" aria-label="닫기" onClick={() => dismiss(t.id)} className="opacity-70 hover:opacity-100">
            <X className="size-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
