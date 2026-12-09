/**
 * 로컬 체험 모드용 집계. 서버 함수 public.analytics_report와 같은 규칙입니다.
 * 날짜는 한국 시간(UTC+9) 기준.
 */
import type { AnalyticsEventInput, AnalyticsReport } from './types';

export interface StoredEvent extends AnalyticsEventInput {
  occurred_at: string;
  authed: boolean;
}

const DAY = 86_400_000;
export const kstDay = (iso: string) => new Date(Date.parse(iso) + 9 * 3600_000).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const weekStart = (day: string) => {
  const d = new Date(day + 'T00:00:00Z');
  return addDays(day, -((d.getUTCDay() + 6) % 7)); // 월요일 시작(Postgres date_trunc('week'))
};

const countBy = <T,>(xs: T[], key: (x: T) => string) => {
  const m = new Map<string, T[]>();
  for (const x of xs) m.set(key(x), [...(m.get(key(x)) ?? []), x]);
  return m;
};
const distinct = <T,>(xs: T[], key: (x: T) => string) => new Set(xs.map(key)).size;

export function computeReport(all: StoredEvent[], from: string, to: string): AnalyticsReport {
  const withDay = all.map((e) => ({ ...e, day: kstDay(e.occurred_at) }));
  const ev = withDay.filter((e) => e.day >= from && e.day <= to);
  const pv = ev.filter((e) => e.name === 'page_view');
  const sessions = countBy(ev, (e) => e.session_id);
  const visitorsInRange = new Set(ev.map((e) => e.visitor_id));

  const firstDay = new Map<string, string>();
  for (const e of withDay) if (visitorsInRange.has(e.visitor_id) && (!firstDay.has(e.visitor_id) || e.day < firstDay.get(e.visitor_id)!)) firstDay.set(e.visitor_id, e.day);
  const daysByVisitor = new Map<string, Set<string>>();
  for (const e of ev) daysByVisitor.set(e.visitor_id, (daysByVisitor.get(e.visitor_id) ?? new Set()).add(e.day));
  const allDaysByVisitor = new Map<string, Set<string>>();
  for (const e of withDay) allDaysByVisitor.set(e.visitor_id, (allDaysByVisitor.get(e.visitor_id) ?? new Set()).add(e.day));

  const lastRoute = new Map<string, string>();
  for (const [sid, list] of countBy(pv, (e) => e.session_id)) {
    const last = list.slice().sort((a, b) => a.occurred_at.localeCompare(b.occurred_at)).at(-1)!;
    lastRoute.set(sid, last.route!);
  }
  const visitorsWhere = (pred: (e: (typeof ev)[number]) => boolean) => new Set(ev.filter(pred).map((e) => e.visitor_id));
  const signupVisitors = visitorsWhere((e) => e.name === 'signup_complete');
  const recordPage = visitorsWhere((e) => e.name === 'page_view' && e.route === '/visits/new');
  const recordDone = visitorsWhere((e) => e.name === 'visit_create');

  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const byDay = countBy(ev, (e) => e.day);

  const cohort = [...firstDay].filter(([, d]) => d >= from && d <= to).map(([v, d]) => {
    const seen = [...(allDaysByVisitor.get(v) ?? [])];
    const back = (n: number) => seen.some((x) => x >= addDays(d, 1) && x <= addDays(d, n));
    return { week: weekStart(d), d1: back(1), d7: back(7), d30: back(30) };
  });

  return {
    from,
    to,
    overview: {
      visitors: visitorsInRange.size,
      new_visitors: [...firstDay.values()].filter((d) => d >= from).length,
      sessions: sessions.size,
      page_views: pv.length,
      bounce_sessions: [...sessions.values()].filter((l) => l.filter((e) => e.name === 'page_view').length <= 1).length,
      returning_visitors: [...daysByVisitor.values()].filter((s) => s.size >= 2).length,
      signups: signupVisitors.size,
      member_visitors: distinct(ev.filter((e) => e.authed), (e) => e.visitor_id),
    },
    daily: days.map((day) => {
      const l = byDay.get(day) ?? [];
      return {
        day,
        visitors: distinct(l, (e) => e.visitor_id),
        sessions: distinct(l, (e) => e.session_id),
        page_views: l.filter((e) => e.name === 'page_view').length,
        signups: distinct(l.filter((e) => e.name === 'signup_complete'), (e) => e.visitor_id),
      };
    }),
    pages: [...countBy(pv, (e) => e.route!)]
      .map(([route, l]) => ({ route, views: l.length, visitors: distinct(l, (e) => e.visitor_id), exits: [...lastRoute.values()].filter((r) => r === route).length }))
      .sort((a, b) => b.views - a.views || a.route.localeCompare(b.route)),
    features: [...countBy(ev.filter((e) => e.name !== 'page_view'), (e) => e.name)]
      .map(([name, l]) => ({ name: name as AnalyticsReport['features'][number]['name'], count: l.length, visitors: distinct(l, (e) => e.visitor_id) }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    funnels: {
      signup: [
        { step: 'visit', visitors: visitorsWhere((e) => !e.authed).size },
        { step: 'signup_page', visitors: visitorsWhere((e) => e.name === 'page_view' && e.route === '/auth/signup').size },
        { step: 'signup_complete', visitors: signupVisitors.size },
      ],
      record: [
        { step: 'record_page', visitors: recordPage.size },
        { step: 'visit_create', visitors: [...recordPage].filter((v) => recordDone.has(v)).length },
      ],
    },
    retention: [...countBy(cohort, (c) => c.week)]
      .map(([week, l]) => ({ week, visitors: l.length, d1: l.filter((c) => c.d1).length, d7: l.filter((c) => c.d7).length, d30: l.filter((c) => c.d30).length }))
      .sort((a, b) => a.week.localeCompare(b.week)),
    referrers: [...countBy(pv.filter((e) => e.referrer !== 'internal'), (e) => e.referrer)]
      .map(([referrer, l]) => ({ referrer: referrer as AnalyticsReport['referrers'][number]['referrer'], sessions: distinct(l, (e) => e.session_id) }))
      .sort((a, b) => b.sessions - a.sessions || a.referrer.localeCompare(b.referrer)),
    devices: [...countBy(ev, (e) => e.device)]
      .map(([device, l]) => ({ device: device as AnalyticsReport['devices'][number]['device'], visitors: distinct(l, (e) => e.visitor_id) }))
      .sort((a, b) => b.visitors - a.visitors || a.device.localeCompare(b.device)),
  };
}
