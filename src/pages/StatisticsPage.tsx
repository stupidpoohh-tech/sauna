/**
 * Personal statistics. Every number is computed from the user's actual visit rows
 * (see lib/domain/stats.ts). Planned visits are never counted.
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useMyAtlas } from '@/hooks/useAtlas';
import { computeStats, type CountItem } from '@/lib/domain/stats';
import { formatDotDate } from '@/lib/domain/dates';
import { formatWon } from '@/lib/format';
import { categoryLabel } from '@/components/SaunaBits';
import { ButtonLink, EmptyState, ErrorState, LoadingBlock, PageHeader, Segmented, Stat } from '@/components/ui';
import { cn } from '@/lib/cn';

const BAR = '#426c61';
const GRID = '#e1e4de';
const MUTE = '#7d847d';

export function StatisticsPage() {
  const { atlas, isLoading, error, refetch } = useMyAtlas();
  const [period, setPeriod] = useState<string>('all');
  const [table, setTable] = useState(false);

  const years = useMemo(() => {
    if (!atlas) return [];
    return [...new Set(atlas.data.visits.filter((v) => v.visit_date <= atlas.today).map((v) => v.visit_date.slice(0, 4)))].sort().reverse();
  }, [atlas]);

  const stats = useMemo(() => {
    if (!atlas) return null;
    const visits = period === 'all' ? atlas.data.visits : atlas.data.visits.filter((v) => v.visit_date.startsWith(period));
    return computeStats({ visits, summaries: atlas.summaries, today: atlas.today, year: period === 'all' ? undefined : Number(period), categoryLabel });
  }, [atlas, period]);

  // Year archive: the 12 months of the chosen year instead of the trailing 12 months.
  const monthly = useMemo<CountItem[]>(() => {
    if (!atlas || !stats) return [];
    if (period === 'all') return stats.monthly;
    const counts = new Array(12).fill(0);
    for (const v of atlas.data.visits) if (v.visit_date.startsWith(period) && v.visit_date <= atlas.today) counts[Number(v.visit_date.slice(5, 7)) - 1]++;
    return counts.map((value, i) => ({ key: `${period}-${String(i + 1).padStart(2, '0')}`, label: `${i + 1}월`, value }));
  }, [atlas, stats, period]);

  if (isLoading) return <LoadingBlock className="h-full" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!atlas || !stats) return null;

  if (stats.totalVisits === 0 && period === 'all')
    return (
      <div className="mx-auto max-w-5xl">
        <PageHeader eyebrow="Statistics" title="한탕 결산" />
        <EmptyState title="아직 통계로 보여 드릴 방문 기록이 없습니다" body="방문을 기록하면 월별·지역별·요일별 통계가 실제 기록으로 계산됩니다." action={<ButtonLink to="/visits/new" variant="primary">방문 기록하기</ButtonLink>} />
      </div>
    );

  const isYear = period !== 'all';
  const placesInPeriod = new Set(atlas.data.visits.filter((v) => (!isYear || v.visit_date.startsWith(period)) && v.visit_date <= atlas.today).map((v) => v.user_place_id)).size;

  return (
    <div className="mx-auto max-w-5xl pb-12">
      <PageHeader eyebrow="Statistics" title={isYear ? `${period}년 사우나 기록` : '한탕 결산'} />
      <div className="no-scrollbar flex items-center gap-2 overflow-x-auto px-5 lg:px-8">
        <Segmented
          size="sm"
          value={period}
          onChange={setPeriod}
          options={[{ value: 'all', label: '전체' }, ...years.map((y) => ({ value: y, label: `${y}년` }))]}
        />
        <label className="ml-auto flex shrink-0 items-center gap-1.5 text-[13px] text-mute">
          <input type="checkbox" checked={table} onChange={(e) => setTable(e.target.checked)} className="accent-pine" /> 표로 보기
        </label>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-5 px-5 sm:grid-cols-4 lg:px-8" data-testid="stats-summary">
        <Stat label={isYear ? `${period}년 방문` : '총 방문'} value={stats.totalVisits} testId="stat-total-visits" />
        <Stat label="방문한 장소" value={placesInPeriod} testId="stat-total-places" />
        <Stat label={isYear ? '새로 간 곳' : `올해 방문`} value={isYear ? stats.newPlacesThisYear : stats.visitsThisYear} testId={isYear ? 'stat-new-places' : 'stat-this-year'} />
        <Stat
          label="월평균 방문"
          value={isYear ? (Math.round((stats.totalVisits / (period === atlas.today.slice(0, 4) ? Number(atlas.today.slice(5, 7)) : 12)) * 10) / 10).toString() : (stats.avgPerMonth ?? '—').toString()}
          hint={stats.firstVisit ? `${formatDotDate(stats.firstVisit)} 첫 기록부터` : undefined}
        />
      </div>

      <div className="mt-8 grid gap-x-10 gap-y-10 px-5 lg:grid-cols-2 lg:px-8">
        <ChartBlock title={isYear ? '월별 방문' : '최근 12개월 방문'} items={monthly} table={table} unit="회" />
        {!isYear && stats.yearly.length > 0 && <ChartBlock title="연도별 방문" items={stats.yearly.map((y) => ({ ...y, label: `${y.label}` }))} table={table} unit="회" testId="chart-yearly" />}
        <ChartBlock title="요일별 방문" items={stats.weekday} table={table} unit="회" />
        <RankBlock title="자주 간 사우나" items={stats.topPlaces.map((t) => ({ key: t.placeId, label: t.name, value: t.value, to: `/my/saunas/${t.placeId}` }))} unit="회" testId="rank-top-places" />
        <RankBlock title="지역별 방문" items={stats.regionVisits} unit="회" />
        <RankBlock title="지역별 방문 장소" items={stats.regionPlaces} unit="곳" />
        <RankBlock title="시설 유형별 방문" items={stats.categoryVisits} unit="회" />
        <RankBlock
          title="만족도가 높은 곳"
          items={stats.topRated.map((t) => ({ key: t.placeId, label: t.name, value: t.value, to: `/my/saunas/${t.placeId}`, note: '장소 평점' }))}
          unit="점"
          max={5}
          empty="평점을 매긴 장소가 없습니다."
        />
        <section>
          <h2 className="mb-3 text-[15px] font-semibold">첫 방문과 재방문</h2>
          <div className="grid grid-cols-2 gap-4">
            <Stat label="첫 방문" value={stats.newVsRevisit.newVisits} hint="처음 간 장소" />
            <Stat label="재방문" value={stats.newVsRevisit.revisits} hint={stats.totalVisits ? `전체의 ${Math.round((stats.newVsRevisit.revisits / stats.totalVisits) * 100)}%` : undefined} />
          </div>
        </section>
        <section>
          <h2 className="mb-3 text-[15px] font-semibold">평면도 작성</h2>
          <div className="grid grid-cols-2 gap-4">
            <Stat label="평면도 있음" value={stats.plans.withPlan} hint="방문한 장소 기준" />
            <Stat label="평면도 없음" value={stats.plans.withoutPlan} />
          </div>
        </section>
        <section className="lg:col-span-2">
          <h2 className="mb-3 text-[15px] font-semibold">지출</h2>
          {stats.spend.recordedVisits === 0 ? (
            <p className="text-[13px] text-mute">금액을 기록한 방문이 없습니다. 금액은 선택 입력이며, 입력한 방문만 합산합니다.</p>
          ) : (
            <>
              <div className="mb-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
                <Stat label="총 지출" value={formatWon(stats.spend.total)} hint={`${stats.spend.recordedVisits}회 기록 기준`} />
                <Stat label="방문당 평균" value={stats.spend.avgPerRecordedVisit != null ? formatWon(stats.spend.avgPerRecordedVisit) : '—'} />
              </div>
              {!isYear && <ChartBlock title="최근 12개월 지출" items={stats.spend.monthly} table={table} unit="원" money />}
            </>
          )}
        </section>
      </div>
      <p className="mt-10 px-5 text-[12px] text-mute lg:px-8">
        통계는 오늘({formatDotDate(atlas.today)})까지 완료된 방문 기록으로 계산합니다. 방문 예정은 포함하지 않습니다. 
      </p>
    </div>
  );
}

function ChartBlock({ title, items, table, unit, money, testId }: { title: string; items: CountItem[]; table: boolean; unit: string; money?: boolean; testId?: string }) {
  const total = items.reduce((s, i) => s + i.value, 0);
  const fmt = (v: number) => (money ? formatWon(v) : `${v}${unit}`);
  return (
    <section data-testid={testId}>
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <span className="text-[12px] text-mute num">합계 {fmt(total)}</span>
      </div>
      {table ? (
        <DataTable items={items} fmt={fmt} />
      ) : total === 0 ? (
        <p className="py-6 text-[13px] text-mute">이 기간에 기록이 없습니다.</p>
      ) : (
        <div className="h-48" role="img" aria-label={`${title}: ${items.map((i) => `${i.label} ${fmt(i.value)}`).join(', ')}`}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={items} margin={{ top: 8, right: 4, bottom: 0, left: -18 }} barCategoryGap={2}>
              <CartesianGrid vertical={false} stroke={GRID} />
              <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: GRID }} tick={{ fill: MUTE, fontSize: 11 }} interval={0} />
              <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: MUTE, fontSize: 11 }} width={money ? 56 : 40} tickFormatter={(v: number) => (money && v >= 10000 ? `${Math.round(v / 1000)}K` : String(v))} />
              <Tooltip
                cursor={{ fill: 'rgba(66,108,97,0.08)' }}
                content={({ active, payload, label }) =>
                  active && payload?.length ? (
                    <div className="rounded-md border border-line bg-surface px-2.5 py-1.5 text-[12px] shadow-sm">
                      <span className="text-mute">{label}</span> <span className="font-semibold num">{fmt(Number(payload[0].value))}</span>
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

function DataTable({ items, fmt }: { items: CountItem[]; fmt: (v: number) => string }) {
  return (
    <table className="w-full text-[13px]">
      <tbody className="divide-y divide-line">
        {items.map((i) => (
          <tr key={i.key}>
            <td className="py-1.5 text-mute">{i.label}</td>
            <td className="py-1.5 text-right num">{fmt(i.value)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type RankItem = { key: string; label: string; value: number; to?: string; note?: string };
function RankBlock({ title, items, unit, max, empty, testId }: { title: string; items: RankItem[]; unit: string; max?: number; empty?: string; testId?: string }) {
  const top = max ?? Math.max(1, ...items.map((i) => i.value));
  const shown = items.slice(0, 8);
  return (
    <section data-testid={testId}>
      <h2 className="mb-3 text-[15px] font-semibold">{title}</h2>
      {shown.length === 0 ? (
        <p className="text-[13px] text-mute">{empty ?? '기록이 없습니다.'}</p>
      ) : (
        <ul className="space-y-2.5">
          {shown.map((i) => {
            const label = i.to ? (
              <Link to={i.to} className="truncate hover:text-pine">
                {i.label}
              </Link>
            ) : (
              <span className="truncate">{i.label}</span>
            );
            return (
              <li key={i.key} className="grid grid-cols-[minmax(0,7.5rem)_1fr_auto] items-center gap-3 text-[13px]" title={i.note ? `${i.label} · ${i.value}${unit} · ${i.note}` : `${i.label} · ${i.value}${unit}`}>
                {label}
                <span className="h-2.5 overflow-hidden rounded-r-[4px] bg-paper">
                  <span className={cn('block h-full rounded-r-[4px] bg-pine')} style={{ width: `${Math.max(2, (i.value / top) * 100)}%` }} />
                </span>
                <span className="num text-right" data-value={i.value}>
                  {i.value}
                  <span className="text-mute">{unit}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {items.length > shown.length && <p className="mt-2 text-[12px] text-mute">외 {items.length - shown.length}개</p>}
    </section>
  );
}
