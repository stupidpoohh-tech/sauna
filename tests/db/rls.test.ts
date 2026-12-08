/**
 * RLS / RPC integration tests against a real PostgreSQL that emulates Supabase
 * (see tests/db/supabase_stub.sql). Run `bash tests/db/reset.sh` first, then
 * `npm run test:db`. Skips when no database is reachable.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import os from 'node:os';

const DB = process.env.TEST_DB_NAME ?? 'sauna_atlas_test';
const client = new pg.Client({
  host: process.env.PGHOST ?? '/var/run/postgresql',
  database: DB,
  user: process.env.PGUSER ?? os.userInfo().username,
});

let available = true;
try {
  await client.connect();
} catch (e) {
  available = false;
  if (process.env.REQUIRE_DB) throw e;
  console.warn(`[db tests skipped] cannot connect to ${DB}: ${(e as Error).message}`);
}
const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const ADMIN = '00000000-0000-4000-8000-0000000000ad';

type Row = Record<string, any>;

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

async function expectDenied(p: Promise<unknown>) {
  await expect(p).rejects.toThrow();
}

const canvas = (extra: Row = {}) =>
  JSON.stringify({
    schemaVersion: 1,
    canvas: { width: 1000, height: 800, gridSize: 20 },
    objects: [
      {
        id: 'o1', type: 'bath', subtype: 'warm_bath', shape: 'circle', label: '온탕',
        x: 100, y: 80, width: 200, height: 200, rotation: 0, color: '#E9C6B3', zIndex: 1,
        temperature: 40, personalRating: 5, personalNote: '여기 최고', ...extra,
      },
    ],
  });

beforeAll(async () => {
  if (!available) return;
  // 깨끗한 상태로 시작 (reset.sh 이후 반복 실행 대비)
  await client.query(`delete from auth.users where id in ($1,$2,$3)`, [A, B, ADMIN]);
  await client.query(`delete from public.saunas`);
  await client.query(
    `insert into auth.users (id, email, raw_user_meta_data) values
     ($1,'a@example.com','{"display_name":"에이"}'),($2,'b@example.com','{"display_name":"비"}'),($3,'admin@example.com','{}')`,
    [A, B, ADMIN],
  );
  await client.query(`insert into public.app_admins (user_id) values ($1)`, [ADMIN]);
});

afterAll(async () => {
  if (available) await client.end();
});

describe.skipIf(!available)('database: RLS and RPC', () => {
  let saunaId = '';
  let placeA = '';
  let planA = '';
  let pubA = '';

  it('creates profiles automatically without auth info', async () => {
    const rows = await as(null, `select * from public.profiles where id = $1`, [A]);
    expect(rows[0].display_name).toBe('에이');
    expect(Object.keys(rows[0])).not.toContain('email');
  });

  it('anon cannot write saunas; authenticated can register with own created_by', async () => {
    await expectDenied(as(null, `insert into public.saunas (name) values ('익명')`));
    const rows = await as(A,
      `insert into public.saunas (name, category, address, latitude, longitude, location_status, external_place_id)
       values ('스파 레이', 'sauna', '서울 어딘가 1', 37.5, 127.0, 'confirmed', 'kakao-1') returning *`);
    saunaId = rows[0].id;
    expect(rows[0].created_by).toBe(A);
    expect(rows[0].normalized_name).toBe('스파레이');
    // created_by 위조 불가
    await expectDenied(as(B, `insert into public.saunas (name, created_by) values ('위조', $1)`, [A]));
    // 외부 ID 중복 불가
    await expectDenied(as(B, `insert into public.saunas (name, external_place_id) values ('중복', 'kakao-1')`));
  });

  it('finds duplicate candidates by name, external id and distance', async () => {
    const byName = await as(B, `select * from public.find_sauna_candidates('스파레이')`);
    expect(byName.map((r) => r.id)).toContain(saunaId);
    const byPos = await as(B, `select * from public.find_sauna_candidates('전혀다른이름', 37.5003, 127.0004)`);
    expect(byPos[0].match_reason).toBe('nearby');
    const byExt = await as(null, `select * from public.find_sauna_candidates('x', null, null, 'kakao-1')`);
    expect(byExt[0].match_reason).toBe('external_id');
  });

  it('address location: server-set verification time, Korea bounds, same-address duplicates', async () => {
    const r = await as(A,
      `insert into public.saunas (name, category, address, parcel_address, detail_address, latitude, longitude, location_status, location_source)
       values ('주소 테스트탕', 'bathhouse', '서울특별시 중구 세종대로 110', '서울특별시 중구 태평로1가 31', '지하 1층', 37.5665, 126.978, 'confirmed', 'address_api')
       returning *`);
    expect(r[0].location_verified_at).not.toBeNull();
    expect(r[0].location_source).toBe('address_api');
    // 위치 확인 시각은 클라이언트가 쓸 수 없음
    await expectDenied(as(A, `insert into public.saunas (name, location_verified_at) values ('위조시각', now())`));
    // 대한민국 밖 좌표 거부(임의 좌표·축 뒤바뀜 방지)
    await expectDenied(as(A, `insert into public.saunas (name, latitude, longitude, location_status) values ('해외', 126.97, 37.56, 'confirmed')`));
    // 좌표 없이 이름+주소만 등록 → 위치 미확인, 출처 없음
    const u = await as(A, `insert into public.saunas (name, address, location_source) values ('미확인탕', '부산광역시 중구 중앙대로 1', 'map_pick') returning *`);
    expect(u[0].location_status).toBe('unverified');
    expect(u[0].location_source).toBeNull();
    expect(u[0].location_verified_at).toBeNull();
    // 같은 주소(공백·참고항목 차이)는 이름이 달라도 후보
    const dup = await as(B, `select * from public.find_sauna_candidates('완전히 다른 이름', null, null, null, '서울특별시 중구 세종대로110 (태평로1가)', null)`);
    expect(dup[0]?.id).toBe(r[0].id);
    expect(dup[0]?.match_reason).toBe('same_address');
    const byParcel = await as(null, `select * from public.find_sauna_candidates('또다른', null, null, null, null, '서울특별시 중구 태평로1가 31')`);
    expect(byParcel.map((x) => x.match_reason)).toContain('same_address');
    // 이전 4개 인자 호출도 동작
    expect((await as(B, `select * from public.find_sauna_candidates('주소 테스트탕', null, null, null)`)).length).toBeGreaterThan(0);
    // 새 열이 공개 디렉터리 뷰에 포함
    const dir = await as(null, `select parcel_address, location_source from public.sauna_directory where id = $1`, [r[0].id]);
    expect(dir[0].location_source).toBe('address_api');
    // 등록자가 지도에서 좌표를 옮기면 확인 시각 갱신, 좌표 제거 시 출처·시각 제거
    const before = r[0].location_verified_at as Date;
    await new Promise((res) => setTimeout(res, 20));
    const moved = await as(A, `update public.saunas set latitude = 37.5667, location_source = 'map_pick' where id = $1 returning location_verified_at, location_source`, [r[0].id]);
    expect(new Date(moved[0].location_verified_at).getTime()).toBeGreaterThan(new Date(before).getTime());
    const cleared = await as(A, `update public.saunas set latitude = null, longitude = null, location_status = 'unverified' where id = $1 returning location_verified_at, location_source`, [r[0].id]);
    expect(cleared[0]).toEqual({ location_verified_at: null, location_source: null });
    await client.query(`delete from public.saunas where id = any($1)`, [[r[0].id, u[0].id]]);
  });

  it("isolates personal visits: B cannot read or attach to A's place", async () => {
    const p = await as(A, `insert into public.user_places (sauna_id) values ($1) returning id`, [saunaId]);
    placeA = p[0].id;
    await as(A, `insert into public.visits (user_place_id, visit_date, memo, amount) values ($1, '2026-12-01', '비밀 메모', 12000)`, [placeA]);

    expect(await as(B, `select * from public.visits`)).toHaveLength(0);
    expect(await as(B, `select * from public.user_places`)).toHaveLength(0);
    expect(await as(null, `select * from public.visits`).catch(() => [])).toHaveLength(0);
    // 소유자 ID 위조로 삽입 불가
    await expectDenied(as(B, `insert into public.visits (user_id, user_place_id, visit_date) values ($1, $2, '2026-12-01')`, [A, placeA]));
    // 자신의 user_id로 남의 장소에 연결 불가 (FK는 RLS를 우회하므로 트리거가 막아야 함)
    await expectDenied(as(B, `insert into public.visits (user_place_id, visit_date) values ($1, '2026-12-01')`, [placeA]));
    // 소유자 변경으로 탈취 불가
    const upd = await as(B, `update public.visits set user_id = $1 returning id`, [B]);
    expect(upd).toHaveLength(0);
    await expectDenied(as(A, `update public.visits set user_id = $1`, [B]));
  });

  it('rejects future dates as completed visits', async () => {
    await expectDenied(as(A, `insert into public.visits (user_place_id, visit_date) values ($1, current_date + 30)`, [placeA]));
  });

  it("keeps private floor plans private and publishes sanitized snapshots", async () => {
    const plan = await as(A,
      `insert into public.floor_plans (user_place_id, title, floor, zone, canvas_data) values ($1, 'B1 여탕', 'B1', 'female_bath', $2) returning id`,
      [placeA, canvas()]);
    planA = plan[0].id;
    expect(await as(B, `select * from public.floor_plans`)).toHaveLength(0);

    // 클라이언트가 공개 스냅샷을 직접 쓸 수 없음
    await expectDenied(as(A,
      `insert into public.floor_plan_publications (sauna_id, author_id, public_canvas_data) values ($1, $2, '{}')`,
      [saunaId, A]));

    const pub = await as<{ id: string }>(A, `select public.publish_floor_plan($1, '스파레이 B1', '설명', null) as id`, [planA]);
    pubA = pub[0].id;
    const seen = await as(B, `select * from public.floor_plan_publications where id = $1`, [pubA]);
    expect(seen).toHaveLength(1);
    const obj = seen[0].public_canvas_data.objects[0];
    expect(obj.personalRating).toBeUndefined();
    expect(obj.personalNote).toBeUndefined();
    expect(obj.temperature).toBe(40);
    expect(JSON.stringify(seen[0])).not.toContain('비밀 메모');
    expect(JSON.stringify(seen[0])).not.toContain('여기 최고');

    const anon = await as(null, `select id, title from public.floor_plan_publications where id = $1`, [pubA]);
    expect(anon).toHaveLength(1);

    const dir = await as(null, `select public_plan_count from public.sauna_directory where id = $1`, [saunaId]);
    expect(dir[0].public_plan_count).toBe(1);
  });

  it('does not change the public snapshot when the private original changes', async () => {
    await as(A, `update public.floor_plans set canvas_data = $2 where id = $1`, [planA, canvas({ label: '수정된 온탕' })]);
    const seen = await as(B, `select public_canvas_data, version from public.floor_plan_publications where id = $1`, [pubA]);
    expect(seen[0].public_canvas_data.objects[0].label).toBe('온탕');
    expect(seen[0].version).toBe(1);
    // 명시적 업데이트 시 반영
    await as(A, `select public.publish_floor_plan($1, '스파레이 B1', null, '2026-12-01')`, [planA]);
    const after = await as(B, `select public_canvas_data, version, last_verified_at from public.floor_plan_publications where id = $1`, [pubA]);
    expect(after[0].public_canvas_data.objects[0].label).toBe('수정된 온탕');
    expect(after[0].version).toBe(2);
  });

  it('lets B like once and clone independently', async () => {
    await as(B, `insert into public.floor_plan_likes (publication_id) values ($1)`, [pubA]);
    await expectDenied(as(B, `insert into public.floor_plan_likes (publication_id) values ($1)`, [pubA]));
    const c = await as(null, `select like_count from public.floor_plan_publications where id = $1`, [pubA]);
    expect(c[0].like_count).toBe(1);
    // like_count 직접 조작 불가
    await expectDenied(as(B, `update public.floor_plan_publications set like_count = 999 where id = $1`, [pubA]));

    const cloned = await as<{ id: string }>(B, `select public.clone_publication($1) as id`, [pubA]);
    const cloneId = cloned[0].id;
    const mine = await as(B, `select * from public.floor_plans where id = $1`, [cloneId]);
    expect(mine[0].user_id).toBe(B);
    expect(mine[0].source_publication_id).toBe(pubA);
    expect(mine[0].source_author_name).toBe('에이');
    // B의 복제본 수정은 A 원본/공개본에 영향 없음
    await as(B, `update public.floor_plans set canvas_data = $2 where id = $1`, [cloneId, canvas({ label: 'B의 온탕' })]);
    const orig = await as(A, `select canvas_data from public.floor_plans where id = $1`, [planA]);
    expect(orig[0].canvas_data.objects[0].label).toBe('수정된 온탕');
    const pub = await as(null, `select public_canvas_data from public.floor_plan_publications where id = $1`, [pubA]);
    expect(pub[0].public_canvas_data.objects[0].label).toBe('수정된 온탕');
    // 복제 시 B에게 방문 기록이 생기지 않는다
    expect(await as(B, `select * from public.visits`)).toHaveLength(0);

    // 재공개 시 출처 유지
    const bPub = await as<{ id: string }>(B, `select public.publish_floor_plan($1, 'B 버전', null, null) as id`, [cloneId]);
    const bp = await as(null, `select source_publication_id, source_author_name from public.floor_plan_publications where id = $1`, [bPub[0].id]);
    expect(bp[0].source_publication_id).toBe(pubA);
    expect(bp[0].source_author_name).toBe('에이');
  });

  it('hides unpublished plans from others, including direct id lookup', async () => {
    await expectDenied(as(B, `select public.unpublish_publication($1)`, [pubA]));
    await as(A, `select public.unpublish_publication($1)`, [pubA]);
    expect(await as(B, `select * from public.floor_plan_publications where id = $1`, [pubA])).toHaveLength(0);
    expect(await as(null, `select * from public.floor_plan_publications where id = $1`, [pubA])).toHaveLength(0);
    await expectDenied(as(B, `select public.clone_publication($1)`, [pubA]));
    // 작성자 본인은 여전히 상태 확인 가능
    expect(await as(A, `select status from public.floor_plan_publications where id = $1`, [pubA])).toHaveLength(1);
    await as(A, `select public.publish_floor_plan($1, '스파레이 B1', null, null)`, [planA]);
  });

  it('cannot publish a plan for an unconfirmed personal place', async () => {
    const p = await as(A, `insert into public.user_places (custom_name) values ('라성사우나') returning id`);
    const plan = await as(A, `insert into public.floor_plans (user_place_id) values ($1) returning id`, [p[0].id]);
    await expectDenied(as(A, `select public.publish_floor_plan($1, 't', null, null)`, [plan[0].id]));
    // 미확인 장소는 공용 사우나로 노출되지 않음
    const dir = await as(B, `select name from public.sauna_directory`);
    expect(dir.map((r) => r.name)).not.toContain('라성사우나');
  });

  it('wishlist completion is idempotent and planned items are not visits', async () => {
    const p = await as(A, `insert into public.user_places (custom_name) values ('리코브') returning id`);
    const w = await as(A, `insert into public.wishlists (user_place_id, planned_date) values ($1, '2026-12-13') returning id`, [p[0].id]);
    await expectDenied(as(A, `insert into public.wishlists (user_place_id) values ($1)`, [p[0].id]));
    const before = await as(A, `select count(*)::int as n from public.visits where user_place_id = $1`, [p[0].id]);
    expect(before[0].n).toBe(0);
    const v1 = await as<{ id: string }>(A, `select public.complete_wishlist($1, '2026-12-05') as id`, [w[0].id]);
    const v2 = await as<{ id: string }>(A, `select public.complete_wishlist($1, '2026-12-05') as id`, [w[0].id]);
    expect(v1[0].id).toBe(v2[0].id);
    const after = await as(A, `select count(*)::int as n from public.visits where user_place_id = $1`, [p[0].id]);
    expect(after[0].n).toBe(1);
    await expectDenied(as(B, `select public.complete_wishlist($1, '2026-12-05')`, [w[0].id]));
  });

  it('import is atomic and idempotent per batch', async () => {
    const payload = JSON.stringify([
      { name: '보석한증막', visits: [{ date: '2026-04-06', ref: 'h1:보석한증막:2026-04-06:0' }, { date: '2026-04-08', ref: 'h1:보석한증막:2026-04-08:0' }], planned: [] },
      { name: '우사나', visits: [], planned: [{ date: '2026-12-20', ref: 'h1:우사나:p:2026-12-20' }] },
    ]);
    const r1 = await as<{ r: any }>(B, `select public.import_records('hash-0001', $1::jsonb) as r`, [payload]);
    expect(r1[0].r.status).toBe('imported');
    expect(r1[0].r.visits).toBe(2);
    expect(r1[0].r.planned).toBe(1);
    const r2 = await as<{ r: any }>(B, `select public.import_records('hash-0001', $1::jsonb) as r`, [payload]);
    expect(r2[0].r.status).toBe('already_imported');
    // 다른 해시라도 같은 ref는 중복 생성되지 않음
    const r3 = await as<{ r: any }>(B, `select public.import_records('hash-0002', $1::jsonb) as r`, [payload]);
    expect(r3[0].r.visits).toBe(0);
    const n = await as(B, `select count(*)::int as n from public.visits v join public.user_places p on p.id = v.user_place_id where p.custom_name = '보석한증막'`);
    expect(n[0].n).toBe(2);
    // A에게는 보이지 않음
    expect(await as(A, `select * from public.import_batches`)).toHaveLength(0);
    // 하나라도 잘못되면 전체 롤백
    const bad = JSON.stringify([
      { name: '새장소', visits: [{ date: '2026-01-01', ref: 'h3:a' }] },
      { name: '미래', visits: [{ date: '2099-01-01', ref: 'h3:b' }] },
    ]);
    await expectDenied(as(B, `select public.import_records('hash-0003', $1::jsonb)`, [bad]));
    expect(await as(B, `select * from public.user_places where custom_name = '새장소'`)).toHaveLength(0);
  });

  it('links an unconfirmed place to a sauna and merges duplicates', async () => {
    const p = await as(A, `insert into public.user_places (custom_name) values ('스파레이(옛 메모)') returning id`);
    await as(A, `insert into public.visits (user_place_id, visit_date) values ($1, '2025-12-13')`, [p[0].id]);
    const target = await as<{ id: string }>(A, `select public.link_place_to_sauna($1, $2) as id`, [p[0].id, saunaId]);
    expect(target[0].id).toBe(placeA);
    const v = await as(A, `select sauna_id from public.visits where user_place_id = $1`, [placeA]);
    expect(v).toHaveLength(2);
    expect(v.every((r) => r.sauna_id === saunaId)).toBe(true);
    await expectDenied(as(B, `select public.link_place_to_sauna($1, $2)`, [placeA, saunaId]));
  });

  it('reviews: public read, one per user, owner cannot un-hide', async () => {
    const r = await as(B, `insert into public.reviews (sauna_id, rating, content) values ($1, 5, '좋아요') returning id`, [saunaId]);
    await expectDenied(as(B, `insert into public.reviews (sauna_id, rating) values ($1, 4)`, [saunaId]));
    expect(await as(null, `select * from public.reviews`)).toHaveLength(1);
    await expectDenied(as(B, `update public.reviews set status = 'hidden' where id = $1`, [r[0].id]));
    const dir = await as(null, `select review_count, avg_rating from public.sauna_directory where id = $1`, [saunaId]);
    expect(dir[0].review_count).toBe(1);
    expect(dir[0].avg_rating).toBe(5);
  });

  it('reports + admin moderation; admin role is not self-assignable', async () => {
    const rep = await as(B, `insert into public.reports (target_type, target_id, reason) values ('publication', $1, 'inaccurate') returning id`, [pubA]);
    expect(await as(A, `select * from public.reports`)).toHaveLength(0);
    await expectDenied(as(B, `insert into public.app_admins (user_id) values ($1)`, [B]));
    await expectDenied(as(B, `select public.resolve_report($1, 'hide_target')`, [rep[0].id]));
    const adminSees = await as(ADMIN, `select * from public.reports`);
    expect(adminSees.length).toBeGreaterThan(0);
    await as(ADMIN, `select public.resolve_report($1, 'hide_target', null)`, [rep[0].id]);
    expect(await as(B, `select * from public.floor_plan_publications where id = $1`, [pubA])).toHaveLength(0);
    // 숨김 처리된 공개본은 작성자가 재공개로 되살릴 수 없음
    await expectDenied(as(A, `select public.publish_floor_plan($1, 'x', null, null)`, [planA]));
  });

  it('suggestions are applied only by admins', async () => {
    const s = await as(B, `insert into public.sauna_suggestions (sauna_id, changes) values ($1, '{"admission_fee":"12,000원"}') returning id`, [saunaId]);
    await expectDenied(as(B, `update public.saunas set admission_fee = '0원' where id = $1 returning id`, [saunaId]).then((r) => {
      if (r.length === 0) throw new Error('no rows');
    }));
    await as(ADMIN, `select public.resolve_suggestion($1, true)`, [s[0].id]);
    const sauna = await as(null, `select admission_fee, last_verified_at from public.saunas where id = $1`, [saunaId]);
    expect(sauna[0].admission_fee).toBe('12,000원');
    expect(sauna[0].last_verified_at).not.toBeNull();
  });

  it('account deletion removes personal data', async () => {
    await as(B, `select public.delete_my_account()`);
    const left = await client.query(`select count(*)::int as n from public.visits where user_id = $1`, [B]);
    expect(left.rows[0].n).toBe(0);
    const prof = await client.query(`select count(*)::int as n from public.profiles where id = $1`, [B]);
    expect(prof.rows[0].n).toBe(0);
  });
});
