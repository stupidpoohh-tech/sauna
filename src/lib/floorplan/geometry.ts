import type { PlanObject, ShapeKind } from './types';

export interface Pt {
  x: number;
  y: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** SVG path for a shape filling the box (0,0)-(w,h). */
export function shapePath(shape: ShapeKind, w: number, h: number): string {
  w = Math.max(1, w);
  h = Math.max(1, h);
  switch (shape) {
    case 'circle':
    case 'ellipse': {
      const rx = r2(w / 2);
      const ry = r2(h / 2);
      return `M0 ${ry} A${rx} ${ry} 0 1 0 ${r2(w)} ${ry} A${rx} ${ry} 0 1 0 0 ${ry} Z`;
    }
    case 'semicircle':
      return `M0 ${r2(h)} A${r2(w / 2)} ${r2(h)} 0 0 1 ${r2(w)} ${r2(h)} Z`;
    case 'corner':
      return `M0 0 A${r2(w)} ${r2(h)} 0 0 1 ${r2(w)} ${r2(h)} L0 ${r2(h)} Z`;
    case 'lshape': {
      const t = r2(Math.min(w, h) * 0.45);
      return `M0 0 H${r2(w)} V${r2(h)} H${r2(w - t)} V${t} H0 Z`;
    }
    case 'rectangle':
    case 'square':
    default: {
      const r = r2(Math.min(6, w / 6, h / 6));
      return `M${r} 0 H${r2(w - r)} Q${r2(w)} 0 ${r2(w)} ${r} V${r2(h - r)} Q${r2(w)} ${r2(h)} ${r2(w - r)} ${r2(h)} H${r} Q0 ${r2(h)} 0 ${r2(h - r)} V${r} Q0 0 ${r} 0 Z`;
    }
  }
}

/** Same shape, inset by `d` on every side (for double borders). */
export function insetShapePath(shape: ShapeKind, w: number, h: number, d: number): { d: string; transform: string } | null {
  if (w <= d * 4 || h <= d * 4) return null;
  return { d: shapePath(shape, w - 2 * d, h - 2 * d), transform: `translate(${d} ${d})` };
}

export function snap(v: number, grid: number): number {
  return Math.round(v / grid) * grid;
}

export function rotatePoint(p: Pt, deg: number, around: Pt = { x: 0, y: 0 }): Pt {
  const t = (deg * Math.PI) / 180;
  const c = Math.cos(t);
  const s = Math.sin(t);
  const dx = p.x - around.x;
  const dy = p.y - around.y;
  return { x: around.x + dx * c - dy * s, y: around.y + dx * s + dy * c };
}

export function centerOf(o: Pick<PlanObject, 'x' | 'y' | 'width' | 'height'>): Pt {
  return { x: o.x + o.width / 2, y: o.y + o.height / 2 };
}

export function objectCorners(o: PlanObject): Pt[] {
  const c = centerOf(o);
  return [
    { x: o.x, y: o.y },
    { x: o.x + o.width, y: o.y },
    { x: o.x + o.width, y: o.y + o.height },
    { x: o.x, y: o.y + o.height },
  ].map((p) => rotatePoint(p, o.rotation, c));
}

export interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function objectAABB(o: PlanObject): Box {
  const cs = objectCorners(o);
  return {
    minX: Math.min(...cs.map((p) => p.x)),
    minY: Math.min(...cs.map((p) => p.y)),
    maxX: Math.max(...cs.map((p) => p.x)),
    maxY: Math.max(...cs.map((p) => p.y)),
  };
}

export function contentBounds(objects: PlanObject[]): Box | null {
  if (objects.length === 0) return null;
  return objects.map(objectAABB).reduce((a, b) => ({
    minX: Math.min(a.minX, b.minX),
    minY: Math.min(a.minY, b.minY),
    maxX: Math.max(a.maxX, b.maxX),
    maxY: Math.max(a.maxY, b.maxY),
  }));
}

export function boxesIntersect(a: Box, b: Box): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

export const HANDLE_DIRS: Record<Handle, [number, number]> = {
  n: [0, -1],
  s: [0, 1],
  e: [1, 0],
  w: [-1, 0],
  ne: [1, -1],
  nw: [-1, -1],
  se: [1, 1],
  sw: [-1, 1],
};

export const MIN_SIZE = 6;

/**
 * Resize a (possibly rotated) object by dragging a handle to `pointer` (canvas coords).
 * The opposite edge/corner stays fixed in the object's own frame.
 */
export function resizeObject(
  start: PlanObject,
  handle: Handle,
  pointer: Pt,
  opts: { keepAspect: boolean; grid: number | null },
): PlanObject {
  const [dx, dy] = HANDLE_DIRS[handle];
  const c0 = centerOf(start);
  const local = rotatePoint(pointer, -start.rotation, c0);
  const lp = { x: local.x - c0.x, y: local.y - c0.y };
  const anchor = { x: (-dx * start.width) / 2, y: (-dy * start.height) / 2 };

  let w = dx !== 0 ? (lp.x - anchor.x) * dx : start.width;
  let h = dy !== 0 ? (lp.y - anchor.y) * dy : start.height;
  if (opts.grid) {
    if (dx !== 0) w = snap(w, opts.grid / 2);
    if (dy !== 0) h = snap(h, opts.grid / 2);
  }
  w = Math.max(MIN_SIZE, w);
  h = Math.max(MIN_SIZE, h);

  if (opts.keepAspect) {
    const ratio = start.width / start.height;
    if (dx !== 0 && dy !== 0) {
      const s = Math.max(w / start.width, h / start.height);
      w = start.width * s;
      h = start.height * s;
    } else if (dx !== 0) h = w / ratio;
    else w = h * ratio;
  }

  const lcx = dx === 0 ? 0 : anchor.x + (dx * w) / 2;
  const lcy = dy === 0 ? 0 : anchor.y + (dy * h) / 2;
  const wc = rotatePoint({ x: c0.x + lcx, y: c0.y + lcy }, start.rotation, c0);
  return { ...start, width: r2(w), height: r2(h), x: r2(wc.x - w / 2), y: r2(wc.y - h / 2) };
}

/** Rotation (deg, 0–359) for a rotate handle that sits above the object. */
export function rotationFromPointer(o: PlanObject, pointer: Pt, step: number | null): number {
  const c = centerOf(o);
  let deg = (Math.atan2(pointer.y - c.y, pointer.x - c.x) * 180) / Math.PI + 90;
  if (step) deg = Math.round(deg / step) * step;
  return normalizeAngle(deg);
}

export function normalizeAngle(deg: number): number {
  const d = Math.round(deg * 10) / 10;
  return ((d % 360) + 360) % 360;
}
