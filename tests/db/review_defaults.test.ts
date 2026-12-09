/**
 * 평점·한줄평 공개 기본 설정: 새 계정 기본 공개, 설정 변경 시 기존 평가에 적용, 방문 없는 평가는 공개하지 않음.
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
const U1 = '00000000-0000-4000-9600-000000000001';
const U2 = '00000000-0000-4000-9600-000000000002';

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

let S1 = '';
let S2 = '';

beforeAll(async () => {
  if (!available) return;
  await client.query(`delete from auth.users where id = any($1)`, [[U1, U2]]);
  await client.query(`delete from public.saunas where name like '공개설정%'`);
  await client.query(`insert into auth.users (id, email) values ($1, 'd1@example.com'), ($2, 'd2@example.com')`, [U1, U2]);
  S1 = (await one(`insert into public.saunas (name, category) values ('공개설정 하나탕', 'sauna') returning id`)).id;
  S2 = (await one(`insert into public.saunas (name, category) values ('공개설정 둘탕', 'sauna') returning id`)).id;
  const p1 = (await as(U1, `insert into public.user_places (sauna_id, rating) values ($1, 5) returning id`, [S1]))[0].id;
  const p2 = (await as(U1, `insert into public.user_places (sauna_id, rating) values ($1, 4) returning id`, [S2]))[0].id;
  // S2: 방문 후 평가를 남기고 방문을 지움 → 방문 미확인 평가
  const v2 = (await as(U1, `insert into public.visits (user_place_id, visit_date) values ($1, public.kst_today() - 2) returning id`, [p2]))[0].id;
  await as(U1, `insert into public.reviews (sauna_id, user_id, content, is_rating_public, is_review_public) values ($1, auth.uid(), '지운 방문', true, true)`, [S2]);
  await as(U1, `delete from public.visits where id = $1`, [v2]);
  await as(U1, `insert into public.visits (user_place_id, visit_date) values ($1, public.kst_today() - 1)`, [p1]);
  await as(U1, `insert into public.reviews (sauna_id, user_id, content, is_rating_public, is_review_public) values ($1, auth.uid(), '좋아요', true, true)`, [S1]);
});
afterAll(async () => {
  if (!available) return;
  await client.query(`delete from auth.users where id = any($1)`, [[U1, U2]]);
  await client.query(`delete from public.saunas where name like '공개설정%'`);
  await client.end();
});

const settings = (uid: string) => as(uid, `select review_rating_public, review_text_public from public.profile_privacy_settings where user_id = auth.uid()`);
const myReviews = (uid: string) => as(uid, `select sauna_id, is_rating_public, is_review_public from public.reviews where user_id = auth.uid() order by content`);

describe.skipIf(!available)('평점·한줄평 공개 기본 설정', () => {
  it('새 계정은 평점·한줄평 공개가 기본으로 켜져 있음', async () => {
    expect(await settings(U2)).toEqual([{ review_rating_public: true, review_text_public: true }]);
  });

  it('설정을 끄면 기존 평가가 모두 비공개로', async () => {
    await as(U1, `update public.profile_privacy_settings set review_text_public = false where user_id = auth.uid()`);
    expect(await myReviews(U1)).toEqual([
      { sauna_id: S1, is_rating_public: true, is_review_public: false }, // '좋아요'
      { sauna_id: S2, is_rating_public: true, is_review_public: false }, // '지운 방문'
    ]);
    await as(U1, `update public.profile_privacy_settings set review_rating_public = false where user_id = auth.uid()`);
    expect((await myReviews(U1)).every((r) => !r.is_rating_public && !r.is_review_public)).toBe(true);
  });

  it('다시 켜면 방문이 확인된 평가만 공개(방문 없는 평가는 그대로 비공개, 오류 없음)', async () => {
    await as(U1, `update public.profile_privacy_settings set review_rating_public = true, review_text_public = true where user_id = auth.uid()`);
    const rows = await myReviews(U1);
    expect(rows.find((r) => r.sauna_id === S1)).toEqual({ sauna_id: S1, is_rating_public: true, is_review_public: true });
    expect(rows.find((r) => r.sauna_id === S2)).toEqual({ sauna_id: S2, is_rating_public: false, is_review_public: false });
  });

  it('다른 사람의 평가는 바뀌지 않고, 다른 사람 설정은 고칠 수 없음', async () => {
    await as(U2, `update public.profile_privacy_settings set review_text_public = false where user_id = $1`, [U1]);
    expect((await myReviews(U1)).find((r) => r.sauna_id === S1)?.is_review_public).toBe(true);
    expect(await settings(U1)).toEqual([{ review_rating_public: true, review_text_public: true }]);
  });

  it('트리거 함수는 직접 호출할 수 없음', async () => {
    await rejects(as(U1, `select public.apply_review_public_settings()`), /permission denied|trigger functions can only be called as triggers/);
  });
});
