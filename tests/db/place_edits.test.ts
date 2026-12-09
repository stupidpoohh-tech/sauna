/**
 * 장소 정보 사용자 수정 + 변경 로그 + 되돌리기(20261213000000_place_info_edits.sql) 통합 테스트.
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
const U1 = '00000000-0000-4000-9200-000000000001';
const U2 = '00000000-0000-4000-9200-000000000002';
const ADMIN = '00000000-0000-4000-9200-0000000000ad';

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
const rejects = (p: Promise<unknown>, msg?: RegExp) => expect(p).rejects.toThrow(msg);
const save = (uid: string | null, sauna: string, payload: unknown) =>
  as(uid, `select public.save_place_info($1, $2::jsonb) as r`, [sauna, JSON.stringify(payload)]).then((r) => r[0].r);
const revs = (sauna: string) => as(ADMIN, `select * from public.place_revisions($1)`, [sauna]);
const dir = (id: string) => as(null, `select * from public.sauna_directory where id = $1`, [id]).then((r) => r[0]);
const prices = (id: string) => client.query(`select name, amount, is_representative from public.sauna_prices where sauna_id = $1 order by name`, [id]).then((r) => r.rows);

let S = '';
let HIDDEN = '';

beforeAll(async () => {
  if (!available) return;
  await client.query(`delete from public.saunas where name like '수정테스트%'`);
  await client.query(`delete from auth.users where id = any($1)`, [[U1, U2, ADMIN]]);
  await client.query(`insert into auth.users (id, email) values ($1, 'e1@example.com'), ($2, 'e2@example.com'), ($3, 'eadmin@example.com')`, [U1, U2, ADMIN]);
  await client.query(`insert into public.app_admins (user_id) values ($1)`, [ADMIN]);
  const r = await client.query(
    `insert into public.saunas (name, category, address, latitude, longitude, location_status, phone)
     values ('수정테스트 온천', 'sauna', '서울특별시 중구 수정로 1', 37.5, 127.0, 'confirmed', '02-111-1111'),
            ('수정테스트 숨김', 'sauna', null, null, null, 'unverified', null) returning id`,
  );
  [S, HIDDEN] = r.rows.map((x) => x.id);
  await client.query(`update public.saunas set visibility = 'hidden' where id = $1`, [HIDDEN]);
});

afterAll(async () => {
  if (!available) return;
  await client.query(`delete from public.saunas where name like '수정테스트%'`);
  await client.query(`delete from auth.users where id = any($1)`, [[U1, U2, ADMIN]]);
  await client.end();
});

describe.skipIf(!available)('database: 장소 정보 사용자 수정 · 변경 로그 · 되돌리기', () => {
  it('로그인 사용자는 바로 반영되고, 저장 전후 상태와 편집자가 기록됨', async () => {
    const r = await save(U1, S, {
      status: { outdoor_bath: 'yes', parking: 'no' },
      basic: { phone: '02-222-2222' },
      prices: { mode: 'merge', items: [{ name: '기본 목욕료', amount: 10000, unit: 'person', is_representative: true }] },
    });
    expect(r.revision_id).toBeTruthy();
    const row = await dir(S);
    expect(row.outdoor_bath).toBe('yes');
    expect(row.phone).toBe('02-222-2222');
    expect(row.bath_price).toBe(10000);
    const [rev] = await revs(S);
    expect(rev.editor_id).toBe(U1);
    expect(rev.editor_is_admin).toBe(false);
    expect(rev.kind).toBe('edit');
    expect(rev.sections).toEqual(['columns', 'prices']);
    expect(rev.before.columns.phone).toBe('02-111-1111');
    expect(rev.before.columns.outdoor_bath).toBe('unknown');
    expect(rev.before.prices).toEqual([]);
    expect(rev.after.columns.phone).toBe('02-222-2222');
  });

  it('바뀐 것이 없으면 기록을 남기지 않음', async () => {
    const before = (await revs(S)).length;
    const r = await save(U1, S, { status: { outdoor_bath: 'yes' } });
    expect(r.revision_id).toBeNull();
    expect(await revs(S)).toHaveLength(before);
  });

  it('비로그인 거부, 일반 사용자는 이름·주소·위치·숨긴 장소 수정 불가', async () => {
    await rejects(save(null, S, { status: { lounge: 'yes' } }));
    await rejects(save(U1, S, { basic: { name: '바꾼 이름' } }), /이름·주소·지도 위치/);
    await rejects(save(U1, S, { basic: { address: '부산' } }), /이름·주소·지도 위치/);
    await rejects(save(U1, S, { basic: { latitude: 35, longitude: 129 } }), /이름·주소·지도 위치/);
    await rejects(save(U1, HIDDEN, { status: { lounge: 'yes' } }), /찾을 수 없습니다/);
    expect((await dir(S)).name).toBe('수정테스트 온천');
    // 관리자는 숨긴 장소도 수정 가능
    expect((await save(ADMIN, HIDDEN, { status: { lounge: 'yes' } })).revision_id).toBeTruthy();
  });

  it('검증 실패 시 저장도 기록도 남지 않음', async () => {
    const before = (await revs(S)).length;
    await rejects(save(U2, S, { basic: { phone: '010' }, prices: { items: [{ name: 'x', min_amount: 2, max_amount: 1 }] } }));
    expect((await dir(S)).phone).toBe('02-222-2222');
    expect(await revs(S)).toHaveLength(before);
  });

  it('일반 사용자는 기록을 조회하거나 되돌릴 수 없고, 기록 표에 직접 쓸 수 없음', async () => {
    const [rev] = await revs(S);
    await rejects(as(U1, `select * from public.place_revisions($1)`, [S]));
    await rejects(as(U1, `select public.revert_place_revision($1)`, [rev.id]));
    expect(await as(U1, `select id from public.place_info_revisions`).catch(() => [])).toHaveLength(0);
    await rejects(as(U1, `insert into public.place_info_revisions (sauna_id, before, after) values ($1, '{}', '{}')`, [S]));
    await rejects(as(U1, `delete from public.place_info_revisions where sauna_id = $1 returning id`, [S]).then((r) => { if (!r.length) throw new Error('0 rows'); }));
    await rejects(as(null, `select * from public.place_revisions($1)`, [S]));
    // 내부 함수는 직접 실행할 수 없음
    await rejects(as(U1, `select public.apply_place_info($1, '{}'::jsonb)`, [S]));
    await rejects(as(U1, `select public.place_info_restore($1, '{}'::jsonb)`, [S]));
  });

  it('관리자 되돌리기: 선택한 변경 직전 상태로 복원(이후 변경 포함), 되돌리기도 기록', async () => {
    await save(U2, S, { status: { parking: 'yes' }, menus: { items: [{ category: 'drink', name: '식혜', amount: 3000 }] } });
    await save(U2, S, { prices: { mode: 'merge', items: [{ name: '기본 목욕료', amount: 99000, unit: 'person' }] } });
    expect((await dir(S)).bath_price).toBe(99000);
    const list = await revs(S);
    const target = list.find((r) => r.editor_id === U2 && r.sections.includes('menus'))!;
    const res = await as(ADMIN, `select public.revert_place_revision($1) as r`, [target.id]).then((r) => r[0].r);
    expect(res.later_changes_undone).toBe(1);
    const row = await dir(S);
    expect(row.parking).toBe('no');
    expect(row.bath_price).toBe(10000);
    expect(row.outdoor_bath).toBe('yes'); // 그 이전 사용자의 변경은 유지
    expect(await prices(S)).toEqual([{ name: '기본 목욕료', amount: 10000, is_representative: true }]);
    expect((await client.query(`select count(*)::int c from public.sauna_menus where sauna_id = $1`, [S])).rows[0].c).toBe(0);
    const after = await revs(S);
    expect(after[0].kind).toBe('revert');
    expect(after[0].reverts_revision_id).toBe(target.id);
    expect(after[0].editor_id).toBe(ADMIN);
    expect(after.find((r) => r.id === target.id)!.reverted_at).not.toBeNull();
    // 첫 사용자 변경까지 되돌리면 원래 값으로
    const first = after.filter((r) => r.editor_id === U1).at(-1)!;
    await as(ADMIN, `select public.revert_place_revision($1)`, [first.id]);
    const orig = await dir(S);
    expect(orig.phone).toBe('02-111-1111');
    expect(orig.outdoor_bath).toBe('unknown');
    expect(orig.bath_price).toBeNull();
    // 되돌리기를 다시 되돌릴 수도 있음(기록 기반)
    const [undo] = await revs(S);
    await as(ADMIN, `select public.revert_place_revision($1)`, [undo.id]);
    expect((await dir(S)).phone).toBe('02-222-2222');
  });

  it('운영시간도 되돌림 대상', async () => {
    await save(ADMIN, S, { hours: { scopes: ['main'], rows: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ weekday: d, status: '24h' })) } });
    expect((await dir(S)).is_24h).toBe(true);
    await save(U1, S, { hours: { scopes: ['main'], rows: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ weekday: d, status: 'open', opens_at: '06:00', closes_at: '22:00' })) } });
    expect((await dir(S)).is_24h).toBe(false);
    const [rev] = await revs(S);
    expect(rev.sections).toEqual(['hours']);
    await as(ADMIN, `select public.revert_place_revision($1)`, [rev.id]);
    expect((await dir(S)).is_24h).toBe(true);
  });

  it('일반 사용자 하루 저장 횟수 제한(30회), 관리자는 제외', async () => {
    await client.query(
      `insert into public.place_info_revisions (sauna_id, editor_id, before, after) select $1, $2, '{}', '{}' from generate_series(1, 30)`,
      [S, U2],
    );
    await rejects(save(U2, S, { status: { massage: 'yes' } }), /30회/);
    expect((await save(ADMIN, S, { status: { massage: 'yes' } })).revision_id).toBeTruthy();
    expect((await save(U1, S, { status: { massage: 'no' } })).revision_id).toBeTruthy();
  });

  it('편집자 계정을 삭제해도 기록은 남고 편집자 ID만 비움', async () => {
    await client.query(`delete from auth.users where id = $1`, [U2]);
    const list = await revs(S);
    expect(list.some((r) => r.editor_id === U2)).toBe(false);
    expect(list.filter((r) => r.editor_id === null).length).toBeGreaterThan(0);
  });
});
