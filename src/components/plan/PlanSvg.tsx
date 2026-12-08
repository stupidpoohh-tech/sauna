import { useId, useMemo } from 'react';
import { contentBounds } from '@/lib/floorplan/geometry';
import type { PlanData } from '@/lib/floorplan/types';
import { CATEGORY_LABEL, type Category } from '@/lib/types';
import { cn } from '@/lib/cn';
import { ObjectShape } from './ObjectShape';

/** Read-only plan drawing. `fit="content"` crops to the drawn objects (thumbnails). */
export function PlanSvg({
  plan,
  fit = 'content',
  padding = 24,
  className,
  title,
  showSmallLabels,
}: {
  plan: PlanData;
  fit?: 'content' | 'canvas';
  padding?: number;
  className?: string;
  title?: string;
  showSmallLabels?: boolean;
}) {
  const uid = useId().replace(/:/g, '');
  const viewBox = useMemo(() => {
    const b = fit === 'content' ? contentBounds(plan.objects) : null;
    if (!b) return `0 0 ${plan.canvas.width} ${plan.canvas.height}`;
    const w = b.maxX - b.minX;
    const h = b.maxY - b.minY;
    const pad = Math.max(padding, Math.max(w, h) * 0.04);
    return `${b.minX - pad} ${b.minY - pad} ${w + pad * 2} ${h + pad * 2}`;
  }, [plan, fit, padding]);
  const objects = useMemo(() => plan.objects.slice().sort((a, b) => a.zIndex - b.zIndex), [plan.objects]);
  return (
    <svg viewBox={viewBox} className={cn('block h-full w-full', className)} preserveAspectRatio="xMidYMid meet" role="img" aria-label={title ?? '내부 평면도'}>
      {objects.map((o) => (
        <ObjectShape key={o.id} o={o} uid={uid} showSmallLabels={showSmallLabels} />
      ))}
    </svg>
  );
}

/** Placeholder for places without a plan: an empty drafting sheet, never a stock image. */
export function BlankPlan({ category, className, compact }: { category?: Category | null; className?: string; compact?: boolean }) {
  return (
    <div className={cn('grid-paper relative flex h-full w-full items-center justify-center bg-[#ffffff]', className)}>
      <div className="absolute inset-3 rounded-sm border border-dashed border-pine/25" aria-hidden />
      <div className="relative text-center">
        {category && <p className="eyebrow">{CATEGORY_LABEL[category]}</p>}
        {!compact && <p className="mt-0.5 text-[12px] text-mute">평면도 없음</p>}
      </div>
    </div>
  );
}

export function PlanThumb({ plan, category, className, title }: { plan: PlanData | null | undefined; category?: Category | null; className?: string; title?: string }) {
  if (!plan || plan.objects.length === 0) return <BlankPlan category={category} className={className} compact={false} />;
  return (
    <div className={cn('bg-[#ffffff]', className)}>
      <PlanSvg plan={plan} title={title} padding={20} />
    </div>
  );
}
