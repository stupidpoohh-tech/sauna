import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { IconButton } from '@/components/ui';
import type { PlanData } from '@/lib/floorplan/types';
import { PlanSvg } from './PlanSvg';

/** Pan/zoom wrapper for read-only content (pointer + pinch + wheel). */
export function ZoomPan({ children, className }: { children: ReactNode; className?: string }) {
  const [t, setT] = useState({ x: 0, y: 0, k: 1 });
  const box = useRef<HTMLDivElement>(null);
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const start = useRef<{ t: typeof t; mid: { x: number; y: number }; dist: number } | null>(null);

  const zoomAround = (factor: number, cx: number, cy: number) =>
    setT((p) => {
      const k = Math.max(1, Math.min(8, p.k * factor));
      const r = box.current!.getBoundingClientRect();
      const px = cx - r.left;
      const py = cy - r.top;
      const x = px - ((px - p.x) * k) / p.k;
      const y = py - ((py - p.y) * k) / p.k;
      return k === 1 ? { x: 0, y: 0, k: 1 } : { x, y, k };
    });

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      zoomAround(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const snapshot = () => {
    const arr = [...pts.current.values()];
    const mid = arr.length === 2 ? { x: (arr[0].x + arr[1].x) / 2, y: (arr[0].y + arr[1].y) / 2 } : arr[0];
    const dist = arr.length === 2 ? Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y) : 1;
    start.current = { t, mid, dist };
  };

  return (
    <div
      ref={box}
      className={`relative overflow-hidden ${className ?? ''}`}
      style={{ touchAction: t.k > 1 ? 'none' : 'pan-y' }}
      onPointerDown={(e) => {
        pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
        snapshot();
      }}
      onPointerMove={(e) => {
        if (!pts.current.has(e.pointerId) || !start.current) return;
        pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const arr = [...pts.current.values()];
        const s = start.current;
        if (arr.length === 2) {
          const mid = { x: (arr[0].x + arr[1].x) / 2, y: (arr[0].y + arr[1].y) / 2 };
          const dist = Math.hypot(arr[0].x - arr[1].x, arr[0].y - arr[1].y);
          const k = Math.max(1, Math.min(8, (s.t.k * dist) / s.dist));
          const r = box.current!.getBoundingClientRect();
          const px = s.mid.x - r.left;
          const py = s.mid.y - r.top;
          setT({ k, x: px - ((px - s.t.x) * k) / s.t.k + (mid.x - s.mid.x), y: py - ((py - s.t.y) * k) / s.t.k + (mid.y - s.mid.y) });
        } else if (s.t.k > 1) {
          setT({ ...s.t, x: s.t.x + (arr[0].x - s.mid.x), y: s.t.y + (arr[0].y - s.mid.y) });
        }
      }}
      onPointerUp={(e) => {
        pts.current.delete(e.pointerId);
        if (pts.current.size) snapshot();
        else start.current = null;
      }}
      onPointerCancel={(e) => {
        pts.current.delete(e.pointerId);
        start.current = null;
      }}
      onDoubleClick={(e) => zoomAround(t.k > 1 ? 0 : 2, e.clientX, e.clientY)}
    >
      <div className="h-full w-full origin-top-left" style={{ transform: `translate(${t.x}px, ${t.y}px) scale(${t.k})` }}>
        {children}
      </div>
      <div onPointerDown={(e) => e.stopPropagation()} className="absolute right-2 bottom-2 flex overflow-hidden rounded-md border border-line bg-surface/95 shadow-float">
        <IconButton label="확대" onClick={() => zoomAround(1.5, box.current!.getBoundingClientRect().left + box.current!.clientWidth / 2, box.current!.getBoundingClientRect().top + box.current!.clientHeight / 2)}>
          <Plus className="size-4" />
        </IconButton>
        <IconButton label="축소" onClick={() => zoomAround(1 / 1.5, box.current!.getBoundingClientRect().left + box.current!.clientWidth / 2, box.current!.getBoundingClientRect().top + box.current!.clientHeight / 2)}>
          <Minus className="size-4" />
        </IconButton>
        <IconButton label="전체 보기" onClick={() => setT({ x: 0, y: 0, k: 1 })}>
          <Maximize2 className="size-4" />
        </IconButton>
      </div>
    </div>
  );
}

export function PlanViewer({ plan, className, title }: { plan: PlanData; className?: string; title?: string }) {
  return (
    <ZoomPan className={`bg-[#ffffff] ${className ?? ''}`}>
      <PlanSvg plan={plan} title={title} showSmallLabels={false} />
    </ZoomPan>
  );
}

export function PlanDisclaimer({ className }: { className?: string }) {
  return <p className={`text-[12px] leading-relaxed text-mute ${className ?? ''}`}>사용자가 기억을 바탕으로 제작한 평면도로, 실제 시설 구조와 차이가 있을 수 있습니다. 시설의 공식 도면이 아닙니다.</p>;
}
