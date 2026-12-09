/**
 * 장소 정보 고도화(20261212000000_place_info.sql) 통합 테스트.
 * 비로그인 · 일반 사용자(등록자 포함) · 관리자를 구분해 공개 조회, 관리자 전용 쓰기, 부분 업데이트,
 * 반복 저장 중복 방지, 대표 가격·가격대, 영업 판정(Asia/Seoul, 익일 종료, 월 단위 휴무)을 검사합니다.
 * 실행: bash tests/db/reset.sh && REQUIRE_DB=1 npm run test:db
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import os from 'node:os';

const DB = process.env.TEST_DB_NAME ?? 'sauna_atlas_test';
const client = new pg.Client({ host: process.env.PGHOST ?? '/var/run/postgresql', database: DB, user: process.env.PGUSER ?? os.userInfo().username });
let available = true;
try {
  await client.connect();
} catch (e) {
  available = false;
  if (process.env.REQUIRE_DB) throw e;
}

type Row = Record<string, any>;
const USER = '00000000-0000-4000-9100-000000000001';
const ADMIN = '00000000-0000-4000-9100-0000000000ad';

async function as<T = Row>(uid: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  await client.query('begin');
  try {
    await client.query(`set local role ${uid ? 'authenticated' : 'anon'}`);
    await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid ?? '']);
    const res = await client.query(sql, params);
    await client.query('commit');
    return res.rows as T[];
  } catch (e) {
    await client.query('rollback');
    throw e;
  }
}
const denied = (p: Promise<unknown>) => expect(p).rejects.toThrow();
const save = (uid: string | null, sauna: string, payload: unknown) =>
  as(uid, `select public.admin_save_place_info($1, $2::jsonb) as r`, [sauna, JSON.stringify(payload)]).then((r) => r[0].r);
const dir = (uid: string | null, id: string) => as(uid, `select * from public.sauna_directory where id = $1`, [id]).then((r) => r[0]);
const openAt = (id: string, at: string) => client.query(`select public.sauna_open_at($1, $2::timestamptz) as o`, [id, at]).then((r) => r.rows[0].o as boolean | null);

let S = ''; // 관리자가 정보를 채우는 장소
let OWN = ''; // 일반 사용자가 등록한 장소
let HIDDEN = '';

beforeAll(async () => {
  if (!available) return;
  await client.query(`delete from auth.users where id = any($1)`, [[USER, ADMIN]]);
  await client.query(`delete from public.saunas where name like '정보테스트%'`);
  await client.query(`insert into auth.users (id, email) values ($1, 'p1@example.com'), ($2, 'padmin@example.com')`, [USER, ADMIN]);
  await client.query(`insert into public.app_admins (user_id) values ($1)`, [ADMIN]);
  const s = await client.query(
    `insert into public.saunas (name, category, address, latitude, longitude, location_status, opening_hours, admission_fee)
     values ('정보테스트 온천', 'hot_spring', '서울특별시 중구 테스트로 1', 37.5, 127.0, 'confirmed', '06:00~22:00', '9,000원'),
            ('정보테스트 숨김', 'sauna', null, null, null, 'unverified', null, null) returning id`,
  );
  [S, HIDDEN] = s.rows.map((r) => r.id);
  await client.query(`update public.saunas set visibility = 'hidden' where id = $1`, [HIDDEN]);
  await client.query(`insert into public.sauna_prices (sauna_id, name, amount) values ($1, '숨김 요금', 1000)`, [HIDDEN]);
});

afterAll(async () => {
  if (!available) return;
  await client.query(`delete from public.saunas where name like '정보테스트%'`);
  await client.query(`delete from auth.users where id = any($1)`, [[USER, ADMIN]]);
  await client.end();
});

describe.skipIf(!available)('database: 장소 정보 고도화', () => {
  it('기존 장소의 새 속성은 모두 미확인, 기존 값은 보존', async () => {
    const row = await dir(null, S);
    for (const k of ['women_only', 'is_private', 'outdoor_bath', 'fire_kiln', 'restaurant', 'snack_bar', 'lounge', 'sleeping_room', 'parking', 'body_scrub', 'massage', 'reservation_policy'])
      expect(row[k]).toBe('unknown');
    expect(row.category).toBe('hot_spring'); // 대표 유형 유지(노천탕으로 추론하지 않음)
    expect(row.opening_hours).toBe('06:00~22:00');
    expect(row.admission_fee).toBe('9,000원');
    expect(row.bath_price).toBeNull();
    expect(row.open_now).toBeNull(); // 운영시간 미등록 → 판단 불가
    expect(row.is_24h).toBe(false);
  });

  it('일반 사용자·비로그인은 관리자 저장 RPC와 정보 표에 쓸 수 없음', async () => {
    await denied(save(USER, S, { status: { outdoor_bath: 'yes' } }));
    await denied(save(null, S, { status: { outdoor_bath: 'yes' } }));
    await denied(as(USER, `insert into public.sauna_prices (sauna_id, name, amount) values ($1, '위조', 1)`, [S]));
    await denied(as(USER, `insert into public.sauna_menus (sauna_id, category, name) values ($1, 'drink', '위조')`, [S]));
    await denied(as(USER, `insert into public.sauna_hours (sauna_id, weekday, status) values ($1, 1, '24h')`, [S]));
    await denied(as(null, `insert into public.sauna_prices (sauna_id, name, amount) values ($1, '위조', 1)`, [S]));
    expect(await as(USER, `update public.sauna_prices set amount = 1 where sauna_id = $1 returning id`, [HIDDEN])).toHaveLength(0);
  });

  it('등록자도 공식 정보 열은 바꿀 수 없음(이름 등 기존 등록자 권한은 유지)', async () => {
    // 새 구조화 열은 등록 시에도 지정할 수 없음(열 권한 없음)
    await denied(as(USER, `insert into public.saunas (name, created_by, women_only) values ('정보테스트 위조', auth.uid(), 'yes')`));
    const r = await as(USER, `insert into public.saunas (name, created_by, phone) values ('정보테스트 등록', auth.uid(), '02-000-0000') returning id, phone, women_only, reservation_policy`);
    OWN = r[0].id;
    expect(r[0]).toMatchObject({ phone: '02-000-0000', women_only: 'unknown', reservation_policy: 'unknown' });
    await denied(as(USER, `update public.saunas set women_only = 'yes' where id = $1`, [OWN]));
    await denied(as(USER, `update public.saunas set phone = '010' where id = $1`, [OWN]));
    await denied(as(USER, `update public.saunas set operating_status = 'closed' where id = $1`, [OWN]));
    expect(await as(USER, `update public.saunas set name = '정보테스트 등록2' where id = $1 returning name`, [OWN])).toEqual([{ name: '정보테스트 등록2' }]);
  });

  it('비공개 장소의 요금은 공개 조회되지 않음', async () => {
    expect(await as(null, `select * from public.sauna_prices where sauna_id = $1`, [HIDDEN])).toHaveLength(0);
    expect(await as(USER, `select * from public.sauna_prices where sauna_id = $1`, [HIDDEN])).toHaveLength(1 - 1);
    expect(await as(ADMIN, `select * from public.sauna_prices where sauna_id = $1`, [HIDDEN])).toHaveLength(1);
  });

  it('관리자 저장: 시설·기본 정보 부분 업데이트는 다른 값을 지우지 않음', async () => {
    await save(ADMIN, S, { status: { outdoor_bath: 'yes', fire_kiln: 'yes', restaurant: 'yes' }, basic: { phone: '02-123-4567', reservation_policy: 'none' } });
    const a = await dir(null, S);
    expect(a).toMatchObject({ outdoor_bath: 'yes', fire_kiln: 'yes', restaurant: 'yes', women_only: 'unknown', phone: '02-123-4567', reservation_policy: 'none' });
    expect(a.address).toBe('서울특별시 중구 테스트로 1');
    expect(a.latitude).toBe(37.5);
    // 먹거리만 입력해도 주소·요금·시설이 남아 있음
    await save(ADMIN, S, { menus: { items: [{ category: 'snack', name: '맥반석 계란', amount: 2000, unit_label: '2개', vendor_type: 'snack_bar' }] } });
    const b = await dir(null, S);
    expect(b).toMatchObject({ outdoor_bath: 'yes', phone: '02-123-4567', address: '서울특별시 중구 테스트로 1' });
  });

  it('요금: 대표 가격·가격대, 같은 JSON 반복 저장 시 중복 없음, replace만 삭제', async () => {
    const prices = {
      prices: {
        items: [
          { name: '기본 목욕료', amount: 12000, unit: 'person', condition: '성인', is_representative: true },
          { name: '목욕 + 찜질방', amount: 15000, unit: 'person' },
          { name: '세신', amount: 30000, unit: 'session' },
        ],
      },
    };
    const r1 = await save(ADMIN, S, prices);
    expect(r1.prices).toEqual({ inserted: 3, updated: 0, deleted: 0 });
    const r2 = await save(ADMIN, S, prices);
    expect(r2.prices).toEqual({ inserted: 0, updated: 3, deleted: 0 });
    // 공백만 다른 이름도 같은 항목으로 봄
    await save(ADMIN, S, { prices: { items: [{ name: '목욕+찜질방', amount: 16000, unit: 'person' }] } });
    const rows = await as(null, `select name, amount, is_representative from public.sauna_prices where sauna_id = $1 order by sort_order`, [S]);
    expect(rows).toHaveLength(3);
    expect(rows.find((x) => x.name === '목욕+찜질방')?.amount).toBe(16000);
    let d = await dir(null, S);
    expect(d).toMatchObject({ rep_price_name: '기본 목욕료', bath_price: 12000, price_band: 2, rep_price_unit: 'person' });
    // 대표 요금 변경 → 이전 대표 해제
    await save(ADMIN, S, { prices: { items: [{ name: '목욕+찜질방', amount: 16000, unit: 'person', is_representative: true }] } });
    expect((await as(null, `select count(*)::int c from public.sauna_prices where sauna_id = $1 and is_representative`, [S]))[0].c).toBe(1);
    d = await dir(null, S);
    expect(d.bath_price).toBe(16000);
    // replace: 목록에 없는 항목 삭제
    const r3 = await save(ADMIN, S, { prices: { mode: 'replace', items: [{ name: '기본 목욕료', amount: 12000, unit: 'person', condition: '성인', is_representative: true }] } });
    expect(r3.prices.deleted).toBe(2);
    d = await dir(null, S);
    expect(d).toMatchObject({ bath_price: 12000, price_band: 2 });
  });

  it('요금: 미확인(NULL)과 무료(0) 구분, 범위 검증, 객실 단위는 1인 가격대에서 제외', async () => {
    await denied(save(ADMIN, S, { prices: { items: [{ name: '잘못된 범위', min_amount: 20000, max_amount: 10000 }] } }));
    await denied(save(ADMIN, S, { prices: { items: [{ name: '음수', amount: -1 }] } }));
    await denied(save(ADMIN, S, { prices: { items: [{ name: '단위', amount: 1, unit: 'pyeong' }] } }));
    await save(ADMIN, OWN, { prices: { items: [{ name: '프라이빗룸', amount: 80000, unit: 'room', usage_time: '2시간', is_representative: true }] } });
    let d = await dir(null, OWN);
    expect(d).toMatchObject({ rep_price_amount: 80000, rep_price_unit: 'room', rep_price_usage_time: '2시간', bath_price: null, price_band: null });
    await save(ADMIN, OWN, { prices: { mode: 'replace', items: [{ name: '기본 목욕료', amount: null, unit: 'person', is_representative: true }] } });
    d = await dir(null, OWN);
    expect(d.bath_price).toBeNull(); // 가격 미확인 → 무료로 취급하지 않음
    await save(ADMIN, OWN, { prices: { mode: 'replace', items: [{ name: '기본 목욕료', amount: 0, unit: 'person', is_representative: true }] } });
    d = await dir(null, OWN);
    expect(d).toMatchObject({ bath_price: 0, price_band: 1 });
    await save(ADMIN, OWN, { prices: { mode: 'replace', items: [{ name: '기본 목욕료', min_amount: 12000, max_amount: 25000, unit: 'person', is_representative: true }] } });
    d = await dir(null, OWN);
    expect(d).toMatchObject({ bath_price: 12000, price_band: 2, rep_price_min: 12000, rep_price_max: 25000 });
  });

  it('메뉴: 반복 저장 중복 없음, 판매 종료 상태 보존, replace 삭제', async () => {
    const menus = { menus: { items: [{ category: 'drink', name: '식혜', amount: 4000, vendor_type: 'snack_bar' }, { category: 'bunsik', name: '라면', amount: 5000 }] } };
    await save(ADMIN, S, menus);
    await save(ADMIN, S, menus);
    expect((await as(null, `select count(*)::int c from public.sauna_menus where sauna_id = $1`, [S]))[0].c).toBe(3);
    await save(ADMIN, S, { menus: { items: [{ category: 'bunsik', name: '라면', amount: 5000, availability: 'ended' }] } });
    expect((await as(null, `select availability from public.sauna_menus where sauna_id = $1 and name = '라면'`, [S]))[0].availability).toBe('ended');
    await denied(save(ADMIN, S, { menus: { items: [{ category: 'dessert', name: '빙수' }] } }));
    // 항목 안에서 없는 키는 유지: 판매처만 보낸 식혜의 가격은 그대로
    await save(ADMIN, S, { menus: { items: [{ category: 'drink', name: '식혜', vendor_type: 'restaurant' }] } });
    expect((await as(null, `select amount, vendor_type from public.sauna_menus where sauna_id = $1 and name = '식혜'`, [S]))[0]).toEqual({ amount: 4000, vendor_type: 'restaurant' });
    const r = await save(ADMIN, S, { menus: { mode: 'replace', items: [{ category: 'drink', name: '식혜', amount: 4000, vendor_type: 'snack_bar' }] } });
    expect(r.menus.deleted).toBe(2);
  });

  it('알 수 없는 항목·잘못된 상태는 거부하고 아무것도 저장하지 않음', async () => {
    await denied(save(ADMIN, S, { status: { cold_bath: 'yes' } }));
    await denied(save(ADMIN, S, { status: { outdoor_bath: 'maybe' } }));
    await denied(save(ADMIN, S, { basic: { name: '  ' } }));
    await denied(save(ADMIN, S, { extra: {} }));
    // 한 구역이라도 실패하면 앞 구역도 롤백
    await denied(save(ADMIN, S, { basic: { phone: '999' }, prices: { items: [{ name: 'x', min_amount: 2, max_amount: 1 }] } }));
    expect((await dir(null, S)).phone).toBe('02-123-4567');
    await denied(save(ADMIN, S, { basic: { closure_rules: ['6-mon'] } }));
    await denied(save(ADMIN, S, { hours: { scopes: ['main'], rows: [{ weekday: 1, status: 'open', opens_at: '06:00' }] } }));
  });

  it('영업 판정: 매일 동일 + 수요일 휴무 + 마지막 입장, 익일 종료, 월 단위 휴무, 임시휴업 우선', async () => {
    const rows = [1, 2, 4, 5, 6, 7].map((weekday) => ({ scope: 'main', weekday, status: 'open', opens_at: '06:00', closes_at: '23:00', last_admission: '22:00' }));
    rows.push({ scope: 'main', weekday: 3, status: 'closed' } as never);
    await save(ADMIN, S, { hours: { scopes: ['main'], rows } });
    // 2026-12-07 월, 12-08 화, 12-09 수
    expect(await openAt(S, '2026-12-07 10:00+09')).toBe(true);
    expect(await openAt(S, '2026-12-07 05:59+09')).toBe(false);
    expect(await openAt(S, '2026-12-07 23:00+09')).toBe(false);
    expect(await openAt(S, '2026-12-09 10:00+09')).toBe(false); // 정기휴무
    expect(await openAt(S, '2026-12-07 01:00+00')).toBe(true); // UTC 01:00 = KST 10:00
    // 월 단위 휴무: 둘째 주 화요일(2026-12-08)
    await save(ADMIN, S, { basic: { closure_rules: ['2-tue'] } });
    expect(await openAt(S, '2026-12-08 10:00+09')).toBe(false);
    expect(await openAt(S, '2026-12-15 10:00+09')).toBe(true);
    // 익일 종료: 금 22:00~02:00
    await save(ADMIN, OWN, { hours: { scopes: ['main'], rows: [{ weekday: 5, status: 'open', opens_at: '22:00', closes_at: '02:00' }] } });
    expect((await as(null, `select closes_next_day from public.sauna_hours where sauna_id = $1`, [OWN]))[0].closes_next_day).toBe(true);
    expect(await openAt(OWN, '2026-12-11 23:30+09')).toBe(true); // 금
    expect(await openAt(OWN, '2026-12-12 01:30+09')).toBe(true); // 토 새벽(전날 구간)
    expect(await openAt(OWN, '2026-12-12 02:30+09')).toBeNull(); // 토 운영시간 미등록 → 판단 불가
    expect(await openAt(OWN, '2026-12-11 21:00+09')).toBe(false);
    // 24시간
    await save(ADMIN, OWN, { hours: { scopes: ['main'], rows: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, status: '24h' })) } });
    expect((await dir(null, OWN)).is_24h).toBe(true);
    expect(await openAt(OWN, '2026-12-12 03:00+09')).toBe(true);
    // 임시휴업은 운영시간보다 우선
    await save(ADMIN, OWN, { basic: { operating_status: 'temporarily_closed' } });
    expect(await openAt(OWN, '2026-12-12 03:00+09')).toBe(false);
    await save(ADMIN, OWN, { basic: { operating_status: 'unknown' } });
    expect(await openAt(OWN, '2026-12-12 03:00+09')).toBeNull();
  });

  it('운영시간은 지정한 범위만 교체(식당 시간 저장이 기본 운영시간을 지우지 않음)', async () => {
    await save(ADMIN, S, { hours: { scopes: ['restaurant'], rows: [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ scope: 'restaurant', weekday, status: 'open', opens_at: '10:00', closes_at: '21:00' })) } });
    const c = await as(null, `select scope, count(*)::int c from public.sauna_hours where sauna_id = $1 group by scope order by scope`, [S]);
    expect(c).toEqual([{ scope: 'main', c: 7 }, { scope: 'restaurant', c: 7 }]);
    await denied(as(USER, `delete from public.sauna_hours where sauna_id = $1 returning id`, [S]).then((r) => { if (!r.length) throw new Error('0 rows'); }));
    expect((await as(null, `select count(*)::int c from public.sauna_hours where sauna_id = $1`, [S]))[0].c).toBe(14);
  });

  it('필터 질의: 속성 AND, 가격대 OR, 영업 조건이 같은 뷰에서 동작', async () => {
    const q = (where: string) => as<{ id: string }>(null, `select id from public.sauna_directory where name like '정보테스트%' and ${where}`).then((r) => r.map((x) => x.id));
    expect(await q(`outdoor_bath = 'yes' and fire_kiln = 'yes'`)).toEqual([S]);
    expect(await q(`outdoor_bath = 'yes' and women_only = 'yes'`)).toEqual([]); // 미확인은 '있음'으로 조회되지 않음
    expect((await q(`price_band in (1, 2)`)).sort()).toEqual([S, OWN].sort());
    expect(await q(`price_band in (4, 5)`)).toEqual([]);
    expect(await q(`is_24h`)).toEqual([OWN]);
  });

  it('비로그인은 공개 장소의 운영시간·요금·메뉴를 조회 가능', async () => {
    expect((await as(null, `select count(*)::int c from public.sauna_hours where sauna_id = $1`, [S]))[0].c).toBe(14);
    expect((await as(null, `select count(*)::int c from public.sauna_prices where sauna_id = $1`, [S]))[0].c).toBe(1);
    expect((await as(null, `select count(*)::int c from public.sauna_menus where sauna_id = $1`, [S]))[0].c).toBe(1);
  });
});
