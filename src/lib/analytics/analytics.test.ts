import { describe, expect, it } from 'vitest';
import { computeReport, type StoredEvent } from './report';
import { classifyReferrer, cleanProps } from './tracker';

const V1 = 'v1', V2 = 'v2', V3 = 'v3';
const ev = (visitor: string, session: string, at: string, name: StoredEvent['name'], route: string | null = null, authed = false): StoredEvent => ({
  visitor_id: visitor, session_id: session, occurred_at: at, name, route, props: {}, device: 'mobile', referrer: 'direct', authed,
});

describe('cleanProps', () => {
  it('허용 키의 코드 값만 남기고 자유 문장·모르는 키는 버린다', () => {
    expect(cleanProps({ target: 'sauna', filter: '여성 전용 목욕탕', kind: 'idea', ...({ memo: 'secret' } as object) })).toEqual({ target: 'sauna', kind: 'idea' });
    expect(cleanProps({ has_results: true, from: 'Plan' })).toEqual({ has_results: true });
  });
});

describe('classifyReferrer', () => {
  it('외부 주소는 분류만 한다', () => {
    expect(classifyReferrer('', 'sauna-alert.pages.dev', 'Mozilla')).toBe('direct');
    expect(classifyReferrer('https://l.instagram.com/?u=x', 'a.dev', '')).toBe('instagram');
    expect(classifyReferrer('', 'a.dev', 'Mozilla KAKAOTALK 10')).toBe('kakao');
    expect(classifyReferrer('https://www.google.co.kr/', 'a.dev', '')).toBe('google');
    expect(classifyReferrer('https://a.dev/my', 'a.dev', '')).toBe('internal');
    expect(classifyReferrer('https://blog.example.com/p/1', 'a.dev', '')).toBe('other');
  });
});

describe('computeReport', () => {
  // 한국 시간 12/01 = UTC 11/30 15:00 ~
  const events: StoredEvent[] = [
    // V1: 12/01 두 화면 후 가입, 12/03 재방문
    ev(V1, 's1', '2026-12-01T01:00:00Z', 'page_view', '/'),
    ev(V1, 's1', '2026-12-01T01:01:00Z', 'page_view', '/auth/signup'),
    ev(V1, 's1', '2026-12-01T01:02:00Z', 'signup_complete'),
    ev(V1, 's2', '2026-12-03T01:00:00Z', 'page_view', '/visits/new', true),
    ev(V1, 's2', '2026-12-03T01:05:00Z', 'visit_create', null, true),
    // V2: 12/01 한 화면만 보고 이탈
    ev(V2, 's3', '2026-12-01T02:00:00Z', 'page_view', '/'),
    // V3: 12/02 상세에서 이탈, 검색 1회
    ev(V3, 's4', '2026-12-02T03:00:00Z', 'page_view', '/'),
    ev(V3, 's4', '2026-12-02T03:00:30Z', 'search'),
    ev(V3, 's4', '2026-12-02T03:01:00Z', 'page_view', '/explore/saunas/:id'),
    // 기간 밖
    ev(V2, 's9', '2026-11-20T03:00:00Z', 'page_view', '/'),
  ];
  const r = computeReport(events, '2026-12-01', '2026-12-07');

  it('개요: 방문자·신규·세션·이탈·재방문·가입', () => {
    expect(r.overview).toEqual({ visitors: 3, new_visitors: 2, sessions: 4, page_views: 6, bounce_sessions: 2, returning_visitors: 1, signups: 1, member_visitors: 1 });
  });
  it('화면별 이탈은 세션의 마지막 화면', () => {
    const home = r.pages.find((p) => p.route === '/')!;
    expect(home).toEqual({ route: '/', views: 3, visitors: 3, exits: 1 });
    expect(r.pages.find((p) => p.route === '/explore/saunas/:id')!.exits).toBe(1);
    // 가입 이벤트는 화면 보기가 아니므로 s1의 마지막 화면은 회원가입 화면
    expect(r.pages.find((p) => p.route === '/auth/signup')!.exits).toBe(1);
  });
  it('기능 집계·퍼널', () => {
    expect(r.features.map((f) => [f.name, f.count])).toEqual([['search', 1], ['signup_complete', 1], ['visit_create', 1]]);
    expect(r.funnels.signup.map((s) => s.visitors)).toEqual([3, 1, 1]);
    expect(r.funnels.record.map((s) => s.visitors)).toEqual([1, 1]);
  });
  it('재방문 코호트: 첫 방문이 기간 안인 방문자만, 7일 안 재방문', () => {
    expect(r.retention).toEqual([{ week: '2026-11-30', visitors: 2, d1: 0, d7: 1, d30: 1 }]);
  });
  it('일별은 기간 전체 날짜를 채운다', () => {
    expect(r.daily).toHaveLength(7);
    expect(r.daily[0]).toEqual({ day: '2026-12-01', visitors: 2, sessions: 2, page_views: 3, signups: 1 });
  });
});
