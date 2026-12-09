/**
 * 장소 정보(시설 속성·편의시설·운영시간·이용 요금·먹거리) 도메인 규칙.
 * DB(20261212000000_place_info.sql)와 같은 규칙을 씁니다:
 *  - 상태는 yes / no / unknown. 미확인을 없음으로 바꾸지 않고, 긍정 조건 검색은 yes만 조회합니다.
 *  - 영업 판정(openAt)은 Asia/Seoul 기준이며 판단할 수 없으면 null입니다(public.sauna_open_at과 동일).
 *  - 대표 가격: 대표 요금이 1인 단위일 때만 bath_price(범위면 최소 금액). 가격대 필터·가격순 정렬이 같은 값을 씁니다.
 *  - 관리자 저장 payload(PlaceInfoPayload)는 폼과 JSON 입력이 같은 형식을 씁니다(admin_save_place_info).
 */
import { normalizeName } from './domain/normalize';
import { isValidISODate } from './domain/dates';

// ── 상태 ──────────────────────────────────────────────────────────────────
export type Tri = 'yes' | 'no' | 'unknown';
export const TRI_LABEL: Record<Tri, string> = { yes: '있음', no: '없음', unknown: '미확인' };

export const FEATURES = [
  ['women_only', '여성전용'],
  ['is_private', '프라이빗'],
  ['outdoor_bath', '노천탕'],
  ['fire_kiln', '불가마'],
] as const;
export type FeatureKey = (typeof FEATURES)[number][0];
export const FEATURE_KEYS = FEATURES.map((f) => f[0]) as FeatureKey[];

export const AMENITIES = [
  ['restaurant', '식당'],
  ['snack_bar', '매점'],
  ['lounge', '휴게실'],
  ['sleeping_room', '수면실'],
  ['parking', '주차장'],
  ['body_scrub', '세신'],
  ['massage', '마사지'],
] as const;
export type AmenityKey = (typeof AMENITIES)[number][0];
export const AMENITY_KEYS = AMENITIES.map((a) => a[0]) as AmenityKey[];
export type StatusKey = FeatureKey | AmenityKey;
export const STATUS_LABEL = Object.fromEntries([...FEATURES, ...AMENITIES]) as Record<StatusKey, string>;

export type ReservationPolicy = 'required' | 'optional' | 'none' | 'unknown';
export const RESERVATION_LABEL: Record<ReservationPolicy, string> = { required: '예약 필수', optional: '예약 가능(선택)', none: '예약 불필요', unknown: '미확인' };

/** saunas 행에 더해진 장소 정보 열 */
export interface PlaceInfoColumns extends Record<StatusKey, Tri> {
  instagram_url: string | null;
  reservation_policy: ReservationPolicy;
  information_notes: string | null;
  information_source: string | null;
  hours_notes: string | null;
  closure_rules: string[];
}

/** 디렉터리 뷰가 계산해 주는 열 */
export interface PlaceDirectoryExtras {
  rep_price_name: string | null;
  rep_price_amount: number | null;
  rep_price_min: number | null;
  rep_price_max: number | null;
  rep_price_unit: PriceUnit | null;
  rep_price_usage_time: string | null;
  bath_price: number | null;
  price_band: PriceBand | null;
  open_now: boolean | null;
  is_24h: boolean;
}

export const UNKNOWN_INFO: PlaceInfoColumns = {
  women_only: 'unknown', is_private: 'unknown', outdoor_bath: 'unknown', fire_kiln: 'unknown',
  restaurant: 'unknown', snack_bar: 'unknown', lounge: 'unknown', sleeping_room: 'unknown',
  parking: 'unknown', body_scrub: 'unknown', massage: 'unknown',
  instagram_url: null, reservation_policy: 'unknown', information_notes: null, information_source: null,
  hours_notes: null, closure_rules: [],
};

// ── 운영시간 ──────────────────────────────────────────────────────────────
export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type Day = (typeof DAYS)[number];
export const DAY_LABEL: Record<Day, string> = { mon: '월', tue: '화', wed: '수', thu: '목', fri: '금', sat: '토', sun: '일' };
export type HoursScope = 'main' | 'jjimjil' | 'restaurant' | 'snack_bar';
export const SCOPE_LABEL: Record<HoursScope, string> = { main: '기본 운영시간', jjimjil: '찜질시설', restaurant: '식당', snack_bar: '매점' };
export type HoursStatus = 'open' | '24h' | 'closed' | 'unknown';

export interface HoursRow {
  id?: string;
  scope: HoursScope;
  /** 1=월 … 7=일 */
  weekday: number;
  seq: number;
  status: HoursStatus;
  opens_at: string | null;
  closes_at: string | null;
  last_admission: string | null;
  notes: string | null;
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$|^24:00(:00)?$/;
export const isTime = (v: unknown): v is string => typeof v === 'string' && TIME_RE.test(v);
export const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : '');
const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
export const closesNextDay = (r: Pick<HoursRow, 'opens_at' | 'closes_at'>) => !!r.opens_at && !!r.closes_at && minutes(r.closes_at) <= minutes(r.opens_at);

const CLOSURE_RE = /^([1-5L])-(mon|tue|wed|thu|fri|sat|sun)$/;
export const isClosureRule = (v: unknown): v is string => typeof v === 'string' && CLOSURE_RE.test(v);

/** Asia/Seoul 기준 날짜·요일·분 */
export function seoulParts(at: Date): { date: string; weekday: number; minute: number; day: number; month: number; year: number } {
  const k = new Date(at.getTime() + 9 * 3600_000);
  const weekday = ((k.getUTCDay() + 6) % 7) + 1;
  return { date: k.toISOString().slice(0, 10), weekday, minute: k.getUTCHours() * 60 + k.getUTCMinutes(), day: k.getUTCDate(), month: k.getUTCMonth(), year: k.getUTCFullYear() };
}

function closureHits(rules: string[], y: number, mo: number, dd: number): boolean {
  const d = new Date(Date.UTC(y, mo, dd)); // dd=0 → 전달 말일
  const [year, month, day] = [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()];
  const wd = DAYS[(d.getUTCDay() + 6) % 7];
  const nth = String(Math.floor((day - 1) / 7) + 1);
  const isLast = new Date(Date.UTC(year, month, day + 7)).getUTCMonth() !== month;
  return rules.some((r) => {
    const m = CLOSURE_RE.exec(r);
    return !!m && m[2] === wd && (m[1] === nth || (m[1] === 'L' && isLast));
  });
}

export type OperatingLike = 'operating' | 'temporarily_closed' | 'closed' | 'relocated' | 'renamed' | 'unknown';

/** public.sauna_open_at 과 같은 판정. */
export function openAt(status: OperatingLike, rules: string[], hours: HoursRow[], at: Date = new Date()): boolean | null {
  if (status === 'temporarily_closed' || status === 'closed' || status === 'relocated') return false;
  if (status !== 'operating') return null;
  const p = seoulParts(at);
  const prev = p.weekday === 1 ? 7 : p.weekday - 1;
  const main = hours.filter((h) => h.scope === 'main');
  if (!closureHits(rules, p.year, p.month, p.day - 1)) {
    for (const h of main) if (h.weekday === prev && h.status === 'open' && closesNextDay(h) && p.minute < minutes(h.closes_at!)) return true;
  }
  if (closureHits(rules, p.year, p.month, p.day)) return false;
  let known = false;
  for (const h of main.filter((x) => x.weekday === p.weekday)) {
    if (h.status === 'unknown') continue;
    known = true;
    if (h.status === '24h') return true;
    if (h.status === 'open' && p.minute >= minutes(h.opens_at!) && (closesNextDay(h) || p.minute < minutes(h.closes_at!))) return true;
  }
  return known ? false : null;
}

export const is24h = (hours: HoursRow[]) => hours.filter((h) => h.scope === 'main' && h.seq === 1 && h.status === '24h').length === 7;

/** 한 요일의 표시 문자열 */
export function dayText(rows: HoursRow[]): string | null {
  if (!rows.length || rows.every((r) => r.status === 'unknown')) return null;
  if (rows.some((r) => r.status === '24h')) return '24시간';
  if (rows.some((r) => r.status === 'closed')) return '정기휴무';
  return rows
    .filter((r) => r.status === 'open')
    .sort((a, b) => a.seq - b.seq)
    .map((r) => `${hhmm(r.opens_at)} – ${closesNextDay(r) ? '익일 ' : ''}${hhmm(r.closes_at)}`)
    .join(', ');
}

export interface HoursDisplay {
  /** 오늘 요일의 운영시간(미등록이면 null) */
  today: string | null;
  todayLabel: string;
  lastAdmission: string | null;
  /** 매일 같으면 true(요일별 목록을 반복 표시하지 않음) */
  uniform: boolean;
  /** 같은 값이 이어지는 요일을 묶은 목록 */
  groups: { days: string; text: string }[];
  /** 정기휴무 설명 */
  closures: string | null;
  any: boolean;
}

const NTH_LABEL: Record<string, string> = { '1': '첫째', '2': '둘째', '3': '셋째', '4': '넷째', '5': '다섯째', L: '마지막' };
export function closureRuleLabel(rule: string): string {
  const m = CLOSURE_RE.exec(rule);
  return m ? `매월 ${NTH_LABEL[m[1]]} 주 ${DAY_LABEL[m[2] as Day]}요일` : rule;
}

export function hoursDisplay(hours: HoursRow[], scope: HoursScope, rules: string[] = [], at: Date = new Date()): HoursDisplay {
  const rows = hours.filter((h) => h.scope === scope);
  const texts = DAYS.map((_, i) => dayText(rows.filter((r) => r.weekday === i + 1)));
  const lasts = DAYS.map((_, i) => rows.find((r) => r.weekday === i + 1 && r.last_admission)?.last_admission ?? null);
  const wd = seoulParts(at).weekday;
  const groups: { days: string; text: string }[] = [];
  let i = 0;
  while (i < 7) {
    let j = i;
    while (j + 1 < 7 && texts[j + 1] === texts[i]) j++;
    if (texts[i]) groups.push({ days: i === j ? DAY_LABEL[DAYS[i]] : `${DAY_LABEL[DAYS[i]]}–${DAY_LABEL[DAYS[j]]}`, text: texts[i]! });
    i = j + 1;
  }
  const weekly = DAYS.filter((_, k) => texts[k] === '정기휴무').map((d) => DAY_LABEL[d]);
  const closures = [weekly.length ? `매주 ${weekly.join('·')}요일` : null, ...rules.map(closureRuleLabel)].filter(Boolean).join(', ') || null;
  const lastSet = new Set(lasts.filter(Boolean));
  return {
    today: texts[wd - 1],
    todayLabel: `오늘(${DAY_LABEL[DAYS[wd - 1]]})`,
    lastAdmission: hhmm(lasts[wd - 1]) || (lastSet.size === 1 ? hhmm([...lastSet][0]) : null) || null,
    uniform: texts.every((t) => t && t === texts[0]),
    groups,
    closures,
    any: texts.some(Boolean),
  };
}

/** 관리자 입력용 운영시간 모델(폼과 JSON이 같은 모델을 씁니다). */
export type HoursMode = 'daily' | 'weekday_weekend' | 'weekly' | '24h' | 'unknown';
export interface Interval {
  open: string;
  close: string;
}
export interface DayModel {
  status: HoursStatus;
  intervals: Interval[];
  lastAdmission: string | null;
}
export interface HoursModel {
  mode: HoursMode;
  open: string;
  close: string;
  lastAdmission: string | null;
  /** 매일 동일/평일·주말 모드의 매주 정기휴무 요일 */
  closedWeekdays: Day[];
  weekend: { open: string; close: string; lastAdmission: string | null };
  days: Record<Day, DayModel>;
}

export const emptyDay = (): DayModel => ({ status: 'unknown', intervals: [{ open: '', close: '' }], lastAdmission: null });
export const emptyHoursModel = (): HoursModel => ({
  mode: 'unknown',
  open: '',
  close: '',
  lastAdmission: null,
  closedWeekdays: [],
  weekend: { open: '', close: '', lastAdmission: null },
  days: Object.fromEntries(DAYS.map((d) => [d, emptyDay()])) as Record<Day, DayModel>,
});

/** 모델 → DB 행. 잘못된 시간은 errors로 돌려줍니다. */
export function hoursModelToRows(m: HoursModel, scope: HoursScope): { rows: HoursRow[]; errors: string[] } {
  const rows: HoursRow[] = [];
  const errors: string[] = [];
  const label = SCOPE_LABEL[scope];
  const base = (weekday: number): Omit<HoursRow, 'status'> => ({ scope, weekday, seq: 1, opens_at: null, closes_at: null, last_admission: null, notes: null });
  const open = (weekday: number, iv: Interval[], last: string | null, where: string) => {
    const valid = iv.filter((x) => x.open || x.close);
    if (!valid.length) errors.push(`${label} ${where}: 개점·종료 시간을 입력해 주세요.`);
    valid.forEach((x, k) => {
      if (!isTime(x.open) || !isTime(x.close)) errors.push(`${label} ${where}: 시간은 HH:MM 형식으로 입력합니다.`);
      else if (minutes(x.open) === minutes(x.close)) errors.push(`${label} ${where}: 개점과 종료 시간이 같습니다. 24시간 운영이면 24시간을 선택해 주세요.`);
      rows.push({ ...base(weekday), seq: k + 1, status: 'open', opens_at: x.open, closes_at: x.close, last_admission: k === valid.length - 1 && last && isTime(last) ? last : null });
    });
    if (last && !isTime(last)) errors.push(`${label} ${where}: 마지막 입장 시간 형식을 확인해 주세요.`);
  };
  DAYS.forEach((d, i) => {
    const weekday = i + 1;
    const weekend = weekday >= 6;
    if (m.mode === 'unknown') return;
    if (m.mode === '24h') return rows.push({ ...base(weekday), status: '24h' });
    if (m.mode === 'daily' || m.mode === 'weekday_weekend') {
      if (m.closedWeekdays.includes(d)) return rows.push({ ...base(weekday), status: 'closed' });
      const src = m.mode === 'weekday_weekend' && weekend ? m.weekend : m;
      return open(weekday, [{ open: src.open, close: src.close }], src.lastAdmission, m.mode === 'daily' ? '매일' : weekend ? '주말' : '평일');
    }
    const day = m.days[d];
    if (day.status === 'unknown') return;
    if (day.status === '24h' || day.status === 'closed') return rows.push({ ...base(weekday), status: day.status });
    open(weekday, day.intervals, day.lastAdmission, `${DAY_LABEL[d]}요일`);
  });
  return { rows, errors: [...new Set(errors)] };
}

/** DB 행 → 모델(가장 단순한 모드를 고릅니다). */
export function rowsToHoursModel(all: HoursRow[], scope: HoursScope): HoursModel {
  const rows = all.filter((r) => r.scope === scope);
  const m = emptyHoursModel();
  if (!rows.length) return m;
  for (const [i, d] of DAYS.entries()) {
    const dr = rows.filter((r) => r.weekday === i + 1).sort((a, b) => a.seq - b.seq);
    if (!dr.length) continue;
    const st = dr[0].status;
    m.days[d] =
      st === 'open'
        ? { status: 'open', intervals: dr.map((r) => ({ open: hhmm(r.opens_at), close: hhmm(r.closes_at) })), lastAdmission: hhmm(dr.find((r) => r.last_admission)?.last_admission) || null }
        : { status: st, intervals: [{ open: '', close: '' }], lastAdmission: null };
  }
  const days = DAYS.map((d) => m.days[d]);
  if (days.every((d) => d.status === '24h')) return { ...m, mode: '24h' };
  const sig = (d: DayModel) => (d.status === 'open' && d.intervals.length === 1 ? `${d.intervals[0].open}|${d.intervals[0].close}|${d.lastAdmission ?? ''}` : null);
  const openDays = DAYS.filter((d) => m.days[d].status !== 'closed');
  const closed = DAYS.filter((d) => m.days[d].status === 'closed');
  const allKnown = days.every((d) => d.status === 'open' || d.status === 'closed');
  if (allKnown && openDays.length) {
    const weekdays = openDays.filter((d) => d !== 'sat' && d !== 'sun');
    const weekends = openDays.filter((d) => d === 'sat' || d === 'sun');
    const sigs = new Set(openDays.map((d) => sig(m.days[d])));
    if (!sigs.has(null) && sigs.size === 1) {
      const f = m.days[openDays[0]];
      return { ...m, mode: 'daily', open: f.intervals[0].open, close: f.intervals[0].close, lastAdmission: f.lastAdmission, closedWeekdays: closed };
    }
    const wSig = new Set(weekdays.map((d) => sig(m.days[d])));
    const eSig = new Set(weekends.map((d) => sig(m.days[d])));
    if (weekdays.length && weekends.length && !wSig.has(null) && !eSig.has(null) && wSig.size === 1 && eSig.size === 1) {
      const w = m.days[weekdays[0]];
      const e = m.days[weekends[0]];
      return {
        ...m,
        mode: 'weekday_weekend',
        open: w.intervals[0].open,
        close: w.intervals[0].close,
        lastAdmission: w.lastAdmission,
        weekend: { open: e.intervals[0].open, close: e.intervals[0].close, lastAdmission: e.lastAdmission },
        closedWeekdays: closed,
      };
    }
  }
  return { ...m, mode: 'weekly' };
}

// ── 이용 요금 ─────────────────────────────────────────────────────────────
export type PriceUnit = 'person' | 'room' | 'hour' | 'session' | 'item' | 'other';
export const PRICE_UNIT_LABEL: Record<PriceUnit, string> = { person: '1인', room: '1실', hour: '1시간', session: '1회', item: '1개', other: '기타' };
export interface PriceRow {
  id?: string;
  name: string;
  amount: number | null;
  min_amount: number | null;
  max_amount: number | null;
  unit: PriceUnit;
  condition: string | null;
  usage_time: string | null;
  is_representative: boolean;
  notes: string | null;
  verified_at: string | null;
  sort_order?: number;
}
export const PRICE_PRESETS: { name: string; unit: PriceUnit; condition?: string }[] = [
  { name: '기본 목욕료', unit: 'person', condition: '성인' },
  { name: '목욕 + 찜질방', unit: 'person' },
  { name: '주말 이용료', unit: 'person', condition: '주말' },
  { name: '야간 이용료', unit: 'person', condition: '야간' },
  { name: '프라이빗 이용료', unit: 'room' },
  { name: '시간 초과 요금', unit: 'hour' },
  { name: '찜질복 대여', unit: 'item' },
  { name: '수건 추가', unit: 'item' },
  { name: '세신', unit: 'session' },
  { name: '마사지', unit: 'session' },
];

export type PriceBand = 1 | 2 | 3 | 4 | 5;
export const PRICE_BANDS: { band: PriceBand; label: string; short: string }[] = [
  { band: 1, label: '1만원 이하', short: '1만원 이하' },
  { band: 2, label: '1만원 초과~2만원 이하', short: '1~2만원' },
  { band: 3, label: '2만원 초과~3만원 이하', short: '2~3만원' },
  { band: 4, label: '3만원 초과~5만원 이하', short: '3~5만원' },
  { band: 5, label: '5만원 초과', short: '5만원 초과' },
];
export function priceBandOf(v: number | null): PriceBand | null {
  if (v == null) return null;
  return v <= 10000 ? 1 : v <= 20000 ? 2 : v <= 30000 ? 3 : v <= 50000 ? 4 : 5;
}
/** 대표 요금 → 1인 기준 금액(가격대·정렬용). 객실·시간 단위는 null. */
export function bathPriceOf(rep: Pick<PriceRow, 'unit' | 'amount' | 'min_amount'> | null | undefined): number | null {
  if (!rep || rep.unit !== 'person') return null;
  return rep.amount ?? rep.min_amount ?? null;
}

export const won = (n: number) => `${n.toLocaleString('ko-KR')}원`;
/** "12,000원", "12,000~15,000원", "15,000원부터", 미확인이면 null */
export function amountText(r: { amount: number | null; min_amount: number | null; max_amount: number | null }): string | null {
  if (r.amount != null) return r.amount === 0 ? '무료' : won(r.amount);
  if (r.min_amount != null && r.max_amount != null) return r.min_amount === r.max_amount ? won(r.min_amount) : `${r.min_amount.toLocaleString('ko-KR')}~${won(r.max_amount)}`;
  if (r.min_amount != null) return `${won(r.min_amount)}부터`;
  if (r.max_amount != null) return `최대 ${won(r.max_amount)}`;
  return null;
}
/** 카드·상단 표시용 대표 가격 문자열("12,000원", "80,000원 / 1실", "50,000원 / 2시간") */
export function repPriceText(d: Pick<PlaceDirectoryExtras, 'rep_price_amount' | 'rep_price_min' | 'rep_price_max' | 'rep_price_unit' | 'rep_price_usage_time'>): string | null {
  const t = amountText({ amount: d.rep_price_amount, min_amount: d.rep_price_min, max_amount: d.rep_price_max });
  if (!t) return null;
  if (!d.rep_price_unit || d.rep_price_unit === 'person') return d.rep_price_usage_time ? `${t} / ${d.rep_price_usage_time}` : t;
  return `${t} / ${d.rep_price_usage_time ?? PRICE_UNIT_LABEL[d.rep_price_unit]}`;
}

// ── 먹거리 ────────────────────────────────────────────────────────────────
export type MenuCategory = 'meal' | 'bunsik' | 'snack' | 'drink' | 'other';
export const MENU_CATEGORIES: [MenuCategory, string][] = [
  ['meal', '식사'],
  ['bunsik', '분식'],
  ['snack', '간식'],
  ['drink', '음료'],
  ['other', '기타'],
];
export const MENU_CATEGORY_LABEL = Object.fromEntries(MENU_CATEGORIES) as Record<MenuCategory, string>;
export type VendorType = 'restaurant' | 'snack_bar' | 'other';
export const VENDOR_LABEL: Record<VendorType, string> = { restaurant: '식당', snack_bar: '매점', other: '기타' };
export type MenuAvailability = 'on_sale' | 'ended' | 'unknown';
export const AVAILABILITY_LABEL: Record<MenuAvailability, string> = { on_sale: '판매 중', ended: '판매 종료', unknown: '미확인' };
export interface MenuRow {
  id?: string;
  category: MenuCategory;
  name: string;
  amount: number | null;
  min_amount: number | null;
  max_amount: number | null;
  unit_label: string | null;
  vendor_type: VendorType | null;
  sale_hours: string | null;
  availability: MenuAvailability;
  notes: string | null;
  verified_at: string | null;
  sort_order?: number;
}

export interface PlaceInfo {
  hours: HoursRow[];
  prices: PriceRow[];
  menus: MenuRow[];
}

/** 먹거리 탭 상태 */
export type FoodState = 'menus' | 'vendor_no_menu' | 'no_vendor' | 'unknown';
export function foodState(s: Pick<PlaceInfoColumns, 'restaurant' | 'snack_bar'>, menus: MenuRow[]): FoodState {
  if (menus.some((m) => m.availability !== 'ended')) return 'menus';
  if (s.restaurant === 'yes' || s.snack_bar === 'yes') return 'vendor_no_menu';
  if (s.restaurant === 'no' && s.snack_bar === 'no') return 'no_vendor';
  return 'unknown';
}

// ── 관리자 저장 payload (admin_save_place_info) ──────────────────────────
export interface BasicPatch {
  name?: string;
  phone?: string | null;
  website?: string | null;
  instagram_url?: string | null;
  reservation_policy?: ReservationPolicy;
  operating_status?: OperatingLike;
  information_notes?: string | null;
  information_source?: string | null;
  hours_notes?: string | null;
  closure_rules?: string[];
  last_verified_at?: string | null;
  address?: string | null;
  parcel_address?: string | null;
  detail_address?: string | null;
  region?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  location_source?: 'address_api' | 'map_pick' | null;
}
export interface PlaceInfoPayload {
  basic?: BasicPatch;
  status?: Partial<Record<StatusKey, Tri>>;
  hours?: { scopes: HoursScope[]; rows: HoursRow[] };
  prices?: { mode: 'merge' | 'replace'; items: PriceRow[] };
  menus?: { mode: 'merge' | 'replace'; items: MenuRow[] };
}
export interface SaveResult {
  prices: { inserted: number; updated: number; deleted: number };
  menus: { inserted: number; updated: number; deleted: number };
  hours: number;
  /** 변경 기록 ID(바뀐 것이 없으면 null) */
  revision_id?: string | null;
}

/** 저장 직전·직후 상태(서버 place_info_snapshot과 같은 모양) */
export interface PlaceSnapshot {
  columns: Record<string, unknown>;
  hours: HoursRow[];
  prices: PriceRow[];
  menus: MenuRow[];
}
export type RevisionSection = 'columns' | 'hours' | 'prices' | 'menus';
export const REVISION_SECTION_LABEL: Record<RevisionSection, string> = { columns: '기본 정보·시설', hours: '운영시간', prices: '이용 요금', menus: '먹거리' };
/** 장소 정보 변경 기록(관리자만 조회) */
export interface PlaceRevision {
  id: string;
  kind: 'edit' | 'revert';
  created_at: string;
  editor_id: string | null;
  editor_name: string | null;
  editor_username: string | null;
  editor_is_admin: boolean;
  sections: RevisionSection[];
  before: PlaceSnapshot;
  after: PlaceSnapshot;
  reverts_revision_id: string | null;
  reverted_at: string | null;
}

const priceKey = (p: Pick<PriceRow, 'name' | 'condition' | 'unit'>) => `${normalizeName(p.name)}|${(p.condition ?? '').trim()}|${p.unit}`;
const menuKey = (m: Pick<MenuRow, 'name' | 'unit_label'>) => `${normalizeName(m.name)}|${(m.unit_label ?? '').trim()}`;

/**
 * 서버와 같은 merge/replace 규칙으로 저장 후 목록을 계산합니다(미리보기·로컬 모드 공용).
 * 반환: 결과 목록과 추가·수정·삭제 수
 */
export function mergeList<T extends PriceRow | MenuRow>(current: T[], items: T[], mode: 'merge' | 'replace', key: (x: T) => string, newId: () => string, defaults: Partial<T>, rep?: boolean): { list: T[]; inserted: number; updated: number; deleted: number; changes: { kind: 'add' | 'update' | 'delete'; before?: T; after?: T }[] } {
  let list = current.map((x) => ({ ...x }));
  const keep = new Set<string>();
  let inserted = 0;
  let updated = 0;
  const changes: { kind: 'add' | 'update' | 'delete'; before?: T; after?: T }[] = [];
  if (rep && items.some((i) => (i as PriceRow).is_representative)) list = list.map((x) => ({ ...x, is_representative: false }));
  let ord = Math.max(0, ...list.map((x) => x.sort_order ?? 0));
  for (const it of items) {
    const found = it.id ? list.find((x) => x.id === it.id) : list.find((x) => key(x) === key(it));
    if (it.id && !found) throw new Error(`다른 장소의 항목이거나 없는 항목입니다: ${it.id}`);
    ord++;
    if (found) {
      const before = current.find((x) => x.id === found.id);
      // 서버와 같게: 없는 키는 유지, 금액 세 값은 한 묶음
      const given = Object.fromEntries(Object.entries(it).filter(([, v]) => v !== undefined)) as Partial<T>;
      const moneyGiven = ['amount', 'min_amount', 'max_amount'].some((k) => k in given);
      Object.assign(found, given, moneyGiven ? { amount: it.amount ?? null, min_amount: it.min_amount ?? null, max_amount: it.max_amount ?? null } : {}, { id: found.id, sort_order: it.sort_order ?? found.sort_order, verified_at: it.verified_at ?? found.verified_at });
      updated++;
      keep.add(found.id!);
      if (before && JSON.stringify(stripMeta(before)) !== JSON.stringify(stripMeta(found))) changes.push({ kind: 'update', before, after: { ...found } });
    } else {
      const row = { ...defaults, ...Object.fromEntries(Object.entries(it).filter(([, v]) => v !== undefined)), id: newId(), sort_order: it.sort_order ?? ord } as T;
      list.push(row);
      inserted++;
      keep.add(row.id!);
      changes.push({ kind: 'add', after: row });
    }
  }
  let deleted = 0;
  if (mode === 'replace') {
    for (const x of list.filter((x) => !keep.has(x.id!))) changes.push({ kind: 'delete', before: x });
    deleted = list.filter((x) => !keep.has(x.id!)).length;
    list = list.filter((x) => keep.has(x.id!));
  }
  return { list: list.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)), inserted, updated, deleted, changes };
}
function stripMeta(x: object) {
  const { sort_order: _s, ...rest } = x as Record<string, unknown>;
  void _s;
  return rest;
}
const MONEY_NULL = { amount: null, min_amount: null, max_amount: null, notes: null, verified_at: null };
export const mergePrices = (current: PriceRow[], items: PriceRow[], mode: 'merge' | 'replace', newId: () => string) =>
  mergeList(current, items, mode, priceKey, newId, { ...MONEY_NULL, unit: 'person', condition: null, usage_time: null, is_representative: false }, true);
export const mergeMenus = (current: MenuRow[], items: MenuRow[], mode: 'merge' | 'replace', newId: () => string) =>
  mergeList(current, items, mode, menuKey, newId, { ...MONEY_NULL, unit_label: null, vendor_type: null, sale_hours: null, availability: 'on_sale' });

/** payload 값 검사(서버 제약과 같은 규칙). 오류 메시지 목록을 돌려줍니다. */
export function validatePayload(p: PlaceInfoPayload): string[] {
  const e: string[] = [];
  const b = p.basic;
  if (b) {
    if ('name' in b && !b.name?.trim()) e.push('장소명은 비울 수 없습니다.');
    if (b.closure_rules?.some((r) => !isClosureRule(r))) e.push('월 단위 휴무 규칙 형식을 확인해 주세요(예: 2-tue).');
    if (b.last_verified_at && !isValidISODate(b.last_verified_at)) e.push('정보 확인일은 YYYY-MM-DD 형식입니다.');
    for (const k of ['website', 'instagram_url'] as const) if (b[k] && !/^https?:\/\/\S+$/.test(b[k]!)) e.push(`${k === 'website' ? '홈페이지' : '인스타그램'} 주소는 http(s)://로 시작해야 합니다.`);
    if (b.reservation_policy && !(b.reservation_policy in RESERVATION_LABEL)) e.push('예약 여부 값을 확인해 주세요.');
  }
  if (p.status) for (const [k, v] of Object.entries(p.status)) {
    if (!(k in STATUS_LABEL)) e.push(`알 수 없는 시설 항목: ${k}`);
    else if (!(v in TRI_LABEL)) e.push(`${STATUS_LABEL[k as StatusKey]}: 있음/없음/미확인 중 하나여야 합니다.`);
  }
  const money = (n: number | null, where: string, max: number) => {
    if (n != null && (!Number.isInteger(n) || n < 0 || n > max)) e.push(`${where}: 금액은 0 이상의 정수(원)입니다.`);
  };
  p.prices?.items.forEach((x, i) => {
    const where = `요금 ${i + 1}(${x.name || '이름 없음'})`;
    if (!x.name?.trim()) e.push(`요금 ${i + 1}: 요금명을 입력해 주세요.`);
    if ((x.name ?? '').length > 40) e.push(`${where}: 요금명은 40자 이내입니다.`);
    money(x.amount, where, 10_000_000);
    money(x.min_amount, where, 10_000_000);
    money(x.max_amount, where, 10_000_000);
    if (x.amount != null && (x.min_amount != null || x.max_amount != null)) e.push(`${where}: 단일 금액과 범위 금액 중 하나만 입력합니다.`);
    if (x.min_amount != null && x.max_amount != null && x.min_amount > x.max_amount) e.push(`${where}: 최소 금액이 최대 금액보다 큽니다.`);
    if (x.unit !== undefined && !(x.unit in PRICE_UNIT_LABEL)) e.push(`${where}: 이용 단위를 확인해 주세요.`);
    if (x.verified_at && !isValidISODate(x.verified_at)) e.push(`${where}: 확인일 형식을 확인해 주세요.`);
  });
  if ((p.prices?.items.filter((x) => x.is_representative).length ?? 0) > 1) e.push('대표 요금은 하나만 지정할 수 있습니다.');
  p.menus?.items.forEach((x, i) => {
    const where = `메뉴 ${i + 1}(${x.name || '이름 없음'})`;
    if (!x.name?.trim()) e.push(`메뉴 ${i + 1}: 메뉴명을 입력해 주세요.`);
    if ((x.name ?? '').length > 40) e.push(`${where}: 메뉴명은 40자 이내입니다.`);
    if (!(x.category in MENU_CATEGORY_LABEL)) e.push(`${where}: 카테고리를 확인해 주세요.`);
    money(x.amount, where, 1_000_000);
    money(x.min_amount, where, 1_000_000);
    money(x.max_amount, where, 1_000_000);
    if (x.amount != null && (x.min_amount != null || x.max_amount != null)) e.push(`${where}: 단일 금액과 범위 금액 중 하나만 입력합니다.`);
    if (x.min_amount != null && x.max_amount != null && x.min_amount > x.max_amount) e.push(`${where}: 최소 금액이 최대 금액보다 큽니다.`);
    if (x.vendor_type && !(x.vendor_type in VENDOR_LABEL)) e.push(`${where}: 판매처를 확인해 주세요.`);
    if (x.availability !== undefined && !(x.availability in AVAILABILITY_LABEL)) e.push(`${where}: 판매 상태를 확인해 주세요.`);
  });
  const dupe = (keys: string[], what: string) => {
    const seen = new Set<string>();
    for (const k of keys) {
      if (seen.has(k)) e.push(`같은 ${what}이 두 번 입력되었습니다.`);
      seen.add(k);
    }
  };
  if (p.prices) dupe(p.prices.items.filter((x) => !x.id).map(priceKey), '이름·조건·단위의 요금');
  if (p.menus) dupe(p.menus.items.filter((x) => !x.id).map(menuKey), '이름·판매 단위의 메뉴');
  p.hours?.rows.forEach((r) => {
    if (r.status === 'open' && (!isTime(r.opens_at) || !isTime(r.closes_at))) e.push(`${SCOPE_LABEL[r.scope]} ${DAY_LABEL[DAYS[r.weekday - 1]]}요일: 시간 형식을 확인해 주세요.`);
    if (r.last_admission && !isTime(r.last_admission)) e.push(`${SCOPE_LABEL[r.scope]}: 마지막 입장 시간 형식을 확인해 주세요.`);
  });
  return [...new Set(e)];
}

/** 식당·매점 메뉴가 있는데 해당 시설이 '없음'인 경우 등 관리자 확인이 필요한 모순 */
export function consistencyWarnings(status: Partial<Record<StatusKey, Tri>>, menus: MenuRow[], prices: PriceRow[]): string[] {
  const w: string[] = [];
  const live = menus.filter((m) => m.availability !== 'ended');
  if (status.restaurant === 'no' && live.some((m) => m.vendor_type === 'restaurant')) w.push('식당 판매 메뉴가 있는데 식당이 ‘없음’으로 설정되어 있습니다.');
  if (status.snack_bar === 'no' && live.some((m) => m.vendor_type === 'snack_bar')) w.push('매점 판매 메뉴가 있는데 매점이 ‘없음’으로 설정되어 있습니다.');
  if (status.body_scrub === 'no' && prices.some((p) => /세신/.test(p.name))) w.push('세신 요금이 있는데 세신이 ‘없음’으로 설정되어 있습니다.');
  if (status.massage === 'no' && prices.some((p) => /마사지/.test(p.name))) w.push('마사지 요금이 있는데 마사지가 ‘없음’으로 설정되어 있습니다.');
  const rep = prices.find((p) => p.is_representative);
  if (prices.length && !rep) w.push('대표 요금이 지정되지 않았습니다. 목록·가격대 검색에 가격이 표시되지 않습니다.');
  if (rep && rep.amount == null && rep.min_amount == null) w.push('대표 요금의 금액이 미확인입니다. 가격대 검색에서 제외됩니다.');
  return w;
}
