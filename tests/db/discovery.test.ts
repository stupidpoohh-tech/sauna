/**
 * 탕방 공개 통계(20261211000000_discovery.sql) 통합 테스트.
 * 비로그인 · 일반 사용자 A/B(…V6) · 관리자를 구분해 집계 동의, 최소 인원, 반환 열, 권한을 검사합니다.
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
const U = Array.from({ length: 7 }, (_, i) => `00000000-0000-4000-9000-00000000000${i + 1}`); // 일반 사용자 7명 (U[0]=A, U[1]=B)
const ADMIN = '00000000-0000-4000-9000-0000000000ad';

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

let S1 = '';
let S2 = '';
const place: Record<string, string> = {};
const visit = (uid: string, days: number) => as(uid, `insert into public.visits (user_place_id, visit_date) values ($1, public.kst_today() - $2::int)`, [place[uid + S1], days]);
const consent = (uid: string, on: boolean, past = false) =>
  as(uid, `insert into public.profile_privacy_settings (user_id, share_visit_stats, visit_stats_include_past) values (auth.uid(), $1, $2)
           on conflict (user_id) do update set share_visit_stats = excluded.share_visit_stats, visit_stats_include_past = excluded.visit_stats_include_past`, [on, past]);
const trending = (uid: string | null, metric = 'visitors', period = '30d', region: string | null = null, category: string | null = null) =>
  as(uid, `select * from public.discover_saunas($1, $2, $3, $4, 20, 0)`, [metric, period, region, category]);

beforeAll(async () => {
  if (!available) return;
  await client.query(`delete from auth.users where id = any($1)`, [[...U, ADMIN]]);
  await client.query(`delete from public.saunas where name like '탕방테스트%'`);
  for (const [i, id] of U.entries()) await client.query(`insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`, [id, `d${i}@example.com`, JSON.stringify({ display_name: `참여자${i + 1}` })]);
  await client.query(`insert into auth.users (id, email) values ($1, 'dadmin@example.com')`, [ADMIN]);
  await client.query(`insert into public.app_admins (user_id) values ($1)`, [ADMIN]);
  const s = await client.query(`insert into public.saunas (name, category, address, region) values ('탕방테스트 사우나', 'sauna', '서울특별시 서초구 테스트로 1', null), ('탕방테스트 온천', 'hot_spring', '부산광역시 동래구 테스트로 2', '부산 동래구') returning id`);
  [S1, S2] = s.rows.map((r) => r.id);
  for (const uid of U) {
    place[uid + S1] = (await as(uid, `insert into public.user_places (sauna_id) values ($1) returning id`, [S1]))[0].id;
    place[uid + S2] = (await as(uid, `insert into public.user_places (sauna_id) values ($1) returning id`, [S2]))[0].id;
  }
});

afterAll(async () => {
  if (!available) return;
  await client.query(`delete from auth.users where id = any($1)`, [[...U, ADMIN]]);
  await client.query(`delete from public.saunas where id = any($1)`, [[S1, S2]]);
  await client.end();
});

describe.skipIf(!available)('database: 탕방 공개 통계', () => {
  it('새 계정은 가입 시 기본 동의 행이 생기고, 동의하지 않은(철회한) 계정의 방문은 집계되지 않음', async () => {
    const [d] = await as(U[0], `select * from public.profile_privacy_settings`);
    expect(d.share_visit_stats).toBe(true);
    expect(d.visit_stats_include_past).toBe(true);
    expect(d.visit_stats_since).not.toBeNull();
    expect(d.is_public && d.is_searchable && d.show_ratings && d.show_reviews).toBe(true);
    expect(d.share_activity).toBe(false); // 미구현 기능은 꺼짐
    for (const uid of U) await consent(uid, false); // 이하 시나리오는 미동의 상태에서 시작
    for (const uid of U.slice(0, 6)) await visit(uid, 3);
    await visit(U[0], 5); // A는 같은 탕을 두 번
    expect((await trending(null)).find((r) => r.sauna_id === S1)).toBeUndefined();
    const m = await as(null, `select * from public.discover_metrics()`);
    expect(m.find((x) => x.metric === 'visitors')?.available).toBe(false);
  });

  it('동의 시각은 서버가 기록하고 클라이언트가 바꿀 수 없음', async () => {
    await consent(U[0], true, true);
    const row = (await as(U[0], `select share_visit_stats, visit_stats_since from public.profile_privacy_settings`))[0];
    expect(row.share_visit_stats).toBe(true);
    expect(row.visit_stats_since).not.toBeNull();
    await denied(as(U[0], `update public.profile_privacy_settings set visit_stats_since = now() - interval '10 years'`));
    // 다른 사용자의 설정은 보이지 않음
    expect(await as(U[1], `select * from public.profile_privacy_settings where user_id = $1`, [U[0]])).toHaveLength(0);
  });

  it('최소 인원(5명) 미달이면 방문 값은 NULL, 순위에서 제외', async () => {
    for (const uid of U.slice(1, 4)) await consent(uid, true, true); // 4명
    expect((await trending(null)).find((r) => r.sauna_id === S1)).toBeUndefined();
    await consent(U[4], true, true); // 5명
    const r = (await trending(null)).find((x) => x.sauna_id === S1)!;
    expect(r.recent_visitors).toBe(5); // A의 반복 방문은 고유 방문자를 늘리지 않음
    expect(r.visit_count).toBe(6);
    expect(r.revisit_rate).toBe(20); // 5명 중 1명 재방문
    // 반환 열에 사용자·날짜 정보가 없음
    expect(Object.keys(r).some((k) => /user|date|time|memo|amount|since/.test(k))).toBe(false);
  });

  it('동의 이전 기록은 따로 선택해야 포함, 이후 기록은 포함', async () => {
    await consent(U[5], true, false);
    expect((await trending(null)).find((x) => x.sauna_id === S1)!.recent_visitors).toBe(5);
    await visit(U[5], 0);
    expect((await trending(null)).find((x) => x.sauna_id === S1)!.recent_visitors).toBe(6);
  });

  it('철회·장소 숨김·기록 삭제가 다음 조회에 바로 반영', async () => {
    await consent(U[5], false);
    const off = (await as(U[5], `select share_visit_stats, visit_stats_since, visit_stats_include_past from public.profile_privacy_settings`))[0];
    expect(off).toEqual({ share_visit_stats: false, visit_stats_since: null, visit_stats_include_past: false });
    expect((await trending(null)).find((x) => x.sauna_id === S1)!.recent_visitors).toBe(5);
    await as(U[4], `update public.user_places set hidden_from_profile = true where id = $1`, [place[U[4] + S1]]);
    expect((await trending(null)).find((x) => x.sauna_id === S1)).toBeUndefined();
    await as(U[4], `update public.user_places set hidden_from_profile = false where id = $1`, [place[U[4] + S1]]);
    await as(U[3], `delete from public.visits where user_place_id = $1`, [place[U[3] + S1]]);
    expect((await trending(null)).find((x) => x.sauna_id === S1)).toBeUndefined();
    await visit(U[3], 3);
    expect((await trending(null)).find((x) => x.sauna_id === S1)!.recent_visitors).toBe(5);
  });

  it('기간·지역·유형 필터에도 최소 인원 유지, 미래 방문 제외', async () => {
    expect(await trending(null, 'visitors', '7d', '서울', 'sauna')).toHaveLength(1);
    expect(await trending(null, 'visitors', '30d', '부산')).toHaveLength(0);
    // 20일 전 방문은 30일엔 포함, 7일엔 제외 (S2: 5명이 20일 전 방문)
    for (const uid of U.slice(0, 5)) await as(uid, `insert into public.visits (user_place_id, visit_date) values ($1, public.kst_today() - 20)`, [place[uid + S2]]);
    expect((await trending(null, 'visitors', '30d')).find((x) => x.sauna_id === S2)?.recent_visitors).toBe(5);
    expect((await trending(null, 'visitors', '7d')).find((x) => x.sauna_id === S2)).toBeUndefined();
    await denied(as(U[0], `insert into public.visits (user_place_id, visit_date) values ($1, public.kst_today() + 30)`, [place[U[0] + S2]]));
  });

  it('잘못된 기준·기간·유형은 거부(임의 날짜 범위 없음)', async () => {
    await denied(trending(null, 'users'));
    await denied(trending(null, 'visitors', '2026-01-01'));
    await denied(trending(null, 'visitors', '30d', null, 'spa'));
  });

  it('추천(평균)은 평점 공개 여부와 무관하게 방문 검증 평점 전체, 최소 평가 인원 3명', async () => {
    for (const [i, uid] of U.slice(0, 2).entries()) {
      await as(uid, `update public.user_places set rating = $2 where id = $1`, [place[uid + S1], 5 - i]);
      await as(uid, `insert into public.reviews (sauna_id, user_id, content, is_rating_public, is_review_public) values ($1, auth.uid(), $2, true, true)`, [S1, `한줄평 ${i}`]);
    }
    expect((await trending(null, 'rating', 'all')).find((x) => x.sauna_id === S1)).toBeUndefined(); // 평가 2명
    // 평점을 공개하지 않은 세 번째 평가도 평균·인원에 반영
    await as(U[2], `update public.user_places set rating = 3 where id = $1`, [place[U[2] + S1]]);
    await as(U[2], `insert into public.reviews (sauna_id, user_id, content, is_rating_public, is_review_public) values ($1, auth.uid(), '한줄평 2', false, true)`, [S1]);
    const r = (await trending(null, 'rating', 'all')).find((x) => x.sauna_id === S1)!;
    expect(r.rating_count).toBe(3);
    expect(r.avg_rating).toBe(4);
    // 방문 기록을 모두 지운 평점은 반영하지 않음
    await as(U[3], `update public.user_places set rating = 1 where id = $1`, [place[U[3] + S1]]);
    await as(U[3], `insert into public.reviews (sauna_id, user_id, content) values ($1, auth.uid(), '방문 삭제 예정')`, [S1]);
    expect((await trending(null, 'rating', 'all')).find((x) => x.sauna_id === S1)!.rating_count).toBe(4);
    await as(U[3], `delete from public.visits where user_place_id = $1`, [place[U[3] + S1]]);
    expect((await trending(null, 'rating', 'all')).find((x) => x.sauna_id === S1)!.avg_rating).toBe(4);
    // 개별 평점은 공개한 것만 보임
    const detail = await as(null, `select rating, content from public.sauna_reviews($1, 'latest', 10, 0)`, [S1]);
    expect(detail.find((x) => x.content === '한줄평 2')!.rating).toBeNull();
  });

  it('전체 공개 한줄평: 비공개·운영 숨김 제외, 작성자 ID 없음', async () => {
    const list = await as(null, `select * from public.public_reviews(null, '서울', null, 'latest', true, 20, 0)`);
    const mine = list.filter((x) => x.sauna_id === S1);
    expect(mine.map((x) => x.content).sort()).toEqual(['한줄평 0', '한줄평 1', '한줄평 2']);
    expect(Object.keys(mine[0]).some((k) => /user_id|email|visit/.test(k))).toBe(false);
    expect(mine.every((x) => x.author_username === null)).toBe(true); // 공개 프로필 아님
    const id = mine[0].id;
    await client.query(`update public.reviews set status = 'hidden' where id = $1`, [id]);
    expect((await as(null, `select id from public.public_reviews(null, null, null, 'latest', true, 50, 0)`)).some((x) => x.id === id)).toBe(false);
    await client.query(`update public.reviews set status = 'published' where id = $1`, [id]);
    // 목욕탕 상세(sauna_reviews)도 같은 규칙: 평점만 공개한 리뷰 포함, 비공개 제외
    const detail = await as(null, `select * from public.sauna_reviews($1, 'rating_high', 10, 0)`, [S1]);
    expect(detail).toHaveLength(3);
    expect(detail[0].rating).toBe(5);
  });

  it('권한: 집계 값·설정은 일반 사용자가 바꿀 수 없고, 관리자는 기준을 더 엄격하게만 조정', async () => {
    expect(await as(U[0], `update public.discovery_settings set min_visitors = 50 returning id`)).toHaveLength(0); // RLS로 0행
    expect((await client.query(`select min_visitors from public.discovery_settings`)).rows[0].min_visitors).toBe(5);
    expect(await as(U[0], `select * from public.discovery_settings`)).toHaveLength(0);
    await denied(as(null, `select * from public.discovery_settings`));
    await denied(as(ADMIN, `update public.discovery_settings set min_visitors = 4`));
    await as(ADMIN, `update public.discovery_settings set min_visitors = 6`);
    expect((await trending(null)).find((x) => x.sauna_id === S1)).toBeUndefined(); // 5명 → 6명 기준 미달
    await as(ADMIN, `update public.discovery_settings set min_visitors = 5`);
    // 타인의 방문 원본은 여전히 볼 수 없음
    expect(await as(U[1], `select * from public.visits where user_id = $1`, [U[0]])).toHaveLength(0);
    expect(await as(null, `select * from public.visits`).catch(() => [])).toHaveLength(0);
  });

  it('계정 삭제가 집계에 바로 반영', async () => {
    await as(U[1], `select public.delete_my_account()`);
    expect((await trending(null)).find((x) => x.sauna_id === S1)).toBeUndefined();
  });
});
