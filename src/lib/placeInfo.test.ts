import { describe, expect, it } from 'vitest';
import { amountText, bathPriceOf, consistencyWarnings, emptyHoursModel, foodState, hoursDisplay, hoursModelToRows, is24h, mergePrices, openAt, priceBandOf, repPriceText, rowsToHoursModel, validatePayload, type HoursRow, type PriceRow } from './placeInfo';
import { diffPayload, parsePlaceJson } from './placeJson';
import type { Sauna } from './types';

const KST = (s: string) => new Date(`${s}+09:00`);
const daily = (open: string, close: string, closed: ('mon' | 'wed')[] = [], last: string | null = null) => {
  const m = emptyHoursModel();
  Object.assign(m, { mode: 'daily', open, close, closedWeekdays: closed, lastAdmission: last });
  return hoursModelToRows(m, 'main');
};

describe('운영시간 모델', () => {
  it('매일 동일 + 수요일 휴무 → 7개 행, 되돌리면 같은 모드', () => {
    const { rows, errors } = daily('06:00', '23:00', ['wed'], '22:00');
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(7);
    expect(rows.find((r) => r.weekday === 3)?.status).toBe('closed');
    const m = rowsToHoursModel(rows, 'main');
    expect(m).toMatchObject({ mode: 'daily', open: '06:00', close: '23:00', lastAdmission: '22:00', closedWeekdays: ['wed'] });
  });
  it('평일/주말 구분과 24시간 운영을 감지', () => {
    const m = emptyHoursModel();
    Object.assign(m, { mode: 'weekday_weekend', open: '06:00', close: '22:00', weekend: { open: '05:00', close: '23:00', lastAdmission: null } });
    const { rows } = hoursModelToRows(m, 'main');
    expect(rowsToHoursModel(rows, 'main')).toMatchObject({ mode: 'weekday_weekend', open: '06:00', weekend: { open: '05:00', close: '23:00' } });
    const h = hoursModelToRows({ ...emptyHoursModel(), mode: '24h' }, 'main').rows;
    expect(is24h(h)).toBe(true);
    expect(rowsToHoursModel(h, 'main').mode).toBe('24h');
  });
  it('미확인 모드는 행을 만들지 않고, 같은 개점·종료 시간은 오류', () => {
    expect(hoursModelToRows(emptyHoursModel(), 'main').rows).toEqual([]);
    expect(daily('06:00', '06:00').errors.length).toBeGreaterThan(0);
    expect(daily('6시', '23:00').errors.length).toBeGreaterThan(0);
  });
  it('표시: 매일 같으면 반복 나열하지 않음, 익일 종료 표기', () => {
    const d = hoursDisplay(daily('06:00', '23:00', [], '22:00').rows, 'main', [], KST('2026-12-09T10:00:00'));
    expect(d).toMatchObject({ today: '06:00 – 23:00', uniform: true, lastAdmission: '22:00', closures: null });
    expect(d.groups).toEqual([{ days: '월–일', text: '06:00 – 23:00' }]);
    const n = hoursDisplay(daily('22:00', '02:00', ['mon']).rows, 'main', ['2-tue'], KST('2026-12-09T10:00:00'));
    expect(n.today).toBe('22:00 – 익일 02:00');
    expect(n.closures).toBe('매주 월요일, 매월 둘째 주 화요일');
    expect(n.uniform).toBe(false);
  });
});

describe('영업 판정 (Asia/Seoul, DB와 같은 규칙)', () => {
  const rows = daily('06:00', '23:00', ['wed']).rows;
  it('영업 시간·휴무일·시간대', () => {
    expect(openAt('operating', [], rows, KST('2026-12-07T10:00:00'))).toBe(true);
    expect(openAt('operating', [], rows, KST('2026-12-07T23:00:00'))).toBe(false);
    expect(openAt('operating', [], rows, KST('2026-12-09T10:00:00'))).toBe(false);
    expect(openAt('operating', [], rows, new Date('2026-12-07T01:00:00Z'))).toBe(true);
  });
  it('월 단위 휴무와 운영 상태 우선', () => {
    expect(openAt('operating', ['2-tue'], rows, KST('2026-12-08T10:00:00'))).toBe(false);
    expect(openAt('operating', ['2-tue'], rows, KST('2026-12-15T10:00:00'))).toBe(true);
    expect(openAt('temporarily_closed', [], rows, KST('2026-12-07T10:00:00'))).toBe(false);
    expect(openAt('unknown', [], rows, KST('2026-12-07T10:00:00'))).toBeNull();
  });
  it('자정을 넘는 영업과 미등록 요일', () => {
    const fri: HoursRow[] = [{ scope: 'main', weekday: 5, seq: 1, status: 'open', opens_at: '22:00', closes_at: '02:00', last_admission: null, notes: null }];
    expect(openAt('operating', [], fri, KST('2026-12-11T23:30:00'))).toBe(true);
    expect(openAt('operating', [], fri, KST('2026-12-12T01:30:00'))).toBe(true);
    expect(openAt('operating', [], fri, KST('2026-12-12T02:30:00'))).toBeNull();
    expect(openAt('operating', [], [], KST('2026-12-12T02:30:00'))).toBeNull();
    // 월초: 전날(전달 말일)이 마지막 주 휴무면 전날 구간도 쓰지 않음
    const thu: HoursRow[] = [4, 5].map((weekday) => ({ scope: 'main', weekday, seq: 1, status: 'open', opens_at: '20:00', closes_at: '03:00', last_admission: null, notes: null }));
    expect(openAt('operating', ['L-thu'], thu, KST('2027-01-01T01:00:00'))).toBe(false);
    expect(openAt('operating', [], thu, KST('2027-01-01T01:00:00'))).toBe(true);
  });
});

describe('요금', () => {
  it('대표 가격·가격대·표시', () => {
    expect(bathPriceOf({ unit: 'person', amount: 12000, min_amount: null })).toBe(12000);
    expect(bathPriceOf({ unit: 'room', amount: 80000, min_amount: null })).toBeNull();
    expect(bathPriceOf({ unit: 'person', amount: null, min_amount: 12000 })).toBe(12000);
    expect([10000, 10001, 20000, 30000, 30001, 50000, 50001].map(priceBandOf)).toEqual([1, 2, 2, 3, 4, 4, 5]);
    expect(priceBandOf(null)).toBeNull();
    expect(amountText({ amount: 0, min_amount: null, max_amount: null })).toBe('무료');
    expect(amountText({ amount: null, min_amount: null, max_amount: null })).toBeNull();
    expect(amountText({ amount: null, min_amount: 12000, max_amount: 15000 })).toBe('12,000~15,000원');
    expect(repPriceText({ rep_price_amount: 80000, rep_price_min: null, rep_price_max: null, rep_price_unit: 'room', rep_price_usage_time: null })).toBe('80,000원 / 1실');
    expect(repPriceText({ rep_price_amount: 50000, rep_price_min: null, rep_price_max: null, rep_price_unit: 'room', rep_price_usage_time: '2시간' })).toBe('50,000원 / 2시간');
  });
  it('병합: 같은 이름·조건·단위는 갱신, 반복 저장해도 중복 없음, replace만 삭제', () => {
    let id = 0;
    const nid = () => `p${++id}`;
    const items: PriceRow[] = [
      { name: '기본 목욕료', amount: 12000, min_amount: null, max_amount: null, unit: 'person', condition: '성인', usage_time: null, is_representative: true, notes: null, verified_at: null },
      { name: '세신', amount: 30000, min_amount: null, max_amount: null, unit: 'session', condition: null, usage_time: null, is_representative: false, notes: null, verified_at: null },
    ];
    const a = mergePrices([], items, 'merge', nid);
    expect(a.inserted).toBe(2);
    const b = mergePrices(a.list, items, 'merge', nid);
    expect([b.inserted, b.updated, b.list.length]).toEqual([0, 2, 2]);
    expect(b.changes).toEqual([]);
    const c = mergePrices(b.list, [{ ...items[0], name: '기본목욕료', amount: 13000 }], 'replace', nid);
    expect([c.updated, c.deleted, c.list.length, c.list[0].amount]).toEqual([1, 1, 1, 13000]);
  });
  it('값 검증: 범위·음수·대표 2개', () => {
    const base = { amount: null, min_amount: null, max_amount: null, unit: 'person' as const, condition: null, usage_time: null, is_representative: false, notes: null, verified_at: null };
    expect(validatePayload({ prices: { mode: 'merge', items: [{ ...base, name: 'a', min_amount: 2, max_amount: 1 }] } })).toHaveLength(1);
    expect(validatePayload({ prices: { mode: 'merge', items: [{ ...base, name: 'a', amount: -1 }] } })).toHaveLength(1);
    expect(validatePayload({ prices: { mode: 'merge', items: [{ ...base, name: 'a', is_representative: true }, { ...base, name: 'b', is_representative: true }] } })).toHaveLength(1);
  });
});

describe('먹거리 상태·모순 경고', () => {
  it('식당·매점 상태와 메뉴 유무를 구분', () => {
    expect(foodState({ restaurant: 'unknown', snack_bar: 'unknown' }, [])).toBe('unknown');
    expect(foodState({ restaurant: 'yes', snack_bar: 'unknown' }, [])).toBe('vendor_no_menu');
    expect(foodState({ restaurant: 'no', snack_bar: 'no' }, [])).toBe('no_vendor');
    const ended = { category: 'drink' as const, name: '식혜', amount: 4000, min_amount: null, max_amount: null, unit_label: null, vendor_type: 'restaurant' as const, sale_hours: null, availability: 'ended' as const, notes: null, verified_at: null };
    expect(foodState({ restaurant: 'unknown', snack_bar: 'unknown' }, [ended])).toBe('unknown');
    expect(foodState({ restaurant: 'unknown', snack_bar: 'unknown' }, [{ ...ended, availability: 'on_sale' }])).toBe('menus');
    expect(consistencyWarnings({ restaurant: 'no' }, [{ ...ended, availability: 'on_sale' }], [])).toHaveLength(1);
  });
});

describe('관리자 JSON', () => {
  const target = { id: 'place-1', name: '목욕탕 A', address: '서울 어딘가' };
  const spec = {
    schemaVersion: 1,
    placeId: 'place-1',
    basicInfo: { name: '목욕탕 A', address: null, phone: null, website: null, instagram: null, reservationPolicy: 'unknown', businessStatus: 'unknown', notes: null },
    features: { womenOnly: 'yes', private: 'no', outdoorBath: 'yes', fireKiln: 'unknown' },
    amenities: { restaurant: 'yes', snackBar: 'yes', lounge: 'yes', sleepingRoom: 'unknown', parking: 'unknown', bodyScrub: 'yes', massage: 'unknown' },
    businessHours: { timezone: 'Asia/Seoul', mode: 'daily', open: '06:00', close: '23:00', lastAdmission: '22:00', closedWeekdays: ['wed'], notes: null },
    prices: [
      { name: '기본 목욕료', amount: 12000, currency: 'KRW', unit: 'person', condition: '성인 기준', isRepresentative: true },
      { name: '목욕 + 찜질방', amount: 15000, currency: 'KRW', unit: 'person', isRepresentative: false },
      { name: '세신', amount: 30000, currency: 'KRW', unit: 'session', isRepresentative: false },
    ],
    food: {
      restaurantHours: { open: '10:00', close: '21:00' },
      menus: [
        { category: 'meal', name: '미역국 정식', amount: 9000, vendorType: 'restaurant' },
        { category: 'snack', name: '맥반석 계란', amount: 2000, unitLabel: '2개', vendorType: 'snack_bar' },
        { category: 'drink', name: '식혜', amount: 4000, vendorType: 'snack_bar' },
      ],
    },
    verifiedAt: null,
    source: null,
  };
  it('지시서의 예시 구조를 그대로 받아 payload로 변환(null은 변경 없음)', () => {
    const r = parsePlaceJson(JSON.stringify(spec), target);
    expect(r.errors).toEqual([]);
    expect(r.payload.basic).toEqual({ reservation_policy: 'unknown', operating_status: 'unknown' }); // address/phone null은 유지
    expect(r.payload.status).toMatchObject({ women_only: 'yes', is_private: 'no', outdoor_bath: 'yes', fire_kiln: 'unknown', body_scrub: 'yes' });
    expect(r.payload.hours?.scopes).toEqual(['main', 'restaurant']);
    expect(r.payload.hours?.rows.filter((x) => x.scope === 'main')).toHaveLength(7);
    expect(r.payload.prices?.mode).toBe('merge');
    expect(r.payload.prices?.items).toHaveLength(3);
    expect(r.payload.menus?.items[1]).toMatchObject({ category: 'snack', unit_label: '2개', vendor_type: 'snack_bar' });
  });
  it('부분 JSON: 먹거리만 있으면 다른 구역을 건드리지 않음', () => {
    const r = parsePlaceJson(JSON.stringify({ schemaVersion: 1, food: { menus: [{ category: 'drink', name: '식혜', amount: 4000 }] } }), target);
    expect(r.errors).toEqual([]);
    expect(Object.keys(r.payload)).toEqual(['menus']);
  });
  it('오류: 버전·다른 장소·알 수 없는 키·잘못된 값', () => {
    expect(parsePlaceJson('{', target).errors[0]).toMatch(/JSON 문법/);
    expect(parsePlaceJson(JSON.stringify({ ...spec, schemaVersion: 2 }), target).errors.some((e) => e.includes('schemaVersion'))).toBe(true);
    expect(parsePlaceJson(JSON.stringify({ ...spec, placeId: 'other' }), target).errors.some((e) => e.includes('placeId'))).toBe(true);
    expect(parsePlaceJson(JSON.stringify({ schemaVersion: 1, features: { coldBath: 'yes' } }), target).errors[0]).toMatch(/coldBath/);
    expect(parsePlaceJson(JSON.stringify({ schemaVersion: 1, prices: [{ name: 'x', amount: '12,000원' }] }), target).errors[0]).toMatch(/정수/);
    expect(parsePlaceJson(JSON.stringify({ schemaVersion: 1, features: { outdoorBath: 'maybe' } }), target).errors).toHaveLength(1);
  });
  it('주소 변경은 적용하지 않고 경고, 이름 변경은 경고 후 적용', () => {
    const r = parsePlaceJson(JSON.stringify({ schemaVersion: 1, basicInfo: { name: '목욕탕 B', address: '부산 어딘가' } }), target);
    expect(r.payload.basic).toEqual({ name: '목욕탕 B' });
    expect(r.warnings).toHaveLength(2);
  });
  it('변경 전후 비교: 반복 입력 시 요금 변경 없음', () => {
    const r = parsePlaceJson(JSON.stringify(spec), target);
    const sauna = { id: 'place-1', name: '목욕탕 A', women_only: 'unknown', is_private: 'unknown', outdoor_bath: 'unknown', fire_kiln: 'unknown', restaurant: 'unknown', snack_bar: 'unknown', lounge: 'unknown', sleeping_room: 'unknown', parking: 'unknown', body_scrub: 'unknown', massage: 'unknown', reservation_policy: 'unknown', operating_status: 'operating', closure_rules: [] } as unknown as Sauna & Parameters<typeof diffPayload>[0];
    const first = diffPayload(sauna, { hours: [], prices: [], menus: [] }, r.payload);
    expect(first.rows.filter((x) => x.section === '이용 요금' && x.kind === 'add')).toHaveLength(3);
    const again = diffPayload(sauna, { hours: r.payload.hours!.rows, prices: first.prices, menus: first.menus }, r.payload);
    expect(again.rows.filter((x) => x.section === '이용 요금' || x.section === '먹거리' || x.section === '운영시간')).toEqual([]);
  });
});

describe('변경 기록 비교(revisionDiff)', () => {
  it('열·운영시간·요금·메뉴의 추가·수정·삭제를 구분하고 서버 시간 형식(HH:MM:SS)을 맞춤', async () => {
    const { revisionDiff } = await import('./placeJson');
    const before = {
      columns: { phone: '02-1', outdoor_bath: 'unknown', operating_status: 'operating' },
      hours: [{ id: 'h1', scope: 'main', weekday: 1, seq: 1, status: 'open', opens_at: '06:00:00', closes_at: '22:00:00', last_admission: null, notes: null }],
      prices: [{ id: 'p1', name: '기본 목욕료', amount: 9000, min_amount: null, max_amount: null, unit: 'person', condition: null, usage_time: null, is_representative: true, notes: null, verified_at: null, sort_order: 0 }],
      menus: [{ id: 'm1', category: 'drink', name: '식혜', amount: 3000, min_amount: null, max_amount: null, unit_label: null, vendor_type: null, sale_hours: null, availability: 'on_sale', notes: null, verified_at: null, sort_order: 0 }],
    } as never;
    const after = {
      columns: { phone: '02-2', outdoor_bath: 'yes', operating_status: 'operating' },
      hours: [{ id: 'h2', scope: 'main', weekday: 1, seq: 1, status: 'open', opens_at: '06:00', closes_at: '22:00', last_admission: null, notes: null }],
      prices: [{ ...(before as any).prices[0], amount: 10000 }, { ...(before as any).prices[0], id: 'p2', name: '주말 이용료', is_representative: false }],
      menus: [],
    } as never;
    const rows = revisionDiff(before, after);
    expect(rows.find((r) => r.label === '연락처')).toMatchObject({ before: '02-1', after: '02-2' });
    expect(rows.find((r) => r.label === '노천탕')).toMatchObject({ before: '미확인', after: '있음' });
    expect(rows.some((r) => r.section === '운영시간')).toBe(false); // 같은 시간(형식만 다름)
    expect(rows.filter((r) => r.section === '이용 요금').map((r) => r.kind).sort()).toEqual(['add', 'update']);
    expect(rows.find((r) => r.section === '먹거리')).toMatchObject({ label: '식혜', kind: 'delete', after: '삭제' });
  });
});
