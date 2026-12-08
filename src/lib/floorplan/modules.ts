/** Module library: every placeable facility, with its defaults and how it is drawn. */
import type { ObjectType, ShapeKind } from './types';

export type Glyph =
  | 'water'
  | 'wood'
  | 'steam'
  | 'dome'
  | 'room'
  | 'dots'
  | 'seated_shower'
  | 'standing_shower'
  | 'scrub_table'
  | 'washbasin'
  | 'locker'
  | 'vanity'
  | 'purifier'
  | 'fan'
  | 'scale'
  | 'chair'
  | 'table'
  | 'platform'
  | 'bed'
  | 'bench'
  | 'tv'
  | 'wall'
  | 'column'
  | 'door'
  | 'window'
  | 'stairs'
  | 'passage'
  | 'outline'
  | 'zone'
  | 'text'
  | 'custom';

export interface ModuleDef {
  subtype: string;
  type: ObjectType;
  label: string;
  width: number;
  height: number;
  shape: ShapeKind;
  shapes: ShapeKind[]; // selectable shapes ([] = fixed drawing)
  color: string;
  glyph: Glyph;
  temperature?: 'water' | 'room';
  repeatable?: boolean;
  /** counted in the facility summary */
  facility: boolean;
}

export const BATH_SHAPES: ShapeKind[] = ['rectangle', 'square', 'circle', 'ellipse', 'semicircle', 'corner', 'lshape'];
export const ROOM_SHAPES: ShapeKind[] = ['rectangle', 'square', 'circle', 'ellipse', 'semicircle', 'corner', 'lshape'];

export const SHAPE_LABEL: Record<ShapeKind, string> = {
  rectangle: '직사각형',
  square: '정사각형',
  circle: '원형',
  ellipse: '타원형',
  semicircle: '반원형',
  corner: '모서리형',
  lshape: 'ㄱ자형',
};

export const CATEGORY_GROUPS: { type: ObjectType; label: string }[] = [
  { type: 'bath', label: '욕탕' },
  { type: 'sauna', label: '사우나·찜질' },
  { type: 'bathing', label: '목욕' },
  { type: 'amenity', label: '편의' },
  { type: 'rest', label: '휴식' },
  { type: 'structure', label: '건축' },
  { type: 'custom', label: '사용자 정의' },
];

const bath = (subtype: string, label: string, color: string, extra: Partial<ModuleDef> = {}): ModuleDef => ({
  subtype,
  type: 'bath',
  label,
  width: 200,
  height: 140,
  shape: 'rectangle',
  shapes: BATH_SHAPES,
  color,
  glyph: 'water',
  temperature: 'water',
  facility: true,
  ...extra,
});

const room = (subtype: string, label: string, color: string, glyph: Glyph, extra: Partial<ModuleDef> = {}): ModuleDef => ({
  subtype,
  type: 'sauna',
  label,
  width: 180,
  height: 140,
  shape: 'rectangle',
  shapes: ROOM_SHAPES,
  color,
  glyph,
  temperature: 'room',
  facility: true,
  ...extra,
});

const item = (
  type: ObjectType,
  subtype: string,
  label: string,
  width: number,
  height: number,
  color: string,
  glyph: Glyph,
  extra: Partial<ModuleDef> = {},
): ModuleDef => ({ subtype, type, label, width, height, shape: 'rectangle', shapes: [], color, glyph, facility: true, ...extra });

export const MODULES: ModuleDef[] = [
  // 욕탕
  bath('warm_bath', '온탕', '#E9C6B3'),
  bath('hot_bath', '열탕', '#E5AB98'),
  bath('cold_bath', '냉탕', '#C6DFEA'),
  bath('lukewarm_bath', '미온탕', '#E7DCC4'),
  bath('event_bath', '이벤트탕', '#D8C7DF'),
  bath('herbal_bath', '약탕', '#D3D7B5'),
  bath('outdoor_bath', '노천탕', '#C4DAD1'),
  bath('foot_bath', '족욕탕', '#E2D3C3', { width: 160, height: 80 }),
  // 사우나·찜질
  room('dry_sauna', '건식 사우나', '#DECCB0', 'wood'),
  room('wet_sauna', '습식 사우나', '#BFD6CD', 'steam'),
  room('hanjeungmak', '한증막', '#D6B59A', 'dome', { shape: 'circle', width: 160, height: 160 }),
  room('loess_room', '황토방', '#D9B892', 'room'),
  room('salt_room', '소금방', '#ECE7DC', 'dots'),
  room('bulgama', '불가마', '#D39F86', 'dome', { shape: 'circle', width: 160, height: 160 }),
  room('ice_room', '아이스방', '#D5E7EE', 'room'),
  // 목욕
  item('bathing', 'seated_shower', '좌식 샤워기', 40, 40, '#E8EBE6', 'seated_shower', { repeatable: true }),
  item('bathing', 'standing_shower', '입식 샤워기', 40, 40, '#E3E9EA', 'standing_shower', { repeatable: true }),
  item('bathing', 'scrub_table', '세신대', 60, 120, '#E7DCCB', 'scrub_table', { repeatable: true }),
  item('bathing', 'washbasin', '세면대', 60, 40, '#EEF0EC', 'washbasin', { repeatable: true }),
  // 편의
  item('amenity', 'locker', '사물함', 40, 40, '#DCD8CD', 'locker', { repeatable: true }),
  item('amenity', 'vanity', '화장대', 80, 40, '#E4DDD0', 'vanity', { repeatable: true }),
  item('amenity', 'water_purifier', '정수기', 40, 40, '#E6ECEE', 'purifier'),
  item('amenity', 'fan', '선풍기', 40, 40, '#EEF0EC', 'fan', { repeatable: true }),
  item('amenity', 'scale', '체중계', 40, 40, '#EEF0EC', 'scale'),
  item('amenity', 'chair', '의자', 40, 40, '#E4DDD0', 'chair', { repeatable: true }),
  item('amenity', 'table', '테이블', 80, 60, '#E4DDD0', 'table', { shapes: ['rectangle', 'square', 'circle', 'ellipse'] }),
  // 휴식
  item('rest', 'platform', '평상', 140, 100, '#E4D6BD', 'platform', { repeatable: true }),
  item('rest', 'bed', '침대', 60, 120, '#E8E2D6', 'bed', { repeatable: true }),
  item('rest', 'bench', '벤치', 140, 40, '#DECCB0', 'bench', { repeatable: true }),
  item('rest', 'lounge', '휴게 공간', 240, 180, '#DADCD2', 'room', { shapes: ROOM_SHAPES }),
  item('rest', 'tv', 'TV', 80, 20, '#3B403D', 'tv'),
  // 건축
  item('structure', 'wall', '벽', 200, 10, '#4F5752', 'wall', { facility: false }),
  item('structure', 'column', '기둥', 30, 30, '#4F5752', 'column', { facility: false }),
  item('structure', 'door', '출입문', 60, 60, '#FFFFFF', 'door', { facility: false }),
  item('structure', 'window', '창문', 100, 12, '#C6DFEA', 'window', { facility: false }),
  item('structure', 'stairs', '계단', 80, 120, '#E6E4DC', 'stairs', { facility: false }),
  item('structure', 'passage', '통로', 160, 60, '#FFFFFF', 'passage', { facility: false }),
  item('structure', 'outline', '공간 외곽선', 600, 400, '#FFFFFF', 'outline', { facility: false }),
  // 사용자 정의
  item('custom', 'custom', '커스텀 시설', 120, 80, '#DDE3DB', 'custom', { shapes: BATH_SHAPES }),
  item('custom', 'text', '자유 텍스트', 160, 40, '#292F2C', 'text', { facility: false }),
  item('custom', 'custom_zone', '사용자 지정 구역', 260, 180, '#EEF1EA', 'zone', { facility: false, shapes: ['rectangle', 'square', 'circle', 'ellipse', 'lshape'] }),
];

const BY_SUBTYPE = new Map(MODULES.map((m) => [m.subtype, m]));

export function getModule(subtype: string): ModuleDef {
  return BY_SUBTYPE.get(subtype) ?? BY_SUBTYPE.get('custom')!;
}

export function isKnownSubtype(subtype: string): boolean {
  return BY_SUBTYPE.has(subtype);
}

/** Shapes whose aspect ratio is locked by default. */
export function keepsAspect(shape: ShapeKind): boolean {
  return shape === 'circle' || shape === 'square';
}

export const COLOR_SWATCHES = [
  '#E9C6B3',
  '#E5AB98',
  '#C6DFEA',
  '#E7DCC4',
  '#DECCB0',
  '#BFD6CD',
  '#D8C7DF',
  '#DADCD2',
  '#E4D6BD',
  '#D3D7B5',
  '#ECE7DC',
  '#4F5752',
];
