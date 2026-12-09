/**
 * 탕 도면 공동 편집(20261215000000_shared_floor_plans.sql) 통합 테스트.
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
const U1 = '00000000-0000-4000-9300-000000000001';
const U2 = '00000000-0000-4000-9300-000000000002';
const ADMIN = '00000000-0000-4000-9300-0000000000ad';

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
const canvas = (n: number) => ({ schemaVersion: 1, canvas: { width: 1000, height: 800, gridSize: 20 }, objects: Array.from({ length: n }, (_, i) => ({ id: `o${i}`, type: 'facility', subtype: 'hot', x: i * 40, y: 0, width: 40, height: 40 })) });
const upload = (uid: string, plan: string, force = false) => as(uid, `select public.upload_shared_plan($1, $2) as r`, [plan, force]).then((r) => r[0].r);
const checkout = (uid: string, shared: string, refresh = false) => as(uid, `select public.checkout_shared_plan($1, $2) as r`, [shared, refresh]).then((r) => r[0].r as string);
const shared = (sauna: string) => as(null, `select * from public.sauna_floor_plans where sauna_id = $1 order by floor`, [sauna]);
const myPlace = async (uid: string, sauna: string) =>
  (await as(uid, `insert into public.user_places (user_id, sauna_id) values ($1, $2) on conflict do nothing returning id`, [uid, sauna]))[0]?.id ??
  (await as(uid, `select id from public.user_places where user_id = $1 and sauna_id = $2`, [uid, sauna]))[0].id;
const newPlan = async (uid: string, place: string, floor: string, n: number, title = '도면') =>
  (await as(uid, `insert into public.floor_plans (user_place_id, title, floor, canvas_data) values ($1, $2, $3, $4::jsonb) returning id`, [place, title, floor, JSON.stringify(canvas(n))]))[0].id as string;
const editPlan = (uid: string, plan: string, n: number) => as(uid, `update public.floor_plans set canvas_data = $2::jsonb where id = $1`, [plan, JSON.stringify(canvas(n))]);

let S = '';
let HIDDEN = '';
let LEGACY = '';

beforeAll(async () => {
  if (!available) return;
  await client.query(`delete from auth.users where id = any($1)`, [[U1, U2, ADMIN]]);
  await client.query(`delete from public.saunas where name like '공동도면테스트%'`);
  await client.query(`insert into auth.users (id, email) values ($1, 'p1@example.com'), ($2, 'p2@example.com'), ($3, 'padmin@example.com')`, [U1, U2, ADMIN]);
  await client.query(`insert into public.app_admins (user_id) values ($1)`, [ADMIN]);
  const r = await client.query(
    `insert into public.saunas (name, category, address, latitude, longitude, location_status)
     values ('공동도면테스트 온천', 'sauna', '서울 중구 1', 37.5, 127.0, 'confirmed'),
            ('공동도면테스트 숨김', 'sauna', null, null, null, 'unverified') returning id`,
  );
  [S, HIDDEN] = r.rows.map((x) => x.id);
  await client.query(`update public.saunas set visibility = 'hidden' where id = $1`, [HIDDEN]);
});

afterAll(async () => {
  if (!available) return;
  // 사용자(개인 장소 포함)를 먼저 지운 뒤 장소를 지웁니다.
  await client.query(`delete from auth.users where id = any($1)`, [[U1, U2, ADMIN]]);
  await client.query(`delete from public.saunas where name like '공동도면테스트%'`);
  await client.end();
});

describe.skipIf(!available)('database: 탕 도면 공동 편집', () => {
  it('내 작업본을 올리면 그 층의 공동 도면이 바로 생기고, 비로그인도 읽을 수 있음', async () => {
    const place = await myPlace(U1, S);
    const plan = await newPlan(U1, place, '1F', 2, '1층 남탕');
    const r = await upload(U1, plan);
    expect(r.created).toBe(true);
    expect(r.version).toBe(1);
    const rows = await shared(S);
    expect(rows).toHaveLength(1);
    expect(rows[0].floor).toBe('1F');
    expect(rows[0].canvas_data.objects).toHaveLength(2);
    expect(rows[0].created_by).toBe(U1);
  });

  it('다른 사용자는 가져와서 고친 뒤 올리면 바로 반영되고 판 번호가 오름', async () => {
    const [sp] = await shared(S);
    const copy = await checkout(U2, sp.id);
    // 같은 공동 도면을 다시 가져오면 같은 작업본
    expect(await checkout(U2, sp.id)).toBe(copy);
    await editPlan(U2, copy, 5);
    const r = await upload(U2, copy);
    expect(r.version).toBe(2);
    const [now] = await shared(S);
    expect(now.canvas_data.objects).toHaveLength(5);
    expect(now.updated_by).toBe(U2);
  });

  it('바탕 판 이후 다른 사람이 먼저 올렸으면 확인을 받고, 확인하면 덮어씀', async () => {
    const [sp] = await shared(S);
    const u1copy = (await as(U1, `select id from public.floor_plans where user_id = $1 and shared_plan_id = $2`, [U1, sp.id]))[0].id;
    await editPlan(U1, u1copy, 3);
    await expect(upload(U1, u1copy)).rejects.toThrow(/먼저 수정/);
    const r = await upload(U1, u1copy, true);
    expect(r.version).toBe(3);
    // 최신본으로 새로고침하면 다시 충돌 없이 올릴 수 있음
    await checkout(U2, sp.id, true);
    const u2copy = (await as(U2, `select id, shared_base_version from public.floor_plans where user_id = $1 and shared_plan_id = $2`, [U2, sp.id]))[0];
    expect(u2copy.shared_base_version).toBe(3);
    await editPlan(U2, u2copy.id, 4);
    expect((await upload(U2, u2copy.id)).version).toBe(4);
  });

  it('바뀐 내용이 없으면 기록을 남기지 않음', async () => {
    const [sp] = await shared(S);
    const u2copy = (await as(U2, `select id from public.floor_plans where user_id = $1 and shared_plan_id = $2`, [U2, sp.id]))[0].id;
    const r = await upload(U2, u2copy);
    expect(r.revision_id).toBeNull();
    expect((await shared(S))[0].version).toBe(4);
  });

  it('공동 도면 직접 쓰기·빈 도면·숨김 장소·비로그인은 거부', async () => {
    const [sp] = await shared(S);
    await expect(as(U1, `update public.sauna_floor_plans set title = 'x' where id = $1`, [sp.id])).rejects.toThrow(/permission denied/);
    await expect(as(U1, `insert into public.sauna_floor_plans (sauna_id, floor, canvas_data) values ($1, '9F', '{}')`, [S])).rejects.toThrow(/permission denied/);
    const place = await myPlace(U1, S);
    const empty = await newPlan(U1, place, '2F', 0);
    await expect(upload(U1, empty)).rejects.toThrow(/하나 이상/);
    const hp = (await client.query(`insert into public.user_places (user_id, sauna_id) values ($1, $2) returning id`, [U1, HIDDEN])).rows[0].id;
    const hplan = await newPlan(U1, hp, '1F', 1);
    await expect(upload(U1, hplan)).rejects.toThrow(/공개된 장소/);
    await expect(as(null, `select public.upload_shared_plan($1, false)`, [empty])).rejects.toThrow(/permission denied/);
    // 다른 사람의 작업본은 올릴 수 없음
    await expect(upload(U2, empty)).rejects.toThrow(/찾을 수 없습니다/);
  });

  it('기록 조회·되돌리기는 관리자만, 되돌리면 직전 상태로 복원되고 새 기록이 남음', async () => {
    const [sp] = await shared(S);
    await expect(as(U1, `select * from public.shared_plan_revisions($1)`, [sp.id])).rejects.toThrow(/관리자/);
    await expect(as(U1, `select * from public.sauna_floor_plan_revisions`)).rejects.toThrow(/permission denied/);
    const revs = await as(ADMIN, `select * from public.shared_plan_revisions($1)`, [sp.id]);
    expect(revs.map((r) => r.version)).toEqual([4, 3, 2, 1]);
    expect(revs[3].kind).toBe('create');
    const v2 = revs.find((r) => r.version === 2)!;
    await expect(as(U1, `select public.revert_shared_plan_revision($1)`, [v2.id])).rejects.toThrow(/관리자/);
    const out = (await as(ADMIN, `select public.revert_shared_plan_revision($1) as r`, [v2.id]))[0].r;
    expect(out.later_changes_undone).toBe(2);
    const [now] = await shared(S);
    expect(now.canvas_data.objects).toHaveLength(2);
    expect(now.version).toBe(5);
    const after = await as(ADMIN, `select * from public.shared_plan_revisions($1)`, [sp.id]);
    expect(after[0].kind).toBe('revert');
    await expect(as(ADMIN, `select public.revert_shared_plan_revision($1)`, [revs[3].id])).rejects.toThrow(/처음 올린/);
  });

  it('층마다 따로 1개씩', async () => {
    const place = await myPlace(U2, S);
    const p2 = await newPlan(U2, place, '2F', 1, '2층 찜질방');
    expect((await upload(U2, p2)).created).toBe(true);
    expect((await shared(S)).map((r) => r.floor)).toEqual(['1F', '2F']);
  });

  it('하루 30회 제한(관리자 제외)', async () => {
    const [sp] = await shared(S);
    await client.query(
      `insert into public.sauna_floor_plan_revisions (plan_id, sauna_id, floor, version, editor_id, after_title, after_canvas)
       select $1, $2, '1F', 100 + g, $3, 't', '{}'::jsonb from generate_series(1, 30) g`,
      [sp.id, S, U1],
    );
    const copy = await checkout(U1, sp.id, true);
    await editPlan(U1, copy, 7);
    await expect(upload(U1, copy)).rejects.toThrow(/30회/);
    await client.query(`delete from public.sauna_floor_plan_revisions where editor_id = $1 and version > 100`, [U1]);
  });

  it('기존 공개 도면 이관: 사우나·층별 최근 공개본이 1판으로, 원본 작업본은 연결됨', async () => {
    LEGACY = (await client.query(`insert into public.saunas (name, category, address, latitude, longitude, location_status) values ('공동도면테스트 이관', 'sauna', '서울 2', 37.5, 127.0, 'confirmed') returning id`)).rows[0].id;
    const place = await myPlace(U1, LEGACY);
    const oldPlan = await newPlan(U1, place, '1F', 1, '옛 도면');
    const newer = await newPlan(U1, place, '1F', 3, '새 도면');
    await as(U1, `select public.publish_floor_plan($1, '옛 도면', null, null)`, [oldPlan]);
    await client.query(`update public.floor_plan_publications set published_at = now() - interval '1 day' where floor_plan_id = $1`, [oldPlan]);
    await as(U1, `select public.publish_floor_plan($1, '새 도면', null, null)`, [newer]);
    // 이관 구문만 다시 실행(마이그레이션 파일의 5절과 같은 SQL)
    const fs = await import('node:fs');
    const sql = fs.readFileSync(new URL('../../supabase/migrations/20261215000000_shared_floor_plans.sql', import.meta.url), 'utf8');
    const part = sql.slice(sql.indexOf('with latest as ('), sql.lastIndexOf('commit;'));
    await client.query(part);
    const rows = await shared(LEGACY);
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBe('새 도면');
    expect(rows[0].canvas_data.objects).toHaveLength(3);
    const linked = (await as(U1, `select id from public.floor_plans where shared_plan_id = $1`, [rows[0].id])).map((r) => r.id);
    expect(linked).toEqual([newer]);
    // 다시 실행해도 중복되지 않음
    await client.query(part);
    expect(await shared(LEGACY)).toHaveLength(1);
  });
});
