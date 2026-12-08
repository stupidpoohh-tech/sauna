/** Pure document operations used by the editor (and tests). */
import { getModule, keepsAspect, type ModuleDef } from './modules';
import { centerOf, snap, type Pt } from './geometry';
import type { PlanData, PlanObject, ShapeKind } from './types';

export function newId(prefix = 'obj'): string {
  const c = globalThis.crypto;
  const uuid = typeof c?.randomUUID === 'function' ? c.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36);
  return `${prefix}-${uuid.slice(0, 12)}`;
}

export function maxZ(objects: PlanObject[]): number {
  return objects.reduce((m, o) => Math.max(m, o.zIndex), 0);
}

/** Default size for a module in a given shape (circle/square are square). */
export function sizeFor(def: ModuleDef, shape: ShapeKind): { width: number; height: number } {
  if (keepsAspect(shape)) {
    const s = Math.max(def.width, def.height) >= 100 ? Math.round(Math.min(def.width, def.height) / 20) * 20 || 40 : Math.min(def.width, def.height);
    return { width: s, height: s };
  }
  return { width: def.width, height: def.height };
}

export function createObject(
  subtype: string,
  center: Pt,
  plan: PlanData,
  opts: { shape?: ShapeKind; snapToGrid?: boolean; label?: string } = {},
): PlanObject {
  const def = getModule(subtype);
  const shape = opts.shape && (def.shapes.includes(opts.shape) || def.shapes.length === 0) ? opts.shape : def.shape;
  const { width, height } = sizeFor(def, shape);
  const g = plan.canvas.gridSize;
  let x = center.x - width / 2;
  let y = center.y - height / 2;
  if (opts.snapToGrid) {
    x = snap(x, g);
    y = snap(y, g);
  }
  // keep new objects on the paper (a tap outside the sheet places at the nearest edge)
  const { width: W, height: H } = plan.canvas;
  x = width <= W ? Math.min(Math.max(0, x), W - width) : x;
  y = height <= H ? Math.min(Math.max(0, y), H - height) : y;
  return {
    id: newId(),
    type: def.type,
    subtype: def.subtype,
    shape,
    label: opts.label ?? (def.subtype === 'text' ? '텍스트' : def.label),
    x,
    y,
    width,
    height,
    rotation: 0,
    color: def.color,
    zIndex: maxZ(plan.objects) + 1,
    locked: false,
  };
}

export interface RepeatOptions {
  count: number;
  direction: 'horizontal' | 'vertical';
  gap: number; // logical units between items
}

/** Place `count` copies in a row/column starting at `origin` (top-left of the first item). */
export function repeatObjects(subtype: string, origin: Pt, plan: PlanData, opts: RepeatOptions, shape?: ShapeKind): PlanObject[] {
  const count = Math.max(1, Math.min(100, Math.floor(opts.count)));
  const groupId = newId('grp');
  const base = createObject(subtype, { x: 0, y: 0 }, plan, { shape });
  const z = maxZ(plan.objects);
  const out: PlanObject[] = [];
  for (let i = 0; i < count; i++) {
    const step = i * ((opts.direction === 'horizontal' ? base.width : base.height) + opts.gap);
    out.push({
      ...base,
      id: newId(),
      groupId,
      x: origin.x + (opts.direction === 'horizontal' ? step : 0),
      y: origin.y + (opts.direction === 'vertical' ? step : 0),
      zIndex: z + 1 + i,
    });
  }
  return out;
}

export function duplicateObjects(objects: PlanObject[], all: PlanObject[], offset: number): PlanObject[] {
  const z = maxZ(all);
  const groupMap = new Map<string, string>();
  return objects
    .slice()
    .sort((a, b) => a.zIndex - b.zIndex)
    .map((o, i) => {
      let groupId = o.groupId ?? null;
      if (groupId) {
        if (!groupMap.has(groupId)) groupMap.set(groupId, newId('grp'));
        groupId = groupMap.get(groupId)!;
      }
      return { ...o, id: newId(), x: o.x + offset, y: o.y + offset, zIndex: z + 1 + i, locked: false, groupId };
    });
}

export type LayerMove = 'forward' | 'backward' | 'front' | 'back';

/** Reorder z-index for the given ids, then renumber 1..n so values stay compact. */
export function reorder(objects: PlanObject[], ids: string[], move: LayerMove): PlanObject[] {
  const sel = new Set(ids);
  const sorted = objects.slice().sort((a, b) => a.zIndex - b.zIndex);
  let order = sorted.map((o) => o.id);
  if (move === 'front') order = [...order.filter((id) => !sel.has(id)), ...order.filter((id) => sel.has(id))];
  else if (move === 'back') order = [...order.filter((id) => sel.has(id)), ...order.filter((id) => !sel.has(id))];
  else if (move === 'forward') {
    for (let i = order.length - 2; i >= 0; i--) {
      if (sel.has(order[i]) && !sel.has(order[i + 1])) [order[i], order[i + 1]] = [order[i + 1], order[i]];
    }
  } else {
    for (let i = 1; i < order.length; i++) {
      if (sel.has(order[i]) && !sel.has(order[i - 1])) [order[i], order[i - 1]] = [order[i - 1], order[i]];
    }
  }
  const z = new Map(order.map((id, i) => [id, i + 1]));
  return objects.map((o) => ({ ...o, zIndex: z.get(o.id)! }));
}

export function moveObjects(objects: PlanObject[], ids: Set<string>, dx: number, dy: number): PlanObject[] {
  return objects.map((o) => (ids.has(o.id) && !o.locked ? { ...o, x: o.x + dx, y: o.y + dy } : o));
}

/** Change shape; circle/square force a square box around the same center. */
export function applyShape(o: PlanObject, shape: ShapeKind): PlanObject {
  if (!keepsAspect(shape)) return { ...o, shape };
  const c = centerOf(o);
  const s = Math.max(o.width, o.height);
  return { ...o, shape, width: s, height: s, x: c.x - s / 2, y: c.y - s / 2 };
}

export interface FacilityCount {
  key: string;
  label: string;
  count: number;
  type: string;
}

/** Facility composition derived from placed modules (structure / text / zones excluded). */
export function facilitySummary(objects: PlanObject[]): FacilityCount[] {
  const map = new Map<string, FacilityCount>();
  for (const o of objects) {
    const def = getModule(o.subtype);
    if (!def.facility) continue;
    const isCustom = o.subtype === 'custom' || def.subtype !== o.subtype;
    const key = isCustom ? `custom:${o.label}` : o.subtype;
    const label = isCustom ? o.label || '커스텀 시설' : def.label;
    const cur = map.get(key) ?? { key, label, count: 0, type: def.type };
    cur.count++;
    map.set(key, cur);
  }
  const typeOrder = ['bath', 'sauna', 'bathing', 'amenity', 'rest', 'custom'];
  return [...map.values()].sort((a, b) => typeOrder.indexOf(a.type) - typeOrder.indexOf(b.type) || b.count - a.count);
}

export function facilityTypesIncluded(objects: PlanObject[]): string[] {
  const set = new Set<string>();
  for (const o of objects) {
    const def = getModule(o.subtype);
    if (def.facility) set.add(def.type);
  }
  return [...set];
}
