/**
 * 관리자 전용 장소 정보 JSON → 저장 payload 변환과 변경 전후 비교.
 * 규칙
 *  - schemaVersion 1만 받습니다. 알 수 없는 키는 오류로 처리합니다(오타로 정보가 누락되는 것을 막음).
 *  - 없는 키와 null 값은 '변경 없음'입니다. 기존 값을 지우려면 관리자 폼에서 지웁니다.
 *    (설명용 샘플처럼 null로 채워진 JSON을 붙여 넣어도 주소·연락처가 지워지지 않습니다.)
 *  - 요금·메뉴 배열은 기본적으로 병합(merge)합니다. "replace": ["prices"] 또는 화면의 전체 교체 선택 시에만 대체합니다.
 *  - 주소·좌표는 JSON으로 바꾸지 않습니다. 지도 위치와 어긋나지 않도록 기본 정보 탭의 주소 검색을 씁니다.
 *  - placeId가 있으면 편집 중인 장소 ID와 같아야 합니다. JSON으로 장소를 새로 만들지 않습니다(중복 생성 방지).
 */
import {
  AVAILABILITY_LABEL,
  DAYS,
  emptyHoursModel,
  hoursModelToRows,
  isClosureRule,
  MENU_CATEGORY_LABEL,
  PRICE_UNIT_LABEL,
  RESERVATION_LABEL,
  STATUS_LABEL,
  TRI_LABEL,
  VENDOR_LABEL,
  amountText,
  dayText,
  mergeMenus,
  mergePrices,
  validatePayload,
  type Day,
  type HoursModel,
  type HoursRow,
  type HoursScope,
  type MenuRow,
  type PlaceInfo,
  type PlaceInfoColumns,
  type PlaceInfoPayload,
  type PlaceSnapshot,
  type PriceRow,
  type StatusKey,
  type Tri,
} from './placeInfo';
import { isValidISODate } from './domain/dates';
import { OPERATING_LABEL, type Sauna } from './types';

export const PLACE_JSON_VERSION = 1;

const FEATURE_JSON: Record<string, StatusKey> = { womenOnly: 'women_only', private: 'is_private', outdoorBath: 'outdoor_bath', fireKiln: 'fire_kiln' };
const AMENITY_JSON: Record<string, StatusKey> = { restaurant: 'restaurant', snackBar: 'snack_bar', lounge: 'lounge', sleepingRoom: 'sleeping_room', parking: 'parking', bodyScrub: 'body_scrub', massage: 'massage' };
const STATUS_ALIAS: Record<string, Sauna['operating_status']> = { operating: 'operating', open: 'operating', temporarily_closed: 'temporarily_closed', temporary_closed: 'temporarily_closed', closed: 'closed', unknown: 'unknown' };

export interface ParsedPlaceJson {
  payload: PlaceInfoPayload;
  errors: string[];
  warnings: string[];
  replace: { prices: boolean; menus: boolean };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const given = (o: Obj, k: string) => k in o && o[k] !== null && o[k] !== undefined;

function onlyKeys(o: Obj, allowed: string[], where: string, errors: string[]) {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) errors.push(`${where}: 알 수 없는 항목 ‘${k}’`);
}

function str(o: Obj, k: string, where: string, errors: string[], max = 300): string | undefined {
  if (!given(o, k)) return undefined;
  const v = o[k];
  if (typeof v !== 'string') {
    errors.push(`${where}.${k}: 문자열이어야 합니다.`);
    return undefined;
  }
  const t = v.trim();
  if (t.length > max) errors.push(`${where}.${k}: ${max}자 이내로 입력해 주세요.`);
  return t || undefined;
}
function int(o: Obj, k: string, where: string, errors: string[]): number | undefined {
  if (!given(o, k)) return undefined;
  const v = o[k];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) {
    errors.push(`${where}.${k}: 0 이상의 정수(원)여야 합니다. 쉼표·‘원’ 없이 숫자로 입력합니다.`);
    return undefined;
  }
  return v;
}
function date(o: Obj, k: string, where: string, errors: string[]): string | undefined {
  const v = str(o, k, where, errors, 10);
  if (v && !isValidISODate(v)) errors.push(`${where}.${k}: YYYY-MM-DD 형식이어야 합니다.`);
  return v;
}
function tri(v: unknown, where: string, errors: string[]): Tri | undefined {
  if (v === null || v === undefined) return undefined;
  if (v === true) return 'yes';
  if (v === false) return 'no';
  if (typeof v === 'string' && v in TRI_LABEL) return v as Tri;
  errors.push(`${where}: "yes" / "no" / "unknown" 중 하나여야 합니다.`);
  return undefined;
}

function hoursModelFrom(v: unknown, where: string, errors: string[]): HoursModel | undefined {
  if (v === null || v === undefined) return undefined;
  if (!isObj(v)) {
    errors.push(`${where}: 객체여야 합니다.`);
    return undefined;
  }
  onlyKeys(v, ['timezone', 'mode', 'open', 'close', 'lastAdmission', 'closedWeekdays', 'weekend', 'days', 'monthlyClosures', 'notes', 'jjimjil'], where, errors);
  if (given(v, 'timezone') && v.timezone !== 'Asia/Seoul') errors.push(`${where}.timezone: Asia/Seoul만 지원합니다.`);
  const m = emptyHoursModel();
  const mode = given(v, 'mode') ? v.mode : given(v, 'open') ? 'daily' : given(v, 'days') ? 'weekly' : undefined;
  if (!['daily', 'weekday_weekend', 'weekly', '24h', 'unknown'].includes(mode as string)) {
    errors.push(`${where}.mode: daily / weekday_weekend / weekly / 24h / unknown 중 하나여야 합니다.`);
    return undefined;
  }
  m.mode = mode as HoursModel['mode'];
  m.open = str(v, 'open', where, errors, 8) ?? '';
  m.close = str(v, 'close', where, errors, 8) ?? '';
  m.lastAdmission = str(v, 'lastAdmission', where, errors, 8) ?? null;
  if (given(v, 'closedWeekdays')) {
    if (!Array.isArray(v.closedWeekdays) || v.closedWeekdays.some((d) => !DAYS.includes(d as Day))) errors.push(`${where}.closedWeekdays: ["mon" … "sun"] 형식이어야 합니다.`);
    else m.closedWeekdays = v.closedWeekdays as Day[];
  }
  if (isObj(v.weekend)) m.weekend = { open: str(v.weekend, 'open', `${where}.weekend`, errors, 8) ?? '', close: str(v.weekend, 'close', `${where}.weekend`, errors, 8) ?? '', lastAdmission: str(v.weekend, 'lastAdmission', `${where}.weekend`, errors, 8) ?? null };
  if (isObj(v.days)) {
    for (const [d, dv] of Object.entries(v.days)) {
      if (!DAYS.includes(d as Day) || !isObj(dv)) {
        errors.push(`${where}.days.${d}: 요일 키는 mon … sun 입니다.`);
        continue;
      }
      const w = `${where}.days.${d}`;
      onlyKeys(dv, ['status', 'open', 'close', 'intervals', 'lastAdmission'], w, errors);
      const status = (dv.status ?? (given(dv, 'open') || given(dv, 'intervals') ? 'open' : 'unknown')) as string;
      if (!['open', '24h', 'closed', 'unknown'].includes(status)) errors.push(`${w}.status: open / 24h / closed / unknown`);
      const intervals = Array.isArray(dv.intervals)
        ? dv.intervals.filter(isObj).map((x) => ({ open: String(x.open ?? ''), close: String(x.close ?? '') }))
        : [{ open: str(dv, 'open', w, errors, 8) ?? '', close: str(dv, 'close', w, errors, 8) ?? '' }];
      m.days[d as Day] = { status: status as HoursRow['status'], intervals, lastAdmission: str(dv, 'lastAdmission', w, errors, 8) ?? null };
    }
  }
  return m;
}

/** 관리자 JSON 텍스트를 저장 payload로 바꿉니다. */
export function parsePlaceJson(text: string, target: Pick<Sauna, 'id' | 'name' | 'address'>): ParsedPlaceJson {
  const errors: string[] = [];
  const warnings: string[] = [];
  const out: ParsedPlaceJson = { payload: {}, errors, warnings, replace: { prices: false, menus: false } };
  let j: unknown;
  try {
    j = JSON.parse(text);
  } catch (e) {
    errors.push(`JSON 문법 오류: ${(e as Error).message}`);
    return out;
  }
  if (!isObj(j)) {
    errors.push('최상위 값은 객체({ … })여야 합니다.');
    return out;
  }
  onlyKeys(j, ['schemaVersion', 'placeId', 'basicInfo', 'features', 'amenities', 'businessHours', 'prices', 'food', 'verifiedAt', 'source', 'replace'], 'JSON', errors);
  if (j.schemaVersion !== PLACE_JSON_VERSION) errors.push(`schemaVersion은 ${PLACE_JSON_VERSION}이어야 합니다.`);
  if (given(j, 'placeId') && j.placeId !== target.id) errors.push(`placeId(${String(j.placeId)})가 편집 중인 장소(${target.id})와 다릅니다. 장소를 확인해 주세요.`);
  const p = out.payload;
  const verifiedAt = date(j, 'verifiedAt', 'JSON', errors);
  if (given(j, 'replace')) {
    if (!Array.isArray(j.replace) || j.replace.some((x) => x !== 'prices' && x !== 'menus')) errors.push('replace: ["prices", "menus"] 중에서 고릅니다.');
    else out.replace = { prices: j.replace.includes('prices'), menus: j.replace.includes('menus') };
  }

  // 기본 정보
  const basic: NonNullable<PlaceInfoPayload['basic']> = {};
  if (given(j, 'basicInfo')) {
    const b = j.basicInfo;
    if (!isObj(b)) errors.push('basicInfo: 객체여야 합니다.');
    else {
      onlyKeys(b, ['name', 'address', 'phone', 'website', 'instagram', 'reservationPolicy', 'businessStatus', 'notes'], 'basicInfo', errors);
      const name = str(b, 'name', 'basicInfo', errors, 80);
      if (name && name !== target.name) {
        basic.name = name;
        warnings.push(`장소명이 ‘${target.name}’에서 ‘${name}’(으)로 바뀝니다.`);
      }
      const addr = str(b, 'address', 'basicInfo', errors, 200);
      if (addr && addr !== target.address) warnings.push('주소는 JSON으로 바꾸지 않습니다. 지도 위치와 함께 바꾸려면 기본 정보 탭의 주소 검색을 이용해 주세요.');
      const phone = str(b, 'phone', 'basicInfo', errors, 40);
      if (phone) basic.phone = phone;
      const web = str(b, 'website', 'basicInfo', errors, 300);
      if (web) basic.website = web;
      const insta = str(b, 'instagram', 'basicInfo', errors, 300);
      if (insta) basic.instagram_url = insta;
      if (given(b, 'reservationPolicy')) {
        if (typeof b.reservationPolicy === 'string' && b.reservationPolicy in RESERVATION_LABEL) basic.reservation_policy = b.reservationPolicy as never;
        else errors.push('basicInfo.reservationPolicy: required / optional / none / unknown');
      }
      if (given(b, 'businessStatus')) {
        const s = STATUS_ALIAS[String(b.businessStatus)];
        if (s) basic.operating_status = s;
        else errors.push('basicInfo.businessStatus: operating / temporarily_closed / closed / unknown');
      }
      const notes = str(b, 'notes', 'basicInfo', errors, 2000);
      if (notes) basic.information_notes = notes;
    }
  }
  if (verifiedAt) basic.last_verified_at = verifiedAt;
  const source = str(j, 'source', 'JSON', errors, 300);
  if (source) basic.information_source = source;

  // 시설·편의
  const status: Partial<Record<StatusKey, Tri>> = {};
  for (const [section, map] of [['features', FEATURE_JSON], ['amenities', AMENITY_JSON]] as const) {
    if (!given(j, section)) continue;
    const o = j[section];
    if (!isObj(o)) {
      errors.push(`${section}: 객체여야 합니다.`);
      continue;
    }
    onlyKeys(o, Object.keys(map), section, errors);
    for (const [k, col] of Object.entries(map)) {
      const v = tri(o[k], `${section}.${k}`, errors);
      if (v) status[col] = v;
    }
  }
  if (Object.keys(status).length) p.status = status;

  // 운영시간
  const scopes: HoursScope[] = [];
  const rows: HoursRow[] = [];
  const addHours = (m: HoursModel | undefined, scope: HoursScope) => {
    if (!m) return;
    const r = hoursModelToRows(m, scope);
    errors.push(...r.errors);
    scopes.push(scope);
    rows.push(...r.rows);
  };
  if (given(j, 'businessHours')) {
    const bh = j.businessHours as Obj;
    addHours(hoursModelFrom(bh, 'businessHours', errors), 'main');
    if (isObj(bh)) {
      if (given(bh, 'jjimjil')) addHours(hoursModelFrom(bh.jjimjil, 'businessHours.jjimjil', errors), 'jjimjil');
      if (given(bh, 'monthlyClosures')) {
        if (!Array.isArray(bh.monthlyClosures) || bh.monthlyClosures.some((x) => !isClosureRule(x))) errors.push('businessHours.monthlyClosures: ["2-tue", "L-mon"] 형식(주차 1~5 또는 L, 요일)이어야 합니다.');
        else basic.closure_rules = bh.monthlyClosures as string[];
      }
      const n = str(bh, 'notes', 'businessHours', errors, 1000);
      if (n) basic.hours_notes = n;
    }
  }

  // 요금
  if (given(j, 'prices')) {
    if (!Array.isArray(j.prices)) errors.push('prices: 배열이어야 합니다.');
    else {
      const items: PriceRow[] = [];
      j.prices.forEach((x, i) => {
        const w = `prices[${i}]`;
        if (!isObj(x)) return errors.push(`${w}: 객체여야 합니다.`);
        onlyKeys(x, ['id', 'name', 'amount', 'minAmount', 'maxAmount', 'currency', 'unit', 'condition', 'usageTime', 'isRepresentative', 'notes', 'verifiedAt', 'sortOrder'], w, errors);
        if (given(x, 'currency') && x.currency !== 'KRW') errors.push(`${w}.currency: KRW만 지원합니다.`);
        if (given(x, 'unit') && !(String(x.unit) in PRICE_UNIT_LABEL)) errors.push(`${w}.unit: person / room / hour / session / item / other`);
        const row = {
          id: str(x, 'id', w, errors, 40),
          name: str(x, 'name', w, errors, 40) ?? '',
          amount: int(x, 'amount', w, errors),
          min_amount: int(x, 'minAmount', w, errors),
          max_amount: int(x, 'maxAmount', w, errors),
          unit: (given(x, 'unit') ? x.unit : 'person') as PriceRow['unit'],
          condition: str(x, 'condition', w, errors, 60),
          usage_time: str(x, 'usageTime', w, errors, 40),
          is_representative: typeof x.isRepresentative === 'boolean' ? x.isRepresentative : undefined,
          notes: str(x, 'notes', w, errors, 200),
          verified_at: date(x, 'verifiedAt', w, errors) ?? verifiedAt,
        } as unknown as PriceRow;
        items.push(row);
      });
      p.prices = { mode: out.replace.prices ? 'replace' : 'merge', items };
    }
  }

  // 먹거리
  if (given(j, 'food')) {
    const f = j.food;
    if (!isObj(f)) errors.push('food: 객체여야 합니다.');
    else {
      onlyKeys(f, ['restaurantHours', 'snackBarHours', 'menus'], 'food', errors);
      for (const [k, scope] of [['restaurantHours', 'restaurant'], ['snackBarHours', 'snack_bar']] as const) {
        if (!given(f, k)) continue;
        addHours(hoursModelFrom(f[k], `food.${k}`, errors), scope);
      }
      if (given(f, 'menus')) {
        if (!Array.isArray(f.menus)) errors.push('food.menus: 배열이어야 합니다.');
        else {
          const items: MenuRow[] = [];
          f.menus.forEach((x, i) => {
            const w = `food.menus[${i}]`;
            if (!isObj(x)) return errors.push(`${w}: 객체여야 합니다.`);
            onlyKeys(x, ['id', 'category', 'name', 'amount', 'minAmount', 'maxAmount', 'unitLabel', 'vendorType', 'saleHours', 'availability', 'notes', 'verifiedAt', 'sortOrder'], w, errors);
            if (!(String(x.category) in MENU_CATEGORY_LABEL)) errors.push(`${w}.category: meal / bunsik / snack / drink / other`);
            if (given(x, 'vendorType') && !(String(x.vendorType) in VENDOR_LABEL)) errors.push(`${w}.vendorType: restaurant / snack_bar / other`);
            if (given(x, 'availability') && !(String(x.availability) in AVAILABILITY_LABEL)) errors.push(`${w}.availability: on_sale / ended / unknown`);
            items.push({
              id: str(x, 'id', w, errors, 40),
              category: x.category as MenuRow['category'],
              name: str(x, 'name', w, errors, 40) ?? '',
              amount: int(x, 'amount', w, errors),
              min_amount: int(x, 'minAmount', w, errors),
              max_amount: int(x, 'maxAmount', w, errors),
              unit_label: str(x, 'unitLabel', w, errors, 20),
              vendor_type: given(x, 'vendorType') ? (x.vendorType as MenuRow['vendor_type']) : undefined,
              sale_hours: str(x, 'saleHours', w, errors, 40),
              availability: given(x, 'availability') ? (x.availability as MenuRow['availability']) : undefined,
              notes: str(x, 'notes', w, errors, 200),
              verified_at: date(x, 'verifiedAt', w, errors) ?? verifiedAt,
            } as unknown as MenuRow);
          });
          p.menus = { mode: out.replace.menus ? 'replace' : 'merge', items };
        }
      }
    }
  }
  if (scopes.length) p.hours = { scopes, rows };
  if (Object.keys(basic).length) p.basic = basic;
  if (!Object.keys(p).length && !errors.length) errors.push('저장할 항목이 없습니다.');
  errors.push(...validatePayload(p).filter((e) => !errors.includes(e)));
  return out;
}

// ── 변경 전후 비교 ────────────────────────────────────────────────────────
export interface DiffRow {
  section: '기본 정보' | '시설·편의' | '운영시간' | '이용 요금' | '먹거리';
  label: string;
  before: string;
  after: string;
  kind: 'add' | 'update' | 'delete';
}

const show = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : Array.isArray(v) ? v.join(', ') || '—' : String(v));
const BASIC_LABEL: Record<string, string> = {
  name: '장소명', phone: '연락처', website: '홈페이지', instagram_url: '인스타그램', reservation_policy: '예약 여부', operating_status: '운영 상태',
  information_notes: '이용 안내', information_source: '정보 출처', hours_notes: '추가 운영 안내', closure_rules: '월 단위 휴무', last_verified_at: '정보 확인일',
  address: '주소', parcel_address: '지번주소', detail_address: '상세 주소', region: '지역', latitude: '위도', longitude: '경도', location_source: '좌표 출처',
};
const basicShow = (k: string, v: unknown) =>
  k === 'reservation_policy' ? RESERVATION_LABEL[v as keyof typeof RESERVATION_LABEL] ?? show(v) : k === 'operating_status' ? OPERATING_LABEL[v as Sauna['operating_status']] ?? show(v) : show(v);
const priceShow = (x: PriceRow) => `${amountText(x) ?? '가격 미확인'} · ${PRICE_UNIT_LABEL[x.unit]}${x.condition ? ` · ${x.condition}` : ''}${x.is_representative ? ' · 대표' : ''}`;
const menuShow = (x: MenuRow) => `${MENU_CATEGORY_LABEL[x.category]} · ${amountText(x) ?? '가격 미확인'}${x.unit_label ? ` · ${x.unit_label}` : ''}${x.availability === 'ended' ? ' · 판매 종료' : ''}`;

/** payload를 저장했을 때의 변경 목록과 결과 요금·메뉴(미리보기) */
export function diffPayload(sauna: Sauna & PlaceInfoColumns, info: PlaceInfo, p: PlaceInfoPayload): { rows: DiffRow[]; prices: PriceRow[]; menus: MenuRow[] } {
  const rows: DiffRow[] = [];
  for (const [k, v] of Object.entries(p.basic ?? {})) {
    const before = (sauna as unknown as Record<string, unknown>)[k];
    if (JSON.stringify(before ?? null) !== JSON.stringify(v ?? null)) rows.push({ section: '기본 정보', label: BASIC_LABEL[k] ?? k, before: basicShow(k, before), after: basicShow(k, v), kind: 'update' });
  }
  for (const [k, v] of Object.entries(p.status ?? {})) {
    const before = sauna[k as StatusKey];
    if (before !== v) rows.push({ section: '시설·편의', label: STATUS_LABEL[k as StatusKey], before: TRI_LABEL[before], after: TRI_LABEL[v!], kind: 'update' });
  }
  if (p.hours) {
    for (const scope of p.hours.scopes) {
      for (const [i, d] of DAYS.entries()) {
        const b = dayText(info.hours.filter((h) => h.scope === scope && h.weekday === i + 1)) ?? '미확인';
        const a = dayText(p.hours.rows.filter((h) => h.scope === scope && h.weekday === i + 1)) ?? '미확인';
        if (a !== b) rows.push({ section: '운영시간', label: `${scope === 'main' ? '' : `${{ jjimjil: '찜질시설', restaurant: '식당', snack_bar: '매점' }[scope]} `}${({ mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' } as Record<Day, string>)[d]}요일`, before: b, after: a, kind: 'update' });
      }
    }
  }
  let prices = info.prices;
  let menus = info.menus;
  let n = 0;
  const tmp = () => `new-${++n}`;
  if (p.prices) {
    const r = mergePrices(info.prices, p.prices.items, p.prices.mode, tmp);
    prices = r.list;
    for (const c of r.changes) rows.push({ section: '이용 요금', label: (c.after ?? c.before)!.name, before: c.before ? priceShow(c.before) : '—', after: c.after ? priceShow(c.after) : '삭제', kind: c.kind });
  }
  if (p.menus) {
    const r = mergeMenus(info.menus, p.menus.items, p.menus.mode, tmp);
    menus = r.list;
    for (const c of r.changes) rows.push({ section: '먹거리', label: (c.after ?? c.before)!.name, before: c.before ? menuShow(c.before) : '—', after: c.after ? menuShow(c.after) : '삭제', kind: c.kind });
  }
  return { rows, prices, menus };
}

// ── 변경 기록 비교 ────────────────────────────────────────────────────────
const LEGACY_LABEL: Record<string, string> = { opening_hours: '영업시간(등록 텍스트)', admission_fee: '이용요금(등록 텍스트)', location_status: '위치 확인' };
const SCOPE_NAME: Record<HoursScope, string> = { main: '', jjimjil: '찜질시설 ', restaurant: '식당 ', snack_bar: '매점 ' };
const DAY_NAME = ['월', '화', '수', '목', '금', '토', '일'];
const hhmm = (t: unknown) => (typeof t === 'string' ? t.slice(0, 5) : null);
const normHours = (rows: HoursRow[]) => rows.map((h) => ({ ...h, opens_at: hhmm(h.opens_at), closes_at: hhmm(h.closes_at), last_admission: hhmm(h.last_admission) }));

/** 변경 기록 한 건의 저장 전 → 저장 후 차이 */
export function revisionDiff(before: PlaceSnapshot, after: PlaceSnapshot): DiffRow[] {
  const rows: DiffRow[] = [];
  const keys = new Set([...Object.keys(before.columns ?? {}), ...Object.keys(after.columns ?? {})]);
  for (const k of keys) {
    const b = before.columns?.[k] ?? null;
    const a = after.columns?.[k] ?? null;
    if (JSON.stringify(b) === JSON.stringify(a)) continue;
    if (k in STATUS_LABEL) rows.push({ section: '시설·편의', label: STATUS_LABEL[k as StatusKey], before: TRI_LABEL[(b ?? 'unknown') as Tri], after: TRI_LABEL[(a ?? 'unknown') as Tri], kind: 'update' });
    else rows.push({ section: '기본 정보', label: BASIC_LABEL[k] ?? LEGACY_LABEL[k] ?? k, before: basicShow(k, b), after: basicShow(k, a), kind: 'update' });
  }
  const bh = normHours(before.hours ?? []);
  const ah = normHours(after.hours ?? []);
  for (const scope of ['main', 'jjimjil', 'restaurant', 'snack_bar'] as HoursScope[]) {
    for (let d = 1; d <= 7; d++) {
      const b = dayText(bh.filter((h) => h.scope === scope && h.weekday === d)) ?? '미확인';
      const a = dayText(ah.filter((h) => h.scope === scope && h.weekday === d)) ?? '미확인';
      if (a !== b) rows.push({ section: '운영시간', label: `${SCOPE_NAME[scope]}${DAY_NAME[d - 1]}요일`, before: b, after: a, kind: 'update' });
    }
  }
  const list = <T extends { id?: string; name: string }>(section: DiffRow['section'], b: T[], a: T[], text: (x: T) => string) => {
    const bm = new Map(b.map((x) => [x.id, x]));
    const am = new Map(a.map((x) => [x.id, x]));
    for (const x of a) {
      const old = bm.get(x.id);
      if (!old) rows.push({ section, label: x.name, before: '—', after: text(x), kind: 'add' });
      else if (old.name !== x.name || text(old) !== text(x)) rows.push({ section, label: x.name, before: `${old.name !== x.name ? old.name + ' · ' : ''}${text(old)}`, after: text(x), kind: 'update' });
    }
    for (const x of b) if (!am.has(x.id)) rows.push({ section, label: x.name, before: text(x), after: '삭제', kind: 'delete' });
  };
  list('이용 요금', before.prices ?? [], after.prices ?? [], priceShow);
  list('먹거리', before.menus ?? [], after.menus ?? [], menuShow);
  return rows;
}

/** 관리자 화면에 보여 줄 입력 예시(가상의 샘플: 운영 데이터에 자동 삽입하지 않음) */
export function sampleJson(placeId: string): string {
  return JSON.stringify(
    {
      schemaVersion: 1,
      placeId,
      features: { outdoorBath: 'yes', fireKiln: 'unknown' },
      amenities: { restaurant: 'yes', snackBar: 'yes' },
      businessHours: { timezone: 'Asia/Seoul', mode: 'daily', open: '06:00', close: '23:00', lastAdmission: '22:00', closedWeekdays: ['wed'] },
      prices: [{ name: '기본 목욕료', amount: 12000, unit: 'person', condition: '성인', isRepresentative: true }],
      food: { menus: [{ category: 'drink', name: '식혜', amount: 4000, vendorType: 'snack_bar' }] },
      verifiedAt: null,
      source: null,
    },
    null,
    2,
  );
}

