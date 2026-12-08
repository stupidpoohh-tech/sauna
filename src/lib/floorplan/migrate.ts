/**
 * Load any stored plan document into the current in-memory shape.
 * Unknown fields are ignored, missing ones defaulted, numbers clamped — so old (or partially
 * corrupted) documents still open, and future module types degrade to a labeled custom shape.
 */
import { getModule } from './modules';
import { DEFAULT_CANVAS, PLAN_SCHEMA_VERSION, type ObjectType, type PlanData, type PlanObject, type ShapeKind } from './types';

const SHAPES: ShapeKind[] = ['rectangle', 'square', 'circle', 'ellipse', 'semicircle', 'corner', 'lshape'];
const TYPES: ObjectType[] = ['bath', 'sauna', 'bathing', 'amenity', 'rest', 'structure', 'custom'];

const num = (v: unknown, fallback: number, min = -1e6, max = 1e6): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const str = (v: unknown, max = 300): string | null => (typeof v === 'string' ? v.slice(0, max) : null);

export function normalizePlan(raw: unknown): PlanData {
  const doc = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const canvasRaw = (doc.canvas && typeof doc.canvas === 'object' ? doc.canvas : {}) as Record<string, unknown>;
  const canvas = {
    width: num(canvasRaw.width, DEFAULT_CANVAS.width, 200, 10000),
    height: num(canvasRaw.height, DEFAULT_CANVAS.height, 200, 10000),
    gridSize: num(canvasRaw.gridSize, DEFAULT_CANVAS.gridSize, 5, 100),
  };
  const list = Array.isArray(doc.objects) ? doc.objects : [];
  const seen = new Set<string>();
  const objects: PlanObject[] = [];
  list.forEach((r, i) => {
    if (!r || typeof r !== 'object') return;
    const o = r as Record<string, unknown>;
    const subtype = str(o.subtype, 40) ?? 'custom';
    const def = getModule(subtype);
    let id = str(o.id, 64) ?? `obj-${i}`;
    if (seen.has(id)) id = `${id}-${i}`;
    seen.add(id);
    const shape = SHAPES.includes(o.shape as ShapeKind) ? (o.shape as ShapeKind) : def.shape;
    const type = TYPES.includes(o.type as ObjectType) ? (o.type as ObjectType) : def.type;
    const temperature = o.temperature == null || o.temperature === '' ? null : num(o.temperature, NaN, -30, 120);
    const rating = o.personalRating == null ? null : num(o.personalRating, NaN, 1, 5);
    objects.push({
      id,
      type,
      subtype,
      shape,
      label: str(o.label, 60) ?? def.label,
      x: num(o.x, 0),
      y: num(o.y, 0),
      width: num(o.width, def.width, 2, 10000),
      height: num(o.height, def.height, 2, 10000),
      rotation: num(o.rotation, 0, -3600, 3600) % 360,
      color: typeof o.color === 'string' && /^#[0-9a-f]{6}$/i.test(o.color) ? o.color : def.color,
      zIndex: num(o.zIndex, i + 1),
      locked: o.locked === true,
      temperature: Number.isFinite(temperature) ? temperature : null,
      description: str(o.description, 300),
      groupId: str(o.groupId, 64),
      fontSize: o.fontSize == null ? null : num(o.fontSize, 18, 8, 120),
      personalRating: Number.isFinite(rating) ? Math.round(rating as number) : null,
      personalNote: str(o.personalNote, 500),
    });
  });
  return { schemaVersion: PLAN_SCHEMA_VERSION, canvas, objects };
}

/** Strip null/undefined optional fields before storing (keeps JSON compact). */
export function compactPlan(plan: PlanData): PlanData {
  return {
    schemaVersion: PLAN_SCHEMA_VERSION,
    canvas: plan.canvas,
    objects: plan.objects.map((o) => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(o)) {
        if (v === null || v === undefined || v === '') continue;
        if (k === 'locked' && v === false) continue;
        out[k] = v;
      }
      return out as unknown as PlanObject;
    }),
  };
}

/** Client-side mirror of public.sanitize_canvas (used by the local backend and the publish preview). */
export function sanitizeForPublic(plan: PlanData): PlanData {
  const allowed = ['id', 'type', 'subtype', 'shape', 'label', 'x', 'y', 'width', 'height', 'rotation', 'color', 'zIndex', 'temperature', 'description', 'groupId', 'fontSize'];
  return {
    schemaVersion: plan.schemaVersion,
    canvas: { ...plan.canvas },
    objects: plan.objects.map((o) => {
      const out: Record<string, unknown> = {};
      for (const k of allowed) {
        const v = (o as unknown as Record<string, unknown>)[k];
        if (v !== null && v !== undefined) out[k] = v;
      }
      return out as unknown as PlanObject;
    }),
  };
}
