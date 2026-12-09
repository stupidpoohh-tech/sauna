import { forwardRef, useEffect, useId, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Link } from 'react-router';
import { AlertCircle, Loader2, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { ApiError } from '@/lib/api/types';

// ── Button ────────────────────────────────────────────────────────────────
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'quiet';
type Size = 'sm' | 'md' | 'lg';

const variantCls: Record<Variant, string> = {
  primary: 'bg-pine text-white hover:bg-pine-deep disabled:bg-line-strong',
  secondary: 'bg-surface text-ink border border-line-strong hover:border-ink/40 disabled:text-mute',
  ghost: 'text-ink hover:bg-ink/5 disabled:text-mute',
  quiet: 'text-pine hover:bg-pine-soft disabled:text-mute',
  danger: 'bg-surface text-danger border border-danger/40 hover:bg-danger-soft',
};
const sizeCls: Record<Size, string> = {
  sm: 'h-8 px-3 text-[13px] gap-1.5',
  md: 'h-10 px-4 text-sm gap-2',
  lg: 'h-12 px-5 text-[15px] gap-2',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  block?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, block, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center rounded-md font-medium transition-colors select-none disabled:cursor-not-allowed',
        variantCls[variant],
        sizeCls[size],
        block && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
});

export function ButtonLink({ to, variant = 'secondary', size = 'md', block, className, children }: { to: string; variant?: Variant; size?: Size; block?: boolean; className?: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className={cn('inline-flex items-center justify-center rounded-md font-medium transition-colors', variantCls[variant], sizeCls[size], block && 'w-full', className)}
    >
      {children}
    </Link>
  );
}

export function IconButton({ label, className, children, active, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'inline-grid size-10 shrink-0 place-items-center rounded-md text-ink transition-colors hover:bg-ink/5 disabled:text-mute/50 disabled:hover:bg-transparent',
        active && 'bg-pine-soft text-pine-deep',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

// ── Form fields ───────────────────────────────────────────────────────────
export function Field({ label, hint, error, children, htmlFor, optional }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode; htmlFor?: string; optional?: boolean }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={htmlFor} className="flex items-baseline gap-1.5 text-[13px] font-medium text-ink">
        {label}
        {optional && <span className="text-[12px] font-normal text-mute">선택</span>}
      </label>
      {children}
      {error ? (
        <p className="flex items-center gap-1 text-[12px] text-danger" role="alert">
          <AlertCircle className="size-3.5" /> {error}
        </p>
      ) : hint ? (
        <p className="text-[12px] text-mute">{hint}</p>
      ) : null}
    </div>
  );
}

const inputCls =
  'w-full rounded-md border border-line-strong bg-surface px-3 text-[15px] text-ink placeholder:text-mute/70 focus:border-pine focus:outline-none focus:ring-2 focus:ring-pine/15 disabled:bg-paper';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(inputCls, 'h-11', className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cn(inputCls, 'min-h-24 py-2.5 leading-relaxed', className)} {...rest} />;
});

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(inputCls, 'h-11 appearance-none bg-[length:12px] bg-[right_12px_center] bg-no-repeat pr-8', className)} style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2 4l4 4 4-4' fill='none' stroke='%237D847D' stroke-width='1.5'/%3E%3C/svg%3E\")" }} {...rest}>
      {children}
    </select>
  );
}

export function Segmented<T extends string>({ value, onChange, options, className, size = 'md', ariaLabel }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode }[]; className?: string; size?: 'sm' | 'md'; ariaLabel?: string }) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cn('inline-flex rounded-md border border-line bg-surface p-0.5', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'rounded-[5px] px-3 font-medium whitespace-nowrap transition-colors',
            size === 'sm' ? 'h-7 text-[12px]' : 'h-8 text-[13px]',
            value === o.value ? 'bg-ink text-white' : 'text-mute hover:text-ink',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Chip({ active, onClick, children, className }: { active?: boolean; onClick?: () => void; children: ReactNode; className?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'h-8 shrink-0 rounded-full border px-3 text-[13px] whitespace-nowrap transition-colors',
        active ? 'border-ink bg-ink text-white' : 'border-line-strong bg-surface text-ink hover:border-ink/40',
        className,
      )}
    >
      {children}
    </button>
  );
}

// ── Rating ────────────────────────────────────────────────────────────────
function TangMark({ filled, size }: { filled: boolean; size: number }) {
  return <img alt="" src={filled ? '/social/hit.webp' : '/social/target.webp'} width={size} height={size} style={{ imageRendering: 'pixelated' }} />;
}
export function RatingInput({ value, onChange, label = '만족도' }: { value: number | null; onChange: (v: number | null) => void; label?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex items-center gap-1">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={value === n}
          aria-label={`${n}탕 (${n}점)`}
          onClick={() => onChange(value === n ? null : n)}
          className="grid size-10 place-items-center rounded-md hover:bg-ink/5"
        >
          <TangMark filled={n <= (value ?? 0)} size={32} />
        </button>
      ))}
      {value != null && (
        <button type="button" className="ml-1 text-[12px] text-mute underline-offset-2 hover:underline" onClick={() => onChange(null)}>
          지우기
        </button>
      )}
    </div>
  );
}

export function RatingDisplay({ value, count, className, compact=false }: { value: number | null | undefined; count?: number; className?: string; compact?: boolean }) {
  if (compact) return value == null ? null : <span role="img" aria-label={`5점 만점에 ${value}점`} className={cn('inline-flex shrink-0 items-center gap-0.5',className)}>{[1,2,3,4,5].map(n=><TangMark key={n} filled={n<=Math.round(value)} size={14}/>)}</span>;
  if (value == null) return <span className={cn('text-mute', className)}>평가 없음</span>;
  return (
    <span className={cn('inline-flex items-center gap-1 num', className)}>
      {[1, 2, 3, 4, 5].map(n => <TangMark key={n} filled={n <= Math.round(value)} size={14} />)}
      {value.toFixed(1)}탕
      {count != null && <span className="text-mute">({count})</span>}
    </span>
  );
}

// ── States ────────────────────────────────────────────────────────────────
export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('size-5 animate-spin text-mute', className)} aria-label="불러오는 중" />;
}

export function LoadingBlock({ label = '불러오는 중', className }: { label?: string; className?: string }) {
  return (
    <div className={cn('flex min-h-40 flex-col items-center justify-center gap-2 text-[13px] text-mute', className)} role="status">
      <Spinner />
      {label}
    </div>
  );
}

export function EmptyState({ icon, title, body, action, className }: { icon?: ReactNode; title: string; body?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center px-6 py-12 text-center', className)}>
      {icon && <div className="mb-4 text-mute">{icon}</div>}
      <p className="text-[15px] font-medium text-ink">{title}</p>
      {body && <div className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-mute">{body}</div>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const msg = error instanceof Error ? error.message : '문제가 발생했습니다.';
  return (
    <div className={cn('flex flex-col items-center px-6 py-12 text-center', className)} role="alert">
      <AlertCircle className="mb-3 size-6 text-danger" />
      <p className="text-[15px] font-medium">불러오지 못했습니다</p>
      <p className="mt-1 text-[13px] text-mute">{msg}</p>
      {error instanceof ApiError && error.detail && (
        <p className="mt-1 max-w-full break-all text-[11px] text-mute/80" data-testid="error-detail">
          오류 코드: {error.detail}
        </p>
      )}
      {onRetry && (
        <Button className="mt-4" size="sm" onClick={onRetry}>
          다시 시도
        </Button>
      )}
    </div>
  );
}

export function Notice({ tone = 'info', title, children, className }: { tone?: 'info' | 'warn' | 'error'; title?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'rounded-md border px-3 py-2.5 text-[13px] leading-relaxed',
        tone === 'info' && 'border-line bg-surface text-mute',
        tone === 'warn' && 'border-wood bg-[#faf5ec] text-[#6b5638]',
        tone === 'error' && 'border-danger/30 bg-danger-soft text-danger',
        className,
      )}
      role={tone === 'error' ? 'alert' : undefined}
    >
      {title && <p className="mb-0.5 font-semibold">{title}</p>}
      {children}
    </div>
  );
}

// ── Sheet / Dialog ────────────────────────────────────────────────────────
export function Sheet({ open, onClose, title, children, footer, size = 'md', labelledBy }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'md' | 'lg'; labelledBy?: string }) {
  const id = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    const t = window.setTimeout(() => panel.current?.querySelector<HTMLElement>('input, textarea, select, button:not([data-close])')?.focus(), 30);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.clearTimeout(t);
      prev?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true" aria-labelledby={labelledBy ?? (title ? id : undefined)}>
      <div className="absolute inset-0 bg-ink/30" onClick={onClose} aria-hidden />
      <div
        ref={panel}
        className={cn(
          'relative flex max-h-[min(88dvh,760px)] w-full flex-col rounded-t-xl bg-surface shadow-float sm:rounded-xl',
          size === 'lg' ? 'sm:max-w-2xl' : 'sm:max-w-md',
        )}
      >
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
          <h2 id={id} className="text-[15px] font-semibold">
            {title}
          </h2>
          <IconButton label="닫기" data-close onClick={onClose} className="-mr-2 size-9">
            <X className="size-5" />
          </IconButton>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="safe-bottom border-t border-line px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({ open, title, body, confirmLabel = '확인', danger, loading, onConfirm, onClose }: { open: boolean; title: string; body?: ReactNode; confirmLabel?: string; danger?: boolean; loading?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            취소
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} loading={loading} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      }
    >
      <div className="text-[14px] leading-relaxed text-mute">{body}</div>
    </Sheet>
  );
}

// ── Page header ───────────────────────────────────────────────────────────
export function PageHeader({ title, eyebrow, actions, back, className }: { title: ReactNode; eyebrow?: ReactNode; actions?: ReactNode; back?: ReactNode; className?: string }) {
  return (
    <header className={cn('page-heading flex flex-wrap items-end justify-between gap-x-3 gap-y-2 px-5 pt-5 pb-4 lg:px-8 lg:pt-8', className)}>
      <div className="min-w-0">
        {back}
        {eyebrow && <p className="eyebrow mb-1">{eyebrow}</p>}
        <h1 className="break-words text-[22px] font-semibold tracking-tight lg:text-[26px]">{title}</h1>
      </div>
      {actions && <div className="flex max-w-full flex-wrap items-center gap-1">{actions}</div>}
    </header>
  );
}

export function Stat({ label, value, sub, hint, className, testId }: { label: string; value: ReactNode; sub?: ReactNode; hint?: ReactNode; className?: string; testId?: string }) {
  sub = sub ?? hint;
  return (
    <div className={cn('stat-block min-w-0', className)} data-testid={testId}>
      <div className="num text-[20px] leading-tight font-semibold tracking-tight" data-value>{value}</div>
      <div className="mt-0.5 text-[12px] leading-snug text-mute">{label}</div>
      {sub && <div className="text-[11px] text-mute">{sub}</div>}
    </div>
  );
}

export function SectionTitle({ children, action, className }: { children: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('section-heading mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2', className)}>
      <h2 className="text-[15px] font-semibold">{children}</h2>
      {action}
    </div>
  );
}
