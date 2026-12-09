import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useMyAtlas } from '@/hooks/useAtlas';
import { monthSummary } from '@/lib/domain/stats';
import { formatDotDate, WEEKDAY_LABELS, weekdayOf } from '@/lib/domain/dates';
import { visitOrdinals } from '@/lib/domain/places';
import { formatWon } from '@/lib/format';
import { ButtonLink, ErrorState, IconButton, LoadingBlock, PageHeader, RatingDisplay, Stat } from '@/components/ui';
import { cn } from '@/lib/cn';

function shiftMonth(month: string, by: number) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function daysOfMonth(month: string): string[] {
  const [y, m] = month.split('-').map(Number);
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: n }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`);
}

export function CalendarPage() {
  const { atlas, isLoading, error, refetch } = useMyAtlas();
  const [params, setParams] = useSearchParams();
  const today = atlas?.today ?? '';
  const month = /^\d{4}-\d{2}$/.test(params.get('m') ?? '') ? params.get('m')! : today.slice(0, 7);
  const [selected, setSelected] = useState<string | null>(null);
  const setMonth = (m: string) => {
    setSelected(null);
    setParams({ m }, { replace: true });
  };

  const byDay = useMemo(() => {
    const map = new Map<string, { visits: NonNullable<typeof atlas>['data']['visits']; planned: NonNullable<typeof atlas>['data']['wishlists'] }>();
    if (!atlas) return map;
    const get = (d: string) => map.get(d) ?? (map.set(d, { visits: [], planned: [] }), map.get(d)!);
    for (const v of atlas.data.visits) if (v.visit_date.startsWith(month)) get(v.visit_date).visits.push(v);
    for (const w of atlas.data.wishlists) if (w.status === 'planned' && w.planned_date?.startsWith(month)) get(w.planned_date).planned.push(w);
    return map;
  }, [atlas, month]);
  const ordinals = useMemo(() => (atlas ? visitOrdinals(atlas.data.visits) : new Map<string, number>()), [atlas]);

  if (isLoading) return <LoadingBlock className="h-full" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!atlas) return null;

  const days = daysOfMonth(month);
  // Monday-first grid
  const lead = (weekdayOf(days[0]) + 6) % 7;
  const summary = monthSummary(atlas.data.visits, month, today);
  const [y, m] = month.split('-').map(Number);
  const sel = selected ? byDay.get(selected) : null;
  const weekdayHeader = [1, 2, 3, 4, 5, 6, 0];

  return (
    <div className="mx-auto max-w-5xl pb-10">
      <PageHeader eyebrow="Calendar" title="한탕 일지" />
      <div className="calendar-layout lg:grid lg:grid-cols-[1fr_300px] lg:gap-8 lg:px-8">
        <section className="px-5 lg:px-0">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="display text-[22px] num" data-testid="calendar-month">
              {y}년 {m}월
            </h2>
            <div className="flex items-center gap-1">
              <IconButton label="이전 달" onClick={() => setMonth(shiftMonth(month, -1))}>
                <ChevronLeft className="size-5" />
              </IconButton>
              <button type="button" className="h-9 rounded-md px-3 text-[13px] hover:bg-paper" onClick={() => setMonth(today.slice(0, 7))}>
                오늘
              </button>
              <IconButton label="다음 달" onClick={() => setMonth(shiftMonth(month, 1))}>
                <ChevronRight className="size-5" />
              </IconButton>
            </div>
          </div>
          <div className="grid grid-cols-7 border-t border-l border-line text-center" role="grid" aria-label={`${y}년 ${m}월`}>
            {weekdayHeader.map((d) => (
              <div key={d} className={cn('border-r border-b border-line bg-paper/60 py-1.5 text-[12px]', d === 0 ? 'text-danger' : d === 6 ? 'text-water' : 'text-mute')}>
                {WEEKDAY_LABELS[d]}
              </div>
            ))}
            {Array.from({ length: lead }, (_, i) => (
              <div key={`l${i}`} className="border-r border-b border-line bg-paper/30" />
            ))}
            {days.map((d) => {
              const e = byDay.get(d);
              const n = e?.visits.length ?? 0;
              const p = e?.planned.length ?? 0;
              const isToday = d === today;
              return (
                <button
                  key={d}
                  type="button"
                  role="gridcell"
                  aria-selected={selected === d}
                  aria-label={`${Number(d.slice(8))}일${n ? `, 방문 ${n}회` : ''}${p ? `, 한탕 계획 ${p}건` : ''}`}
                  onClick={() => setSelected(selected === d ? null : d)}
                  data-testid={`day-${d}`}
                  data-visits={n}
                  data-planned={p}
                  className={cn('relative flex aspect-square flex-col items-center justify-start gap-1 border-r border-b border-line pt-1.5 sm:aspect-[5/4]', selected === d ? 'bg-pine-soft' : 'hover:bg-paper')}
                >
                  <span className={cn('grid size-6 place-items-center rounded-full text-[13px] num', isToday && 'bg-ink text-surface')}>{Number(d.slice(8))}</span>
                  <span className="flex items-center gap-0.5">
                    {n > 0 && (
                      <span className="grid h-4 min-w-4 place-items-center rounded-sm bg-danger px-1 text-[10px] font-semibold text-white num">{n > 1 ? n : '♨'}</span>
                    )}
                    {p > 0 && <span className="size-3 rounded-full border-[1.5px] border-dashed border-wood" title="한탕 계획" />}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex items-center gap-4 text-[12px] text-mute">
            <span className="flex items-center gap-1.5">
              <span className="size-3 rounded-sm bg-danger" /> 방문 완료
            </span>
            <span className="flex items-center gap-1.5">
              <span className="size-3 rounded-full border-[1.5px] border-dashed border-wood" /> 한탕 계획
            </span>
          </div>


        </section>

        <aside className="calendar-details mt-6 px-5 lg:mt-12 lg:px-0">
          {selected && (
            <div className="mt-5 rounded-md border border-line bg-surface p-4" data-testid="day-detail">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[15px] font-semibold num">
                  {formatDotDate(selected)} ({WEEKDAY_LABELS[weekdayOf(selected)]})
                </p>
                {selected <= today && (
                  <ButtonLink to={`/visits/new?date=${selected}`} size="sm">
                    <Plus className="size-4" /> 이 날 방문 기록
                  </ButtonLink>
                )}
              </div>
              {!sel || (sel.visits.length === 0 && sel.planned.length === 0) ? (
                <p className="text-[13px] text-mute">기록이 없습니다.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {sel.visits.map((v) => {
                    const s = atlas.byPlaceId.get(v.user_place_id);
                    return (
                      <li key={v.id} className="flex items-center justify-between gap-3 py-2.5">
                        <Link to={`/my/saunas/${v.user_place_id}`} className="min-w-0">
                          <span className="block truncate text-[14px] font-medium">{s?.name}</span>
                          <span className="text-[12px] text-mute num">
                            {ordinals.get(v.id) ?? '?'}번째 방문
                            {v.amount != null && ` · ${formatWon(v.amount)}`}
                          </span>
                        </Link>
                        <div className="flex items-center gap-2">
                          {v.rating != null && <RatingDisplay value={v.rating} />}
                          <Link to={`/visits/${v.id}/edit`} className="text-[13px] text-pine">
                            수정
                          </Link>
                        </div>
                      </li>
                    );
                  })}
                  {sel.planned.map((w) => (
                    <li key={w.id} className="flex items-center justify-between gap-3 py-2.5">
                      <Link to={`/my/saunas/${w.user_place_id}`} className="min-w-0">
                        <span className="block truncate text-[14px] font-medium">{atlas.byPlaceId.get(w.user_place_id)?.name}</span>
                        <span className="text-[12px] text-[#8a6a3a]">한탕 계획{w.purpose ? ` · ${w.purpose}` : ''}</span>
                      </Link>
                      <Link to="/my/wishlist" className="text-[13px] text-pine">
                        한탕 계획 보기
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <p className="eyebrow mb-3">{m}월 요약</p>
          <div className="grid grid-cols-2 gap-4" data-testid="month-summary">
            <Stat label="방문 횟수" value={summary.visits} />
            <Stat label="방문 장소" value={summary.places} />
            <Stat label="새로 간 곳" value={summary.newPlaces} />
            <Stat label="지출" value={summary.spendRecorded ? formatWon(summary.spend) : '—'} hint={summary.spendRecorded ? `${summary.spendRecorded}건 기록 기준` : '금액 기록 없음'} />
          </div>
          <p className="mt-4 text-[12px] text-mute">한탕 계획은 방문 횟수와 요약에 포함되지 않습니다.</p>
        </aside>
      </div>
    </div>
  );
}
