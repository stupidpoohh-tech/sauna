/**
 * 사용 분석 이벤트·개발자에게 하고 싶은 말: 권한, 수집 제한, 집계 결과.
 * 집계는 로컬 체험 모드 구현(src/lib/analytics/report.ts)과 같은 결과인지도 확인합니다.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import os from 'node:os';
import { computeReport, type StoredEvent } from '../../src/lib/analytics/report';
import { ROUTE_LABEL } from '../../src/lib/analytics/route';
import { EVENT_NAMES } from '../../src/lib/analytics/types';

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
const U1 = '00000000-0000-4000-9400-000000000001';
const U2 = '00000000-0000-4000-9400-000000000002';
const ADMIN = '00000000-0000-4000-9400-0000000000ad';
const V = (n: number) => `00000000-0000-4000-9401-${String(n).padStart(12, '0')}`;
const S = (n: number) => `00000000-0000-4000-9402-${String(n).padStart(12, '0')}`;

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
const insertEvent = (uid: string | null, cols: Record<string, unknown>) => {
  const keys = Object.keys(cols);
  return as(uid, `insert into public.analytics_events (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(cols));
};

// 로컬 집계 단위 테스트와 같은 시나리오
const SCENARIO: StoredEvent[] = [
  ['1', 's1', '2026-12-01T01:00:00Z', 'page_view', '/', false],
  ['1', 's1', '2026-12-01T01:01:00Z', 'page_view', '/auth/signup', false],
  ['1', 's1', '2026-12-01T01:02:00Z', 'signup_complete', null, false],
  ['1', 's2', '2026-12-03T01:00:00Z', 'page_view', '/visits/new', true],
  ['1', 's2', '2026-12-03T01:05:00Z', 'visit_create', null, true],
  ['2', 's3', '2026-12-01T02:00:00Z', 'page_view', '/', false],
  ['3', 's4', '2026-12-02T03:00:00Z', 'page_view', '/', false],
  ['3', 's4', '2026-12-02T03:00:30Z', 'search', null, false],
  ['3', 's4', '2026-12-02T03:01:00Z', 'page_view', '/explore/saunas/:id', false],
  ['2', 's9', '2026-11-20T03:00:00Z', 'page_view', '/', false],
  // 한국 시간 경계: UTC 12/07 15:30 = 한국 12/08 00:30 → 기간 밖
  ['3', 's5', '2026-12-07T15:30:00Z', 'page_view', '/', false],
].map(([v, s, at, name, route, authed]) => ({
  visitor_id: V(Number(v)), session_id: S(Number(String(s).slice(1))), occurred_at: at as string, name: name as StoredEvent['name'],
  route: route as string | null, props: {}, device: 'mobile', referrer: 'direct', authed: authed as boolean,
}));

beforeAll(async () => {
  if (!available) return;
  await client.query(`delete from public.analytics_events`);
  await client.query(`delete from auth.users where id = any($1)`, [[U1, U2, ADMIN]]);
  await client.query(`insert into auth.users (id, email) values ($1, 'f1@example.com'), ($2, 'f2@example.com'), ($3, 'fadmin@example.com')`, [U1, U2, ADMIN]);
  await client.query(`insert into public.app_admins (user_id) values ($1) on conflict do nothing`, [ADMIN]);
});
afterAll(async () => {
  if (!available) return;
  await client.query(`delete from public.analytics_events`);
  await client.query(`delete from auth.users where id = any($1)`, [[U1, U2, ADMIN]]);
  await client.end();
});

describe.skipIf(!available)('분석 이벤트 수집 권한', () => {
  it('허용 목록이 프런트엔드와 같다', async () => {
    const names = (await client.query(`select public.analytics_event_names() as v`)).rows[0].v;
    const routes = (await client.query(`select public.analytics_routes() as v`)).rows[0].v;
    expect([...names].sort()).toEqual([...EVENT_NAMES].sort());
    expect([...routes].sort()).toEqual(Object.keys(ROUTE_LABEL).sort());
  });

  it('비로그인·로그인 모두 쓸 수 있고, 로그인 여부와 시각은 서버가 정한다', async () => {
    await insertEvent(null, { visitor_id: V(90), session_id: S(90), name: 'page_view', route: '/' });
    await insertEvent(U1, { visitor_id: V(91), session_id: S(91), name: 'page_view', route: '/my' });
    const rows = (await client.query(`select visitor_id, authed, occurred_at > now() - interval '1 minute' as fresh from public.analytics_events where visitor_id = any($1) order by visitor_id`, [[V(90), V(91)]])).rows;
    expect(rows.map((r) => [r.authed, r.fresh])).toEqual([[false, true], [true, true]]);
    await rejects(insertEvent(null, { visitor_id: V(92), session_id: S(92), name: 'page_view', route: '/', authed: true }), /permission denied/);
    await rejects(insertEvent(null, { visitor_id: V(92), session_id: S(92), name: 'page_view', route: '/', occurred_at: '2020-01-01' }), /permission denied/);
  });

  it('자유 문장·실제 주소·모르는 이벤트·모르는 속성은 거부', async () => {
    const base = { visitor_id: V(93), session_id: S(93) };
    await rejects(insertEvent(null, { ...base, name: 'search', props: JSON.stringify({ target: '사우나 이름' }) }), /analytics_events_props_ok/);
    await rejects(insertEvent(null, { ...base, name: 'search', props: JSON.stringify({ query: 'abc' }) }), /analytics_events_props_ok/);
    await rejects(insertEvent(null, { ...base, name: 'search', props: JSON.stringify({ target: { nested: 'x' } }) }), /analytics_events_props_ok/);
    await rejects(insertEvent(null, { ...base, name: 'page_view', route: '/explore/saunas/3f2a1b6c-0000-4000-8000-000000000001' }), /analytics_events_route_ok/);
    await rejects(insertEvent(null, { ...base, name: 'page_view', route: '/?q=memo' }), /analytics_events_route_ok/);
    await rejects(insertEvent(null, { ...base, name: 'page_view' }), /analytics_events_page_view_route/);
    await rejects(insertEvent(null, { ...base, name: 'visit_memo' }), /analytics_events_name_ok/);
    await insertEvent(null, { ...base, name: 'filter_apply', props: JSON.stringify({ filter: 'f_women_only', has_results: true }) });
  });

  it('읽기·집계는 관리자만', async () => {
    await rejects(as(null, `select count(*) from public.analytics_events`), /permission denied/);
    expect((await as(U1, `select count(*)::int as n from public.analytics_events`))[0].n).toBe(0);
    await rejects(as(U1, `select public.analytics_report('2026-12-01', '2026-12-07')`), /관리자만/);
    await rejects(as(null, `select public.analytics_report('2026-12-01', '2026-12-07')`), /permission denied/);
    expect((await as(U1, `with d as (delete from public.analytics_events returning 1) select count(*)::int as n from d`))[0].n).toBe(0);
    expect((await as(ADMIN, `select count(*)::int as n from public.analytics_events`))[0].n).toBeGreaterThan(0);
  });
});

describe.skipIf(!available)('분석 집계', () => {
  beforeAll(async () => {
    await client.query(`delete from public.analytics_events`);
    for (const e of SCENARIO)
      await client.query(`insert into public.analytics_events (occurred_at, visitor_id, session_id, name, route, props, authed, device, referrer) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [e.occurred_at, e.visitor_id, e.session_id, e.name, e.route, e.props, e.authed, e.device, e.referrer]);
  });

  it('로컬 체험 모드 집계와 같은 결과', async () => {
    const server = (await as(ADMIN, `select public.analytics_report('2026-12-01', '2026-12-07') as r`))[0].r;
    expect(server).toEqual(computeReport(SCENARIO, '2026-12-01', '2026-12-07'));
    expect(server.overview).toMatchObject({ visitors: 3, new_visitors: 2, sessions: 4, page_views: 6, bounce_sessions: 2, returning_visitors: 1, signups: 1 });
  });

  it('기간 검사', async () => {
    await rejects(as(ADMIN, `select public.analytics_report('2026-12-07', '2026-12-01')`), /기간/);
    await rejects(as(ADMIN, `select public.analytics_report('2025-01-01', '2026-12-01')`), /기간/);
  });
});

describe.skipIf(!available)('개발자에게 하고 싶은 말', () => {
  const send = (uid: string | null, message: string, category = 'idea') =>
    as(uid, `insert into public.developer_feedback (category, message) values ($1, $2) returning id, user_id, status`, [category, message]);

  it('로그인 사용자만 보내고, 작성자·상태는 서버가 정한다', async () => {
    await rejects(send(null, '안녕하세요'), /permission denied/);
    const [row] = await send(U1, '  지도 검색이 편해요  ', 'praise');
    expect(row).toMatchObject({ user_id: U1, status: 'new' });
    expect((await client.query(`select message from public.developer_feedback where id = $1`, [row.id])).rows[0].message).toBe('지도 검색이 편해요');
    await rejects(as(U1, `insert into public.developer_feedback (category, message, user_id) values ('idea', '남의 이름으로', $1)`, [U2]), /permission denied/);
    await rejects(as(U1, `insert into public.developer_feedback (category, message, status) values ('idea', '처리됨으로', 'done')`), /permission denied/);
    await rejects(send(U1, 'a'), /developer_feedback_message_len/);
    await rejects(send(U1, '종류 오류', 'spam'), /developer_feedback_category_ok/);
  });

  it('본인 글만 보이고, 목록·상태 변경은 관리자만', async () => {
    await send(U2, '오류가 있어요', 'bug');
    expect((await as(U1, `select user_id from public.developer_feedback`)).every((r) => r.user_id === U1)).toBe(true);
    await rejects(as(U1, `select * from public.list_developer_feedback(null)`), /관리자만/);
    const all = await as(ADMIN, `select * from public.list_developer_feedback(null)`);
    expect(all.map((r) => r.message).sort()).toEqual(['오류가 있어요', '지도 검색이 편해요']);
    const target = all.find((r) => r.message === '오류가 있어요')!;
    expect((await as(U2, `with u as (update public.developer_feedback set status = 'done' where id = $1 returning 1) select count(*)::int as n from u`, [target.id]))[0].n).toBe(0);
    await as(ADMIN, `update public.developer_feedback set status = 'read' where id = $1`, [target.id]);
    expect((await as(ADMIN, `select * from public.list_developer_feedback('read')`)).map((r) => r.id)).toEqual([target.id]);
    await rejects(as(ADMIN, `update public.developer_feedback set message = '고침' where id = $1`, [target.id]), /permission denied/);
  });

  it('하루 5건 제한', async () => {
    for (let i = 0; i < 4; i++) await send(U1, `제안 ${i}`);
    await rejects(send(U1, '여섯 번째'), /하루에 5건/);
  });

  it('회원 탈퇴 시 함께 삭제', async () => {
    await as(U2, `select public.delete_my_account()`);
    expect((await client.query(`select count(*)::int as n from public.developer_feedback where user_id = $1`, [U2])).rows[0].n).toBe(0);
  });
});
