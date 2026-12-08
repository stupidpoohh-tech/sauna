import { useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Rows3 } from 'lucide-react';
import { CATEGORY_GROUPS, MODULES, type ModuleDef } from '@/lib/floorplan/modules';
import type { ObjectType, PlanObject } from '@/lib/floorplan/types';
import { ObjectShape } from '@/components/plan/ObjectShape';
import { useEditor } from '@/stores/editor';
import { cn } from '@/lib/cn';
import type { CanvasHandle } from './EditorCanvas';

export function ModulePreview({ def, size = 44 }: { def: ModuleDef; size?: number }) {
  const o: PlanObject = useMemo(() => {
    const big = Math.max(def.width, def.height);
    const k = 80 / big;
    const w = Math.max(def.glyph === 'wall' || def.glyph === 'window' ? 80 : 18, def.width * k);
    const h = Math.max(def.glyph === 'wall' || def.glyph === 'window' ? 10 : 18, def.height * k);
    return {
      id: `pv-${def.subtype}`,
      type: def.type,
      subtype: def.subtype,
      shape: def.shape,
      label: def.subtype === 'text' ? '가' : '',
      x: (100 - w) / 2,
      y: (100 - h) / 2,
      width: w,
      height: h,
      rotation: 0,
      color: def.color,
      zIndex: 1,
      fontSize: def.subtype === 'text' ? 44 : null,
    };
  }, [def]);
  return (
    <svg viewBox="0 0 100 100" width={size} height={size} aria-hidden className="pointer-events-none">
      <ObjectShape o={o} uid="pv" />
    </svg>
  );
}

interface DragState {
  def: ModuleDef;
  x: number;
  y: number;
  over: boolean;
}

export function Palette({ canvas, onRepeat, className }: { canvas: RefObject<CanvasHandle | null>; onRepeat: () => void; className?: string }) {
  const [cat, setCat] = useState<ObjectType>('bath');
  const [drag, setDrag] = useState<DragState | null>(null);
  const armed = useEditor((s) => s.armed);
  const arm = useEditor((s) => s.arm);
  const pending = useRef<{ def: ModuleDef; x: number; y: number; id: number; started: boolean } | null>(null);

  const items = MODULES.filter((m) => m.type === cat);

  const onDown = (def: ModuleDef) => (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.pointerType === 'mouse') e.currentTarget.setPointerCapture(e.pointerId);
    pending.current = { def, x: e.clientX, y: e.clientY, id: e.pointerId, started: false };
  };

  const onMove = (e: React.PointerEvent) => {
    const p = pending.current;
    if (!p || p.id !== e.pointerId) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!p.started) {
      // vertical intent = drag to canvas; horizontal = let the list scroll
      if (e.pointerType === 'mouse' ? Math.hypot(dx, dy) > 8 : Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) {
        p.started = true;
        (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
      } else if (Math.abs(dx) > 10) {
        pending.current = null;
        return;
      } else return;
    }
    setDrag({ def: p.def, x: e.clientX, y: e.clientY, over: Boolean(canvas.current?.isInside(e.clientX, e.clientY)) });
  };

  const onUp = (e: React.PointerEvent) => {
    const p = pending.current;
    pending.current = null;
    if (!p || p.id !== e.pointerId) return;
    if (p.started) {
      setDrag(null);
      const c = canvas.current;
      if (c?.isInside(e.clientX, e.clientY)) {
        c.placeAt(p.def.subtype, c.clientToCanvas(e.clientX, e.clientY));
        arm(null);
      }
      return;
    }
    // tap: arm for tap-to-place (tap again to disarm)
    arm(armed?.subtype === p.def.subtype ? null : { subtype: p.def.subtype });
  };

  const onCancel = () => {
    pending.current = null;
    setDrag(null);
  };

  return (
    <div className={cn('bg-surface', className)} data-testid="palette">
      <div className="no-scrollbar flex items-center gap-1 overflow-x-auto border-b border-line px-2 py-1.5">
        {CATEGORY_GROUPS.map((g) => (
          <button
            key={g.type}
            type="button"
            onClick={() => setCat(g.type)}
            className={cn('h-8 shrink-0 rounded-md px-2.5 text-[13px] whitespace-nowrap', cat === g.type ? 'bg-ink text-white' : 'text-mute hover:text-ink')}
          >
            {g.label}
          </button>
        ))}
        <span className="mx-1 h-5 w-px shrink-0 bg-line" />
        <button type="button" onClick={onRepeat} className="flex h-8 shrink-0 items-center gap-1 rounded-md px-2.5 text-[13px] whitespace-nowrap text-pine hover:bg-pine-soft">
          <Rows3 className="size-4" /> 반복 배치
        </button>
      </div>
      <div className="no-scrollbar flex gap-1 overflow-x-auto px-2 py-2" style={{ touchAction: 'pan-x' }}>
        {items.map((def) => (
          <button
            key={def.subtype}
            type="button"
            data-module={def.subtype}
            aria-pressed={armed?.subtype === def.subtype}
            onPointerDown={onDown(def)}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerCancel={onCancel}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                const c = canvas.current;
                if (c) c.placeAt(def.subtype, c.viewportCenter());
              }
            }}
            className={cn(
              'flex w-[68px] shrink-0 flex-col items-center gap-1 rounded-md border px-1 pt-1.5 pb-1 text-center transition-colors',
              armed?.subtype === def.subtype ? 'border-pine bg-pine-soft' : 'border-transparent hover:bg-paper',
            )}
            style={{ touchAction: 'pan-x' }}
          >
            <ModulePreview def={def} />
            <span className="line-clamp-1 text-[11px] leading-tight text-ink">{def.label}</span>
          </button>
        ))}
      </div>
      {drag &&
        createPortal(
          <div
            className={cn('pointer-events-none fixed z-[70] -translate-x-1/2 -translate-y-1/2 rounded-md border bg-surface/90 p-1 shadow-float', drag.over ? 'border-pine' : 'border-line')}
            style={{ left: drag.x, top: drag.y }}
          >
            <ModulePreview def={drag.def} size={52} />
          </div>,
          document.body,
        )}
    </div>
  );
}
