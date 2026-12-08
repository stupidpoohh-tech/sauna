/**
 * Interactive plan canvas. Pointer Events only (mouse, pen, touch) — no HTML5 drag & drop —
 * so it behaves the same on phones. Supports select, move, resize, rotate, marquee
 * multi-select, pinch-zoom, two-finger / background pan, wheel zoom and tap-to-place.
 */
import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Lock, Maximize2, Minus, Plus } from 'lucide-react';
import { useEditor } from '@/stores/editor';
import { ObjectShape } from '@/components/plan/ObjectShape';
import { boxesIntersect, contentBounds, HANDLE_DIRS, objectAABB, resizeObject, rotationFromPointer, snap as snapTo, type Box, type Handle, type Pt } from '@/lib/floorplan/geometry';
import { keepsAspect } from '@/lib/floorplan/modules';
import { createObject } from '@/lib/floorplan/ops';
import type { PlanObject } from '@/lib/floorplan/types';
import { IconButton } from '@/components/ui';

export interface CanvasHandle {
  clientToCanvas: (cx: number, cy: number) => Pt;
  isInside: (cx: number, cy: number) => boolean;
  viewportCenter: () => Pt;
  fit: () => void;
  placeAt: (subtype: string, p: Pt, shape?: PlanObject['shape']) => void;
}

interface Viewport {
  x: number;
  y: number;
  scale: number;
}

type Gesture =
  | { kind: 'none' }
  | { kind: 'pending-object'; id: string; startClient: Pt; startCanvas: Pt }
  | { kind: 'move'; primary: string; startCanvas: Pt; start: Map<string, PlanObject> }
  | { kind: 'resize'; id: string; handle: Handle; start: PlanObject }
  | { kind: 'rotate'; id: string; start: PlanObject }
  | { kind: 'pan'; startClient: Pt; startVp: Viewport }
  | { kind: 'pending-bg'; startClient: Pt; startVp: Viewport }
  | { kind: 'marquee'; startCanvas: Pt; current: Pt; additive: boolean }
  | { kind: 'pinch'; startDist: number; startMidCanvas: Pt; startScale: number };

const MIN_SCALE = 0.15;
const MAX_SCALE = 6;

export const EditorCanvas = forwardRef<CanvasHandle, { className?: string }>(function EditorCanvas({ className }, ref) {
  const uid = useId().replace(/:/g, '');
  const wrap = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [vp, setVp] = useState<Viewport>({ x: 0, y: 0, scale: 1 });
  const vpRef = useRef(vp);
  vpRef.current = vp;
  const gesture = useRef<Gesture>({ kind: 'none' });
  const pointers = useRef(new Map<number, Pt>());
  const [marquee, setMarquee] = useState<Box | null>(null);
  const fitted = useRef(false);

  const doc = useEditor((s) => s.doc);
  const selection = useEditor((s) => s.selection);
  const armed = useEditor((s) => s.armed);
  const objects = useMemo(() => doc.objects.slice().sort((a, b) => a.zIndex - b.zIndex), [doc.objects]);
  const selected = useMemo(() => doc.objects.filter((o) => selection.includes(o.id)), [doc.objects, selection]);
  const grid = doc.canvas.gridSize;

  // ── sizing & fit ───────────────────────────────────────────────────────
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const fitBox = useCallback(
    (b: Box) => {
      if (!size.w || !size.h) return;
      const pad = 24;
      const bw = Math.max(1, b.maxX - b.minX);
      const bh = Math.max(1, b.maxY - b.minY);
      const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.min((size.w - pad * 2) / bw, (size.h - pad * 2) / bh)));
      setVp({ scale, x: b.minX - (size.w / scale - bw) / 2, y: b.minY - (size.h / scale - bh) / 2 });
    },
    [size.w, size.h],
  );

  const fit = useCallback(() => {
    const st = useEditor.getState().doc;
    const c = contentBounds(st.objects);
    const canvasBox = { minX: 0, minY: 0, maxX: st.canvas.width, maxY: st.canvas.height };
    fitBox(c ? { minX: Math.min(0, c.minX), minY: Math.min(0, c.minY), maxX: Math.max(canvasBox.maxX, c.maxX), maxY: Math.max(canvasBox.maxY, c.maxY) } : canvasBox);
  }, [fitBox]);

  useEffect(() => {
    if (!fitted.current && size.w > 80 && size.h > 80) {
      fit();
      fitted.current = true;
    }
  }, [size.w, fit]);

  // keep the same canvas area visible when the container resizes (rotation, keyboard)
  const viewTouched = useRef(false);
  const lastSize = useRef(size);
  useEffect(() => {
    const prev = lastSize.current;
    lastSize.current = size;
    if (!fitted.current || !prev.w || !size.w || (prev.w === size.w && prev.h === size.h)) return;
    // until the user zooms or pans themselves, keep the whole sheet fitted
    if (!viewTouched.current) {
      fit();
      return;
    }
    setVp((v) => {
      const cx = v.x + prev.w / v.scale / 2;
      const cy = v.y + prev.h / v.scale / 2;
      const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * Math.min(size.w / prev.w, size.h / prev.h)));
      return { scale, x: cx - size.w / scale / 2, y: cy - size.h / scale / 2 };
    });
  }, [size, fit]);

  const clientToCanvas = useCallback((cx: number, cy: number): Pt => {
    const r = wrap.current!.getBoundingClientRect();
    const v = vpRef.current;
    return { x: v.x + (cx - r.left) / v.scale, y: v.y + (cy - r.top) / v.scale };
  }, []);

  const zoomAt = useCallback((factor: number, clientX: number, clientY: number) => {
    viewTouched.current = true;
    const r = wrap.current!.getBoundingClientRect();
    setVp((v) => {
      const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, v.scale * factor));
      const px = clientX - r.left;
      const py = clientY - r.top;
      const cx = v.x + px / v.scale;
      const cy = v.y + py / v.scale;
      return { scale, x: cx - px / scale, y: cy - py / scale };
    });
  }, []);

  const placeAt = useCallback((subtype: string, p: Pt, shape?: PlanObject['shape']) => {
    const st = useEditor.getState();
    const obj = createObject(subtype, p, st.doc, { shape, snapToGrid: st.snap });
    st.add([obj]);
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      clientToCanvas,
      isInside: (cx, cy) => {
        const r = wrap.current?.getBoundingClientRect();
        return Boolean(r && cx >= r.left && cx <= r.right && cy >= r.top && cy <= r.bottom);
      },
      viewportCenter: () => {
        const v = vpRef.current;
        return { x: v.x + size.w / v.scale / 2, y: v.y + size.h / v.scale / 2 };
      },
      fit,
      placeAt,
    }),
    [clientToCanvas, fit, placeAt, size.w, size.h],
  );

  // wheel: pinch-zoom on trackpads (ctrlKey) or pan
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
      else {
        viewTouched.current = true;
        setVp((v) => ({ ...v, x: v.x + e.deltaX / v.scale, y: v.y + e.deltaY / v.scale }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [zoomAt]);

  // ── pointer handling ───────────────────────────────────────────────────
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    const st = useEditor.getState();
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);

    if (pointers.current.size === 2) {
      // second finger: switch to pinch (and drop any half-finished drag)
      if (gesture.current.kind === 'move' || gesture.current.kind === 'resize' || gesture.current.kind === 'rotate') st.cancelGesture();
      const [a, b] = [...pointers.current.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      gesture.current = { kind: 'pinch', startDist: Math.hypot(a.x - b.x, a.y - b.y) || 1, startMidCanvas: clientToCanvas(mid.x, mid.y), startScale: vpRef.current.scale };
      setMarquee(null);
      return;
    }
    if (pointers.current.size > 2) return;

    const p = clientToCanvas(e.clientX, e.clientY);
    const target = e.target as Element;
    const handleEl = target.closest('[data-handle]');
    const objEl = target.closest('[data-object-id]');

    if (e.button === 1) {
      gesture.current = { kind: 'pan', startClient: { x: e.clientX, y: e.clientY }, startVp: vpRef.current };
      return;
    }

    if (st.armed) {
      placeAt(st.armed.subtype, p, st.armed.shape);
      st.arm(null);
      gesture.current = { kind: 'none' };
      return;
    }

    if (handleEl) {
      const h = handleEl.getAttribute('data-handle')!;
      const id = handleEl.getAttribute('data-for')!;
      const obj = st.doc.objects.find((o) => o.id === id);
      if (!obj || obj.locked) return;
      st.beginGesture();
      gesture.current = h === 'rotate' ? { kind: 'rotate', id, start: obj } : { kind: 'resize', id, handle: h as Handle, start: obj };
      return;
    }

    if (objEl) {
      const id = objEl.getAttribute('data-object-id')!;
      if (st.multiSelect || e.shiftKey || e.metaKey || e.ctrlKey) {
        st.toggleSelect(id);
        gesture.current = { kind: 'none' };
        return;
      }
      if (!st.selection.includes(id)) st.select([id]);
      gesture.current = { kind: 'pending-object', id, startClient: { x: e.clientX, y: e.clientY }, startCanvas: p };
      return;
    }

    // background
    if (e.pointerType === 'mouse' || st.multiSelect) {
      gesture.current = { kind: 'marquee', startCanvas: p, current: p, additive: e.shiftKey || st.multiSelect };
    } else {
      gesture.current = { kind: 'pending-bg', startClient: { x: e.clientX, y: e.clientY }, startVp: vpRef.current };
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    const st = useEditor.getState();

    if (g.kind === 'pinch') {
      if (pointers.current.size < 2) return;
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const r = wrap.current!.getBoundingClientRect();
      const scale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, (g.startScale * dist) / g.startDist));
      viewTouched.current = true;
      setVp({ scale, x: g.startMidCanvas.x - (mid.x - r.left) / scale, y: g.startMidCanvas.y - (mid.y - r.top) / scale });
      return;
    }

    const p = clientToCanvas(e.clientX, e.clientY);

    if (g.kind === 'pending-object') {
      if (Math.hypot(e.clientX - g.startClient.x, e.clientY - g.startClient.y) < 4) return;
      const sel = new Set(st.selection);
      const start = new Map(st.doc.objects.filter((o) => sel.has(o.id) && !o.locked).map((o) => [o.id, o]));
      if (start.size === 0) {
        gesture.current = { kind: 'none' };
        return;
      }
      st.beginGesture();
      gesture.current = { kind: 'move', primary: start.has(g.id) ? g.id : [...start.keys()][0], startCanvas: g.startCanvas, start };
      return onPointerMove(e);
    }

    if (g.kind === 'move') {
      let dx = p.x - g.startCanvas.x;
      let dy = p.y - g.startCanvas.y;
      if (st.snap) {
        const prim = g.start.get(g.primary)!;
        dx = snapTo(prim.x + dx, grid) - prim.x;
        dy = snapTo(prim.y + dy, grid) - prim.y;
      }
      st.live(st.doc.objects.map((o) => {
        const s = g.start.get(o.id);
        return s ? { ...o, x: s.x + dx, y: s.y + dy } : o;
      }));
      return;
    }

    if (g.kind === 'resize') {
      const keep = keepsAspect(g.start.shape) !== e.shiftKey;
      const next = resizeObject(g.start, g.handle, p, { keepAspect: keep, grid: st.snap ? grid : null });
      st.live(st.doc.objects.map((o) => (o.id === g.id ? next : o)));
      return;
    }

    if (g.kind === 'rotate') {
      const rotation = rotationFromPointer(g.start, p, st.snap && !e.shiftKey ? 15 : 1);
      st.live(st.doc.objects.map((o) => (o.id === g.id ? { ...o, rotation } : o)));
      return;
    }

    if (g.kind === 'pending-bg') {
      if (Math.hypot(e.clientX - g.startClient.x, e.clientY - g.startClient.y) < 6) return;
      gesture.current = { kind: 'pan', startClient: g.startClient, startVp: g.startVp };
      return onPointerMove(e);
    }

    if (g.kind === 'pan') {
      const v = g.startVp;
      viewTouched.current = true;
      setVp({ ...v, x: v.x - (e.clientX - g.startClient.x) / v.scale, y: v.y - (e.clientY - g.startClient.y) / v.scale });
      return;
    }

    if (g.kind === 'marquee') {
      g.current = p;
      setMarquee({ minX: Math.min(g.startCanvas.x, p.x), minY: Math.min(g.startCanvas.y, p.y), maxX: Math.max(g.startCanvas.x, p.x), maxY: Math.max(g.startCanvas.y, p.y) });
    }
  };

  const finish = (e: React.PointerEvent, cancelled: boolean) => {
    pointers.current.delete(e.pointerId);
    const g = gesture.current;
    const st = useEditor.getState();
    if (g.kind === 'pinch') {
      if (pointers.current.size === 0) gesture.current = { kind: 'none' };
      return;
    }
    if (g.kind === 'move' || g.kind === 'resize' || g.kind === 'rotate') {
      if (cancelled) st.cancelGesture();
      else st.endGesture();
    } else if (g.kind === 'pending-bg' && !cancelled) {
      st.clearSelection();
    } else if (g.kind === 'marquee' && !cancelled) {
      const box = {
        minX: Math.min(g.startCanvas.x, g.current.x),
        minY: Math.min(g.startCanvas.y, g.current.y),
        maxX: Math.max(g.startCanvas.x, g.current.x),
        maxY: Math.max(g.startCanvas.y, g.current.y),
      };
      if ((box.maxX - box.minX) * vpRef.current.scale < 4 && (box.maxY - box.minY) * vpRef.current.scale < 4) {
        if (!g.additive) st.clearSelection();
      } else {
        const hit = st.doc.objects.filter((o) => boxesIntersect(objectAABB(o), box)).map((o) => o.id);
        st.select(g.additive ? [...new Set([...st.selection, ...hit])] : hit);
      }
      setMarquee(null);
    }
    gesture.current = { kind: 'none' };
  };

  // ── rendering ──────────────────────────────────────────────────────────
  const s = vp.scale;
  const viewBox = `${vp.x} ${vp.y} ${size.w / s || 1} ${size.h / s || 1}`;
  const single = selected.length === 1 ? selected[0] : null;

  return (
    <div
      ref={wrap}
      className={`relative h-full w-full touch-none overflow-hidden bg-[#ecebe5] select-none ${armed ? 'cursor-crosshair' : ''} ${className ?? ''}`}
      data-testid="editor-canvas"
    >
      {size.w > 0 && (
        <svg
          ref={svg}
          width={size.w}
          height={size.h}
          viewBox={viewBox}
          className="block"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => finish(e, false)}
          onPointerCancel={(e) => finish(e, true)}
          onContextMenu={(e) => e.preventDefault()}
        >
          <defs>
            <pattern id={`${uid}-grid`} width={grid} height={grid} patternUnits="userSpaceOnUse">
              <path d={`M${grid} 0 L0 0 0 ${grid}`} fill="none" stroke="#426C61" strokeOpacity={0.09} strokeWidth={1} vectorEffect="non-scaling-stroke" />
            </pattern>
            <pattern id={`${uid}-grid5`} width={grid * 5} height={grid * 5} patternUnits="userSpaceOnUse">
              <path d={`M${grid * 5} 0 L0 0 0 ${grid * 5}`} fill="none" stroke="#426C61" strokeOpacity={0.16} strokeWidth={1} vectorEffect="non-scaling-stroke" />
            </pattern>
          </defs>
          <rect x={0} y={0} width={doc.canvas.width} height={doc.canvas.height} fill="#ffffff" />
          {s * grid >= 6 && <rect x={0} y={0} width={doc.canvas.width} height={doc.canvas.height} fill={`url(#${uid}-grid)`} pointerEvents="none" />}
          <rect x={0} y={0} width={doc.canvas.width} height={doc.canvas.height} fill={`url(#${uid}-grid5)`} pointerEvents="none" />
          <rect x={0} y={0} width={doc.canvas.width} height={doc.canvas.height} fill="none" stroke="#CDD2CA" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />

          <g style={{ cursor: armed ? 'crosshair' : 'move' }}>
            {objects.map((o) => (
              <ObjectShape key={o.id} o={o} uid={uid} />
            ))}
          </g>

          {/* selection overlay */}
          {selected.length > 1 &&
            selected.map((o) => (
              <g key={o.id} transform={`translate(${o.x} ${o.y}) rotate(${o.rotation} ${o.width / 2} ${o.height / 2})`} pointerEvents="none">
                <rect x={-2 / s} y={-2 / s} width={o.width + 4 / s} height={o.height + 4 / s} fill="none" stroke="#426C61" strokeWidth={1.5} strokeDasharray={o.locked ? '3 3' : undefined} vectorEffect="non-scaling-stroke" />
              </g>
            ))}
          {single && <SelectionHandles o={single} s={s} />}

          {marquee && (
            <rect
              x={marquee.minX}
              y={marquee.minY}
              width={marquee.maxX - marquee.minX}
              height={marquee.maxY - marquee.minY}
              fill="#426C61"
              fillOpacity={0.06}
              stroke="#426C61"
              strokeDasharray="4 3"
              vectorEffect="non-scaling-stroke"
              pointerEvents="none"
            />
          )}
        </svg>
      )}

      <div className="absolute top-2 right-2 flex flex-col overflow-hidden rounded-md border border-line bg-surface/95 shadow-float">
        <IconButton label="확대" onClick={() => zoomAt(1.25, wrap.current!.getBoundingClientRect().left + size.w / 2, wrap.current!.getBoundingClientRect().top + size.h / 2)}>
          <Plus className="size-4" />
        </IconButton>
        <IconButton label="축소" onClick={() => zoomAt(0.8, wrap.current!.getBoundingClientRect().left + size.w / 2, wrap.current!.getBoundingClientRect().top + size.h / 2)}>
          <Minus className="size-4" />
        </IconButton>
        <IconButton label="전체 도면 보기" onClick={fit}>
          <Maximize2 className="size-4" />
        </IconButton>
      </div>
      <div className="pointer-events-none absolute bottom-2 left-2 rounded bg-surface/80 px-1.5 py-0.5 text-[11px] text-mute num">{Math.round(s * 100)}%</div>
    </div>
  );
});

function SelectionHandles({ o, s }: { o: PlanObject; s: number }) {
  const w = o.width;
  const h = o.height;
  const hs = 10 / s; // visual handle size
  const hit = 26 / s; // touch target
  const thinX = w * s < 30;
  const thinY = h * s < 30;
  const handles = (Object.keys(HANDLE_DIRS) as Handle[]).filter((k) => {
    const [dx, dy] = HANDLE_DIRS[k];
    if (thinY && dy !== 0 && dx === 0) return false;
    if (thinX && dx !== 0 && dy === 0) return false;
    if ((thinX || thinY) && dx !== 0 && dy !== 0) return false;
    return true;
  });
  const rotY = -30 / s;
  return (
    <g transform={`translate(${o.x} ${o.y}) rotate(${o.rotation} ${w / 2} ${h / 2})`}>
      <rect x={0} y={0} width={w} height={h} fill="none" stroke="#426C61" strokeWidth={1.5} strokeDasharray={o.locked ? '4 3' : undefined} vectorEffect="non-scaling-stroke" pointerEvents="none" />
      {o.locked ? (
        <g transform={`translate(${w / 2} ${-14 / s}) scale(${1 / s})`} pointerEvents="none">
          <rect x={-22} y={-10} width={44} height={20} rx={4} fill="#304F46" />
          <foreignObject x={-20} y={-8} width={40} height={16}>
            <div className="flex h-full items-center justify-center gap-0.5 text-[10px] text-white">
              <Lock className="size-2.5" /> 잠금
            </div>
          </foreignObject>
        </g>
      ) : (
        <>
          <line x1={w / 2} y1={0} x2={w / 2} y2={rotY} stroke="#426C61" strokeWidth={1.2} vectorEffect="non-scaling-stroke" pointerEvents="none" />
          <g data-handle="rotate" data-for={o.id} style={{ cursor: 'grab' }} data-testid="rotate-handle">
            <circle cx={w / 2} cy={rotY} r={hit / 2} fill="transparent" />
            <circle cx={w / 2} cy={rotY} r={hs * 0.6} fill="#fff" stroke="#426C61" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
          </g>
          {handles.map((k) => {
            const [dx, dy] = HANDLE_DIRS[k];
            const cx = (w * (dx + 1)) / 2;
            const cy = (h * (dy + 1)) / 2;
            return (
              <g key={k} data-handle={k} data-for={o.id} data-testid={`handle-${k}`} style={{ cursor: 'pointer' }}>
                <rect x={cx - hit / 2} y={cy - hit / 2} width={hit} height={hit} fill="transparent" />
                <rect x={cx - hs / 2} y={cy - hs / 2} width={hs} height={hs} rx={1.5 / s} fill="#fff" stroke="#426C61" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
              </g>
            );
          })}
        </>
      )}
    </g>
  );
}
