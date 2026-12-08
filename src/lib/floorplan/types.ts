/**
 * Floor plan document (stored as JSON in floor_plans.canvas_data).
 *
 * Coordinates live in a logical canvas space (default 1000 × 800, grid 20), independent of
 * screen pixels, so the same plan renders identically on any device.
 * (x, y) is the top-left of the *unrotated* box; rotation (degrees) is around the box center.
 */
export const PLAN_SCHEMA_VERSION = 1;

export type ShapeKind = 'rectangle' | 'square' | 'circle' | 'ellipse' | 'semicircle' | 'corner' | 'lshape';

export type ObjectType = 'bath' | 'sauna' | 'bathing' | 'amenity' | 'rest' | 'structure' | 'custom';

export interface PlanObject {
  id: string;
  type: ObjectType;
  subtype: string;
  shape: ShapeKind;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  color: string;
  zIndex: number;
  locked?: boolean;
  temperature?: number | null;
  description?: string | null;
  groupId?: string | null;
  fontSize?: number | null;
  /** private — removed from public snapshots by the server */
  personalRating?: number | null;
  /** private — removed from public snapshots by the server */
  personalNote?: string | null;
}

export interface PlanCanvas {
  width: number;
  height: number;
  gridSize: number;
}

export interface PlanData {
  schemaVersion: number;
  canvas: PlanCanvas;
  objects: PlanObject[];
}

export const DEFAULT_CANVAS: PlanCanvas = { width: 1000, height: 800, gridSize: 20 };

export function emptyPlan(): PlanData {
  return { schemaVersion: PLAN_SCHEMA_VERSION, canvas: { ...DEFAULT_CANVAS }, objects: [] };
}

export const ZONE_PRESETS: { value: string; label: string }[] = [
  { value: 'female_bath', label: '여성탕' },
  { value: 'male_bath', label: '남성탕' },
  { value: 'shared', label: '공용 공간' },
  { value: 'jjimjil', label: '찜질 공간' },
  { value: 'rest', label: '휴게 공간' },
  { value: 'outdoor', label: '노천' },
];

export function zoneLabel(zone: string | null | undefined): string {
  if (!zone) return '';
  return ZONE_PRESETS.find((z) => z.value === zone)?.label ?? zone;
}

export function zoneGender(zone: string | null | undefined): 'female' | 'male' | 'shared' | null {
  if (!zone) return null;
  if (zone === 'female_bath' || /여(성|탕)/.test(zone)) return 'female';
  if (zone === 'male_bath' || /남(성|탕)/.test(zone)) return 'male';
  return 'shared';
}
