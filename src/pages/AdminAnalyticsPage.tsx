/**
 * 관리자 분석 대시보드: 사용 분석(화면·기능·전환·재방문·이탈)과 "개발자에게 하고 싶은 말".
 * 권한은 서버가 정합니다(analytics_report·list_developer_feedback 내부의 is_admin 검사 + RLS).
 */
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '@/lib/api';
import { ROUTE_LABEL } from '@/lib/analytics/route';
import { kstDay } from '@/lib/analytics/report';
import { EVENT_LABEL, FEEDBACK_CATEGORY_LABEL, FEEDBACK_STATUS_LABEL, type AnalyticsReport, type FeedbackRow, type FeedbackStatus } from '@/lib/analytics/types';
import { toast } from '@/stores/toast';
import { Button, EmptyState, ErrorState, LoadingBlock, Notice, PageHeader, Segmented, Stat } from '@/components/ui';

const BAR = '#2870ff';
const GRID = '#e1e4de';
const MUTE = '#7d847d';

const fmt = (n: number) => n.toLocaleString('ko-KR');
const pct = (a: number, b: number) => (b > 0 ? `${(Math.round((a / b) * 1000) / 10).toFixed(1)}%` : '–');
const addDays = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10);

const REFERRER_LABEL: Record<string, string> = { direct: '직접 방문', internal: '사이트 내부', instagram: '인스타그램', kakao: '카카오', naver: '네이버', google: '구글', other: '기타 사이트' };
const DEVICE_LABEL: Record<string, string> = { mobile: '모바일', desktop: 'PC', unknown: '알 수 없음' };

type Range = '7' | '30' | '90';

export function AdminAnalyticsPage() {
  const admin = useQuery({ queryKey: ['isAdmin'], queryFn: () => api.isAdmin() });
  const [tab, setTab] = useState<'analytics' | 'feedback'>('analytics');

  if (admin.isLoading) return <LoadingBlock className="h-full" />;
  if (admin.error) return <ErrorState error={admin.error} onRetry={() => admin.refetch()} />;
  if (!admin.data) return <EmptyState title="관리자만 볼 수 있는 화면입니다" body="관리자 권한은 서버의 관리자 목록으로만 부여됩니다." />;

  return (
    <div className="mx-auto max-w-5xl px-5 pb-12 lg:px-8" data-testid="admin-analytics">
      <PageHeader eyebrow="Admin" title="분석 대시보드" className="px-0 lg:px-0" />
      <p className="mb-4 flex flex-wrap gap-4 text-[14px]">
        <Link to="/admin/reports" className="text-pine underline">신고·수정 제안 →</Link>
        <Link to="/admin/places" className="text-pine underline">장소 정보 관리 →</Link>
      </p>
      <Segmented value={tab} onChange={setTab} ariaLabel="보기" className="mb-5"
        options={[{ value: 'analytics', label: '사용 분석' }, { value: 'feedback', label: '받은 의견' }]} />
      {tab === 'analytics' ? <Analytics /> : <Feedback />}
    </div>
  );
}

// ── 사용 분석 ────────────────────────────────────────────────────────────────
function Analytics() {
  const [range, setRange] = useState<Range>('30');
  const to = kstDay(new Date().toISOString());
  const from = addDays(to, -(Number(range) - 1));
  const q = useQuery({ queryKey: ['analytics', from, to], queryFn: () => api.analyticsReport(from, to), staleTime: 60_000 });

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Segmented size="sm" value={range} onChange={setRange} ariaLabel="기간"
          options={[{ value: '7', label: '최근 7일' }, { value: '30', label: '최근 30일' }, { value: '90', label: '최근 90일' }]} />
        <span className="text-[12px] text-mute num">{from.replace(/-/g, '.')} ~ {to.replace(/-/g, '.')} · 한국 시간</span>
      </div>
      <Notice>
        브라우저 단위 집계이며 계정과 연결하지 않습니다. 검색어·메모·기록 내용·금액·평점은 수집하지 않고, 관리자 화면 이동은 집계에서 뺍니다.
        같은 사람이 다른 기기나 브라우저로 오면 다른 방문자로 셉니다.
      </Notice>
      {q.isLoading ? <LoadingBlock /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data && q.data.overview.visitors === 0 ? (
        <EmptyState title="이 기간에 수집된 기록이 없습니다" body="이벤트 수집을 적용한 뒤 방문이 생기면 여기에 표시됩니다." />
      ) : q.data ? <Report r={q.data} /> : null}
    </div>
  );
}

function Report({ r }: { r: AnalyticsReport }) {
  const o = r.overview;
  const guests = r.funnels.signup[0]?.visitors ?? 0;
  return (
    <>
      <section data-testid="analytics-overview">
        <h2 className="mb-3 text-[15px] font-semibold">핵심 지표</h2>
        <div className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-4">
          <Stat label="방문자" value={fmt(o.visitors)} sub={`신규 ${fmt(o.new_visitors)}`} testId="kpi-visitors" />
          <Stat label="세션" value={fmt(o.sessions)} sub={`세션당 화면 ${o.sessions ? (o.page_views / o.sessions).toFixed(1) : '–'}`} testId="kpi-sessions" />
          <Stat label="화면 보기" value={fmt(o.page_views)} testId="kpi-pageviews" />
          <Stat label="1화면 이탈률" value={pct(o.bounce_sessions, o.sessions)} sub="화면 1개만 보고 떠난 세션" testId="kpi-bounce" />
          <Stat label="재방문율" value={pct(o.returning_visitors, o.visitors)} sub="기간 안에 2일 이상 방문" testId="kpi-returning" />
          <Stat label="가입 전환율" value={pct(o.signups, guests)} sub={`가입 ${fmt(o.signups)} / 비로그인 방문자 ${fmt(guests)}`} testId="kpi-conversion" />
          <Stat label="로그인 방문자" value={fmt(o.member_visitors)} testId="kpi-members" />
        </div>
      </section>

      <DailyChart daily={r.daily} />

      <Section title="화면별 방문과 이탈 지점" note="이탈 = 세션의 마지막 화면. 이탈률 = 이탈 ÷ 화면 보기." testId="analytics-pages">
        <BarTable
          head={['화면', '화면 보기', '방문자', '이탈', '이탈률']}
          rows={r.pages.map((p) => ({ key: p.route, label: ROUTE_LABEL[p.route] ?? p.route, sub: p.route, value: p.views, cells: [fmt(p.views), fmt(p.visitors), fmt(p.exits), pct(p.exits, p.views)] }))}
        />
      </Section>

      <Section title="기능별 이용 빈도" note="요청이 성공한 경우만 셉니다." testId="analytics-features">
        {r.features.length === 0 ? <p className="text-[13px] text-mute">기능 이용 기록이 없습니다.</p> : (
          <BarTable
            head={['기능', '횟수', '이용 방문자', '1인당']}
            rows={r.features.map((f) => ({ key: f.name, label: EVENT_LABEL[f.name] ?? f.name, value: f.count, cells: [fmt(f.count), fmt(f.visitors), f.visitors ? (f.count / f.visitors).toFixed(1) : '–'] }))}
          />
        )}
      </Section>

      <Section title="전환 단계" note="각 단계에 도달한 방문자 수. 단계별 이탈은 바로 앞 단계 대비." testId="analytics-funnels">
        <div className="grid gap-6 md:grid-cols-2">
          <Funnel title="가입" steps={r.funnels.signup.map((s) => ({ label: { visit: '비로그인 방문', signup_page: '회원가입 화면', signup_complete: '가입 완료' }[s.step], n: s.visitors }))} />
          <Funnel title="한탕 기록" steps={r.funnels.record.map((s) => ({ label: { record_page: '기록 화면 진입', visit_create: '기록 저장' }[s.step], n: s.visitors }))} />
        </div>
      </Section>

      <Section title="재방문(첫 방문 주 기준)" note="그 주에 처음 온 방문자 중 첫날 다음 1·7·30일 안에 다시 온 비율. 최근 주는 기간이 덜 지나 낮게 보일 수 있습니다." testId="analytics-retention">
        {r.retention.length === 0 ? <p className="text-[13px] text-mute">이 기간에 처음 온 방문자가 없습니다.</p> : (
          <Table head={['첫 방문 주', '신규 방문자', '1일 내', '7일 내', '30일 내']}
            rows={r.retention.map((w) => [w.week.replace(/-/g, '.') + ' 주', fmt(w.visitors), pct(w.d1, w.visitors), pct(w.d7, w.visitors), pct(w.d30, w.visitors)])} />
        )}
      </Section>

      <div className="grid gap-8 md:grid-cols-2">
        <Section title="유입 경로" note="세션 수 기준. 외부 주소는 분류만 저장합니다.">
          <Table head={['경로', '세션']} rows={r.referrers.map((x) => [REFERRER_LABEL[x.referrer] ?? x.referrer, fmt(x.sessions)])} />
        </Section>
        <Section title="기기">
          <Table head={['기기', '방문자']} rows={r.devices.map((x) => [DEVICE_LABEL[x.device] ?? x.device, fmt(x.visitors)])} />
        </Section>
      </div>
    </>
  );
}

function Section({ title, note, children, testId }: { title: string; note?: string; children: ReactNode; testId?: string }) {
  return (
    <section data-testid={testId}>
      <h2 className="text-[15px] font-semibold">{title}</h2>
      {note && <p className="mt-0.5 mb-3 text-[12px] text-mute">{note}</p>}
      {!note && <div className="mb-3" />}
      {children}
    </section>
  );
}

type Metric = 'visitors' | 'page_views' | 'signups';
const METRIC_LABEL: Record<Metric, string> = { visitors: '방문자', page_views: '화면 보기', signups: '가입' };

function DailyChart({ daily }: { daily: AnalyticsReport['daily'] }) {
  const [metric, setMetric] = useState<Metric>('visitors');
  const [table, setTable] = useState(false);
  const items = daily.map((d) => ({ label: d.day.slice(5).replace('-', '.'), value: d[metric] }));
  return (
    <section data-testid="analytics-daily">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold">일별 추이</h2>
        <div className="flex items-center gap-2">
          <Segmented size="sm" value={metric} onChange={setMetric} ariaLabel="지표" options={(Object.keys(METRIC_LABEL) as Metric[]).map((m) => ({ value: m, label: METRIC_LABEL[m] }))} />
          <Button size="sm" variant="ghost" onClick={() => setTable((v) => !v)}>{table ? '그래프' : '표'}</Button>
        </div>
      </div>
      {table ? (
        <Table head={['날짜', '방문자', '세션', '화면 보기', '가입']} rows={daily.map((d) => [d.day.replace(/-/g, '.'), fmt(d.visitors), fmt(d.sessions), fmt(d.page_views), fmt(d.signups)])} />
      ) : (
        <div className="h-56" role="img" aria-label={`일별 ${METRIC_LABEL[metric]}: ${items.map((i) => `${i.label} ${i.value}`).join(', ')}`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={items} margin={{ top: 8, right: 4, bottom: 0, left: -18 }} barCategoryGap={2}>
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: GRID }} tick={{ fill: MUTE, fontSize: 11 }} minTickGap={16} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: MUTE, fontSize: 11 }} width={40} />
              <Tooltip
                cursor={{ fill: 'rgba(40,112,255,0.08)' }}
                content={({ active, payload, label }) =>
                  active && payload?.length ? (
                    <div className="rounded-md border border-line bg-surface px-2.5 py-1.5 text-[12px] shadow-sm">
                      <span className="text-mute">{label}</span> {METRIC_LABEL[metric]} <span className="font-semibold num">{fmt(Number(payload[0].value))}</span>
                    </div>
                  ) : null
                }
              />
              <Bar dataKey="value" fill={BAR} radius={[4, 4, 0, 0]} maxBarSize={24} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead><tr className="border-b border-line text-left text-[12px] text-mute">{head.map((h, i) => <th key={h} className={`py-2 font-medium ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line/60">{r.map((c, j) => <td key={j} className={`py-2 ${j ? 'num text-right' : ''}`}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** 첫 열에 값 비례 막대를 붙인 표(막대는 보조 표시, 숫자는 옆 열에 그대로). */
function BarTable({ head, rows }: { head: string[]; rows: { key: string; label: string; sub?: string; value: number; cells: string[] }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <Table head={head} rows={rows.map((r) => [
      <div key={r.key} className="min-w-40" title={r.sub}>
        <div>{r.label}</div>
        <div className="mt-1 h-1.5 rounded-full bg-[#eef1f6]"><div className="h-1.5 rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: BAR }} /></div>
      </div>,
      ...r.cells,
    ])} />
  );
}

function Funnel({ title, steps }: { title: string; steps: { label: string; n: number }[] }) {
  const first = steps[0]?.n ?? 0;
  return (
    <div>
      <h3 className="mb-2 text-[14px] font-semibold">{title}</h3>
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={s.label}>
            <div className="flex items-baseline justify-between text-[13px]">
              <span>{i + 1}. {s.label}</span>
              <span className="num"><b>{fmt(s.n)}</b> <span className="text-mute">({pct(s.n, first)})</span></span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-[#eef1f6]"><div className="h-2 rounded-full" style={{ width: `${first ? (s.n / first) * 100 : 0}%`, background: BAR }} /></div>
            {i > 0 && <p className="mt-0.5 text-[12px] text-mute">앞 단계에서 이탈 {pct(Math.max(0, steps[i - 1].n - s.n), steps[i - 1].n)}</p>}
          </li>
        ))}
      </ol>
    </div>
  );
}

// ── 받은 의견 ────────────────────────────────────────────────────────────────
function Feedback() {
  const [status, setStatus] = useState<FeedbackStatus | 'all'>('new');
  const q = useQuery({ queryKey: ['feedback', status], queryFn: () => api.listFeedback(status === 'all' ? null : status) });
  return (
    <div>
      <Segmented size="sm" value={status} onChange={setStatus} ariaLabel="상태" className="mb-4"
        options={[{ value: 'new', label: '새 글' }, { value: 'read', label: '읽음' }, { value: 'done', label: '처리 완료' }, { value: 'all', label: '전체' }]} />
      {q.isLoading ? <LoadingBlock /> : q.error ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : !q.data?.length ? (
        <EmptyState title="받은 의견이 없습니다" body="사용자가 설정 화면의 '개발자에게 하고 싶은 말'로 보낸 글이 여기에 표시됩니다." />
      ) : (
        <ul className="divide-y divide-line" data-testid="feedback-list">{q.data.map((f) => <FeedbackItem key={f.id} f={f} />)}</ul>
      )}
    </div>
  );
}

function FeedbackItem({ f }: { f: FeedbackRow }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const set = async (status: FeedbackStatus) => {
    setBusy(true);
    try {
      await api.setFeedbackStatus(f.id, status);
      await qc.invalidateQueries({ queryKey: ['feedback'] });
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };
  const when = new Date(f.created_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-mute">
        <span className="rounded bg-[#eef1f6] px-1.5 py-0.5 font-medium text-ink">{FEEDBACK_CATEGORY_LABEL[f.category]}</span>
        <span>{FEEDBACK_STATUS_LABEL[f.status]}</span>
        <span>·</span>
        <span className="num">{when}</span>
        <span>·</span>
        <span>{f.display_name ?? '이름 없음'}</span>
      </div>
      <p className="mt-2 whitespace-pre-wrap break-words text-[14px]">{f.message}</p>
      <div className="mt-2 flex gap-2">
        {f.status !== 'read' && <Button size="sm" onClick={() => set('read')} disabled={busy}>읽음으로</Button>}
        {f.status !== 'done' && <Button size="sm" onClick={() => set('done')} disabled={busy}>처리 완료</Button>}
        {f.status !== 'new' && <Button size="sm" variant="ghost" onClick={() => set('new')} disabled={busy}>새 글로</Button>}
      </div>
    </li>
  );
}
