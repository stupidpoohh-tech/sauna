/**
 * 관리자 장소 숨기기·다시 공개·완전 삭제: 권한, 개인 기록 보존, 함께 지워지는 공개 자료.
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
  console.warn(`[db tests skipped] cannot connect to ${DB}: ${(e as Error).message}`);
}
type Row = Record<string, any>;
const U1 = '00000000-0000-4000-9500-000000000001';
const U2 = '00000000-0000-4000-9500-000000000002';
const ADMIN = '00000000-0000-4000-9500-0000000000ad';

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
const one = async (sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows[0];

let S = '';
let P1 = ''; // U1: 이름을 적지 않고 담은 장소
let P2 = ''; // U2: 직접 이름을 적은 장소

beforeAll(async () => {
  if (!available) return;
  await client.query(`delete from public.saunas where name like '삭제기능%'`);
  await client.query(`delete from auth.users where id = any($1)`, [[U1, U2, ADMIN]]);
  await client.query(`insert into auth.users (id, email) values ($1, 'r1@example.com'), ($2, 'r2@example.com'), ($3, 'radmin@example.com')`, [U1, U2, ADMIN]);
  await client.query(`insert into public.app_admins (user_id) values ($1) on conflict do nothing`, [ADMIN]);
  S = (await one(`insert into public.saunas (name, category, address, region, latitude, longitude, location_status) values ('삭제기능 온천', 'sauna', '서울특별시 중구 삭제로 1', '서울 중구', 37.5, 127.0, 'confirmed') returning id`)).id;
  P1 = (await as(U1, `insert into public.user_places (sauna_id) values ($1) returning id`, [S]))[0].id;
  P2 = (await as(U2, `insert into public.user_places (sauna_id, custom_name) values ($1, '내가 부르는 이름') returning id`, [S]))[0].id;
  await as(U1, `insert into public.visits (user_place_id, visit_date, memo) values ($1, public.kst_today() - 3, '개인 메모')`, [P1]);
  await as(U2, `insert into public.visits (user_place_id, visit_date) values ($1, public.kst_today() - 2)`, [P2]);
  await as(U1, `insert into public.reviews (sauna_id, user_id, content, is_review_public) values ($1, auth.uid(), '좋아요', true)`, [S]);
  await as(U2, `insert into public.sauna_suggestions (sauna_id, user_id, changes) values ($1, auth.uid(), '{"phone":"02-000-0000"}')`, [S]);
});
afterAll(async () => {
  if (!available) return;
  await client.query(`delete from public.saunas where name like '삭제기능%'`);
  await client.query(`delete from auth.users where id = any($1)`, [[U1, U2, ADMIN]]);
  await client.end();
});

describe.skipIf(!available)('관리자 장소 숨기기·삭제', () => {
  it('일반 사용자·비로그인은 영향 확인·숨기기·삭제 모두 거부', async () => {
    await rejects(as(U1, `select public.admin_sauna_impact($1)`, [S]), /관리자만/);
    await rejects(as(U1, `select public.admin_set_sauna_visibility($1, 'hidden')`, [S]), /관리자만/);
    await rejects(as(U1, `select public.admin_delete_sauna($1, '삭제기능 온천')`, [S]), /관리자만/);
    await rejects(as(null, `select public.admin_delete_sauna($1, '삭제기능 온천')`, [S]), /permission denied/);
    await rejects(as(U1, `select public.preserve_place_names($1)`, [S]), /permission denied/);
    expect((await one(`select count(*)::int as n from public.saunas where id = $1`, [S])).n).toBe(1);
  });

  it('영향 확인은 건수만', async () => {
    const r = (await as(ADMIN, `select public.admin_sauna_impact($1) as r`, [S]))[0].r;
    expect(r).toMatchObject({ reviews: 1, suggestions: 1, users: 2, visits: 2, wishlists: 0, floor_plans: 0 });
    expect(JSON.stringify(r)).not.toContain('개인 메모');
  });

  it('숨기면 목록에서 사라지고 개인 기록에 이름이 남으며, 다시 공개할 수 있다', async () => {
    await as(ADMIN, `select public.admin_set_sauna_visibility($1, 'hidden')`, [S]);
    expect(await as(null, `select id from public.sauna_directory where id = $1`, [S])).toHaveLength(0);
    const mine = (await as(U1, `select custom_name, custom_category, custom_region from public.user_places where id = $1`, [P1]))[0];
    expect(mine).toEqual({ custom_name: '삭제기능 온천', custom_category: 'sauna', custom_region: '서울 중구' });
    expect((await as(U2, `select custom_name from public.user_places where id = $1`, [P2]))[0].custom_name).toBe('내가 부르는 이름');
    await rejects(as(ADMIN, `select public.admin_set_sauna_visibility($1, 'gone')`, [S]), /공개 상태/);
    await as(ADMIN, `select public.admin_set_sauna_visibility($1, 'public')`, [S]);
    expect(await as(null, `select id from public.sauna_directory where id = $1`, [S])).toHaveLength(1);
  });

  it('완전 삭제: 이름 확인 필수, 공개 자료는 함께 삭제, 개인 기록은 이름과 함께 남음', async () => {
    await client.query(`update public.user_places set custom_name = null where id = $1`, [P1]); // 이름 없이 담은 상태로 되돌림
    await rejects(as(ADMIN, `select public.admin_delete_sauna($1, '다른 이름')`, [S]), /이름이 맞지/);
    const r = (await as(ADMIN, `select public.admin_delete_sauna($1, '  삭제기능 온천 ') as r`, [S]))[0].r;
    expect(r).toMatchObject({ reviews: 1, users: 2, visits: 2 });
    expect((await one(`select count(*)::int as n from public.saunas where id = $1`, [S])).n).toBe(0);
    expect((await one(`select count(*)::int as n from public.reviews where sauna_id = $1`, [S])).n).toBe(0);
    expect((await one(`select count(*)::int as n from public.sauna_suggestions where sauna_id = $1`, [S])).n).toBe(0);
    const places = await as(U1, `select sauna_id, custom_name from public.user_places where id = $1`, [P1]);
    expect(places).toEqual([{ sauna_id: null, custom_name: '삭제기능 온천' }]);
    const visits = await as(U1, `select sauna_id, memo from public.visits where user_place_id = $1`, [P1]);
    expect(visits).toEqual([{ sauna_id: null, memo: '개인 메모' }]);
    await rejects(as(ADMIN, `select public.admin_delete_sauna($1, '삭제기능 온천')`, [S]), /찾을 수 없습니다/);
  });
});
