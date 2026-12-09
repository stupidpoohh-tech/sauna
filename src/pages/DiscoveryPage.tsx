/**
 * 탕방 — 장소 중심 발견(DISCOVER). 홈(SEARCH: 지도·조건 검색)과 역할을 나눕니다.
 *  - 콘텐츠의 주인공은 목욕탕입니다. 사람(작성자)은 한줄평 아래 작게만 보입니다.
 *  - 모든 수치는 서버의 공개 집계(discover_saunas·public_reviews)와 공개 디렉터리에서 옵니다.
 *    방문 기반 값은 집계에 동의한 사용자, 장소별 최소 인원 이상일 때만 값이 오며, 없으면 섹션을 숨깁니다.
 *  - 지도·전체 장소 검색은 두지 않습니다(홈). 개인 방문 통계는 표시하지 않습니다(MY).
 * 탭과 필터는 URL(?tab=&metric=&period=&region=&cat=&sort=&sauna=)에 둡니다.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Bookmark, BookmarkCheck, Flag } from 'lucide-react';
import { api } from '@/lib/api';
import { CATEGORIES, CATEGORY_LABEL, type Category, type SaunaDirectoryRow } from '@/lib/types';
import type { DiscoverMetric, DiscoverPeriod, DiscoverReview, DiscoverSauna, ReviewSort } from '@/lib/social';
import { provinceOf, regionFromAddress } from '@/lib/domain/normalize';
import { formatDotDate } from '@/lib/domain/dates';
import { useAuth } from '@/stores/auth';
import { PlaceTypeArtwork } from '@/components/PlaceTypeArtwork';
import { PlanThumb } from '@/components/plan/PlanSvg';
import { categoryLabel, saunaRegion } from '@/components/SaunaBits';
import { ReportSheet } from '@/components/SharedSheets';
import { ProfileAvatar, PublicScore, RatingMarks, usePlanToggle } from '@/components/social/bits';
import { Button, ErrorState, Select } from '@/components/ui';
import { cn } from '@/lib/cn';

type Tab = 'recommend' | 'popular' | 'reviews' | 'new';
const TABS: { id: Tab; label: string }[] = [
  { id: 'recommend', label: '추천' },
  { id: 'popular', label: '인기탕' },
  { id: 'reviews', label: '한줄평' },
  { id: 'new', label: '신규탕' },
];
const METRIC_LABEL: Record<DiscoverMetric, string> = {
  visitors: '최근 방문자 많은 순',
  visits: '방문 기록 많은 순',
  rating: '평균 평점 높은 순',
  ratings: '공개 평가 많은 순',
  reviews: '공개 한줄평 많은 순',
  revisit: '재방문율 높은 순',
};
const METRIC_ORDER: DiscoverMetric[] = ['visitors', 'visits', 'rating', 'ratings', 'reviews', 'revisit'];
const PERIOD_LABEL: Record<DiscoverPeriod, string> = { '7d': '최근 7일', '30d': '최근 30일', all: '전체 기간' };
const PERIOD_METRICS: DiscoverMetric[] = ['visitors', 'visits'];
const REVIEW_SORT: Record<ReviewSort, string> = { latest: '최신순', rating_high: '평점 높은 순', rating_low: '평점 낮은 순' };

const placeHref = (id: string, tab?: string) => `/explore/saunas/${id}${tab ? `?tab=${tab}` : ''}`;
const regionOf = (s: { region: string | null; address: string | null }) => saunaRegion(s);
/** 시·도 약칭(서버 province_of와 같은 규칙) */
const provinceOfSauna = (s: { region: string | null; address: string | null }) => provinceOf(s.region ?? regionFromAddress(s.address));
const isActive = (s: Pick<SaunaDirectoryRow, 'operating_status'>) => s.operating_status !== 'closed' && s.operating_status !== 'relocated';

function useDirectory() {
  return useQuery({ queryKey: ['saunas', 'discover-directory'], queryFn: () => api.listSaunas({ order: 'recent', limit: 500 }), staleTime: 60_000 });
}
function useMetrics() {
  return useQuery({ queryKey: ['discover', 'metrics'], queryFn: () => api.discoverMetrics(), staleTime: 60_000 });
}

export function DiscoveryPage() {
  const [params, setParams] = useSearchParams();
  const metrics = useMetrics();
  const popularOn = metrics.data ? METRIC_ORDER.some((m) => metrics.data![m]) : false;
  const tabs = TABS.filter((t) => t.id !== 'popular' || popularOn);
  const requested = params.get('tab') as Tab | null;
  const tab: Tab = tabs.some((t) => t.id === requested) ? requested! : 'recommend';
  const setTab = (t: Tab) =>
    setParams(
      (p) => {
        const next = new URLSearchParams();
        if (t !== 'recommend') next.set('tab', t);
        // 지역·유형은 탭을 옮겨도 유지
        for (const k of ['region', 'cat']) if (p.get(k)) next.set(k, p.get(k)!);
        return next;
      },
      { preventScrollReset: true },
    );

  return (
    <div className="discover-page" data-testid="discover">
      <header className="discover-header">
        <p className="eyebrow">SAUNA ALERT · DISCOVER</p>
        <h1>탕방</h1>
      </header>
      <div className="discover-tabs" role="tablist" aria-label="탕방 분류">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)} data-testid={`discover-tab-${t.id}`}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="discover-body">
        {tab === 'recommend' && <RecommendTab />}
        {tab === 'popular' && <PopularTab available={metrics.data} />}
        {tab === 'reviews' && <ReviewsTab />}
        {tab === 'new' && <NewTab />}
      </div>
    </div>
  );
}

// ── 공용 조각 ──────────────────────────────────────────────────────────────
export function Section({ title, caption, children, testId, className }: { title: string; caption?: ReactNode; children: ReactNode; testId?: string; className?: string }) {
  return (
    <section className={cn('discover-section', className)} data-testid={testId}>
      <div className="discover-section-head">
        <h2>{title}</h2>
        {caption && <p>{caption}</p>}
      </div>
      {children}
    </section>
  );
}

function SectionError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return <ErrorState error={error} onRetry={onRetry} className="discover-error" />;
}

function Skeleton({ rows = 3, kind = 'row' }: { rows?: number; kind?: 'row' | 'card' }) {
  return (
    <div className={kind === 'card' ? 'discover-card-grid' : ''} aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={kind === 'card' ? 'discover-skel-card' : 'discover-skel-row'} />
      ))}
    </div>
  );
}

function Chips<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="discover-chips" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={value === o.id} onClick={() => onChange(o.id)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** 지역·유형 필터(공개 디렉터리에 실제로 있는 값만). */
function PlaceFilters({ extra }: { extra?: ReactNode }) {
  const [params, setParams] = useSearchParams();
  const dir = useDirectory();
  const region = params.get('region') ?? '';
  const cat = (params.get('cat') ?? '') as Category | '';
  const regions = useMemo(() => [...new Set((dir.data ?? []).map(provinceOfSauna).filter((r): r is string => Boolean(r)))].sort((a, b) => a.localeCompare(b, 'ko')), [dir.data]);
  const cats = useMemo(() => CATEGORIES.filter((c) => (dir.data ?? []).some((s) => s.category === c)), [dir.data]);
  const set = (k: string, v: string) =>
    setParams(
      (p) => {
        if (v) p.set(k, v);
        else p.delete(k);
        return p;
      },
      { preventScrollReset: true, replace: true },
    );
  return (
    <div className="discover-filters">
      {extra}
      <Select value={region} onChange={(e) => set('region', e.target.value)} aria-label="지역" className="h-9 w-auto" data-testid="discover-region">
        <option value="">전체 지역</option>
        {regions.map((r) => (
          <option key={r}>{r}</option>
        ))}
      </Select>
      <Select value={cat} onChange={(e) => set('cat', e.target.value)} aria-label="시설 유형" className="h-9 w-auto" data-testid="discover-category">
        <option value="">전체 유형</option>
        {cats.map((c) => (
          <option key={c} value={c}>
            {CATEGORY_LABEL[c]}
          </option>
        ))}
      </Select>
    </div>
  );
}

function useFilters() {
  const [params] = useSearchParams();
  return { region: params.get('region') || null, category: (params.get('cat') || null) as Category | null };
}

function metricValue(s: DiscoverSauna, m: DiscoverMetric): string | null {
  switch (m) {
    case 'visitors':
      return s.recent_visitors != null ? `기록한 방문자 ${s.recent_visitors.toLocaleString('ko-KR')}명` : null;
    case 'visits':
      return s.visit_count != null ? `방문 기록 ${s.visit_count.toLocaleString('ko-KR')}회` : null;
    case 'revisit':
      return s.revisit_rate != null ? `재방문 ${s.revisit_rate}%` : null;
    case 'ratings':
      return `공개 평가 ${s.rating_count.toLocaleString('ko-KR')}명`;
    case 'reviews':
      return `공개 한줄평 ${s.review_count.toLocaleString('ko-KR')}개`;
    default:
      return null;
  }
}

/** 인기 순위 행(행 전체가 상세로 이동). */
function RankRow({ rank, s, metric }: { rank: number; s: DiscoverSauna; metric: DiscoverMetric }) {
  const value = metricValue(s, metric);
  return (
    <li>
      <Link to={placeHref(s.sauna_id)} className="discover-rank-row" data-testid="rank-row">
        <span className={cn('discover-rank num', rank === 1 && 'is-first')}>{String(rank).padStart(2, '0')}</span>
        <span className={'explorer-art type-' + s.category}>
          <PlaceTypeArtwork category={s.category} size={52} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="discover-place-name">{s.name}</span>
          <span className="discover-place-meta">
            {regionOf(s)} · {categoryLabel(s.category)}
          </span>
          <span className="discover-rank-foot">
            {value && <span className="num">{value}</span>}
            <PublicScore avg={s.avg_rating} count={s.rating_count} size={14} />
          </span>
        </span>
      </Link>
    </li>
  );
}

function SaveIcon({ saunaId, name }: { saunaId: string; name: string }) {
  const p = usePlanToggle(saunaId);
  return (
    <button
      type="button"
      className={cn('discover-save', p.planned && 'is-saved')}
      aria-pressed={p.planned}
      aria-label={p.planned ? `${name} 한탕 계획에서 빼기` : `${name} 한탕 계획에 저장`}
      disabled={p.pending || !p.ready}
      onClick={p.toggle}
      data-testid="discover-save"
    >
      {p.planned ? <BookmarkCheck className="size-[18px]" /> : <Bookmark className="size-[18px]" />}
    </button>
  );
}

/** 공용 유형 그림 기반 장소 카드(도감 카드 디자인 재사용, 도감 번호·완료 도장 없음). 카드 링크와 저장 버튼은 형제 요소입니다. */
export function PlaceCard({ s, foot, wide }: { s: { id: string; name: string; category: Category; region: string | null; address: string | null }; foot?: ReactNode; wide?: boolean }) {
  return (
    <div className={cn('discover-card', wide && 'is-wide')} data-testid="discover-card">
      <Link to={placeHref(s.id)} className="discover-card-link">
        <div className="dex-card-art">
          <PlaceTypeArtwork category={s.category} size={72} />
        </div>
        <div className="dex-card-body">
          <h3>{s.name}</h3>
          <p>
            {regionOf(s)} · {categoryLabel(s.category)}
          </p>
          {foot && <div className="dex-card-foot">{foot}</div>}
        </div>
      </Link>
      <SaveIcon saunaId={s.id} name={s.name} />
    </div>
  );
}

const toCard = (s: DiscoverSauna) => ({ id: s.sauna_id, name: s.name, category: s.category, region: s.region, address: s.address });

/** 장소 중심 한줄평 카드. 목욕탕명이 1차, 평점·본문이 2차, 작성자·날짜가 3차 정보입니다. */
function ReviewCard({ r, onReport }: { r: DiscoverReview; onReport?: (id: string) => void }) {
  const user = useAuth((s) => s.user);
  const href = placeHref(r.sauna_id, 'reviews');
  const date = r.updated_at.slice(0, 10) !== r.created_at.slice(0, 10) ? `${formatDotDate(r.updated_at)} 수정` : formatDotDate(r.created_at);
  const author = (
    <>
      <ProfileAvatar avatarKey={r.author_avatar} size={24} />
      <span>{r.author_name}</span>
    </>
  );
  return (
    <article className="discover-review" data-testid="discover-review">
      <Link to={href} className="discover-review-head">
        <span className="min-w-0">
          <span className="discover-place-name">{r.sauna_name}</span>
          <span className="discover-place-meta">
            {regionOf({ region: r.sauna_region, address: r.sauna_address })} · {categoryLabel(r.sauna_category)}
          </span>
        </span>
        <RatingMarks value={r.rating} size={15} />
      </Link>
      <Link to={href} className="discover-review-body">
        {r.content}
      </Link>
      <footer className="discover-review-foot">
        {r.author_username ? (
          <Link to={`/users/${r.author_username}`} className="discover-author" data-testid="discover-author-link">
            {author}
          </Link>
        ) : (
          <span className="discover-author">{author}</span>
        )}
        <span className="num">{date}</span>
        {user && !r.is_mine && onReport && (
          <button type="button" className="discover-report" onClick={() => onReport(r.id)} aria-label={`${r.sauna_name} 한줄평 신고`}>
            <Flag className="size-3.5" />
          </button>
        )}
      </footer>
    </article>
  );
}

// ── 추천 ──────────────────────────────────────────────────────────────────
function RecommendTab() {
  const trending = useQuery({ queryKey: ['discover', 'saunas', 'visitors', '30d', 'top'], queryFn: () => api.discoverSaunas({ metric: 'visitors', period: '30d', limit: 5 }) });
  const reviews = useQuery({ queryKey: ['discover', 'reviews', 'latest', 'top'], queryFn: () => api.listPublicReviews({ sort: 'latest', limit: 3 }) });
  const rated = useQuery({ queryKey: ['discover', 'saunas', 'rating', 'all', 'top'], queryFn: () => api.discoverSaunas({ metric: 'rating', period: 'all', limit: 8 }) });
  const revisit = useQuery({ queryKey: ['discover', 'saunas', 'revisit', 'all', 'top'], queryFn: () => api.discoverSaunas({ metric: 'revisit', period: 'all', limit: 4 }) });
  const dir = useDirectory();
  const plans = useQuery({ queryKey: ['sharedPlans', 'recent', 4], queryFn: () => api.listRecentSharedPlans(4) });
  const [reportId, setReportId] = useState<string | null>(null);

  // 같은 장소를 여러 섹션에 반복해 많아 보이게 하지 않습니다(앞 섹션에 나온 곳은 뒤 섹션에서 뺌).
  const trendIds = new Set((trending.data?.items ?? []).map((s) => s.sauna_id));
  const ratedItems = (rated.data?.items ?? []).filter((s) => !trendIds.has(s.sauna_id));
  const shown = new Set([...trendIds, ...ratedItems.map((s) => s.sauna_id)]);
  const revisitItems = (revisit.data?.items ?? []).filter((s) => !shown.has(s.sauna_id));
  revisitItems.forEach((s) => shown.add(s.sauna_id));
  const fresh = (dir.data ?? []).filter((s) => isActive(s) && !shown.has(s.id)).slice(0, 4);

  const hasTrend = (trending.data?.items.length ?? 0) > 0;
  const hasReviews = (reviews.data?.items.length ?? 0) > 0;
  const loading = trending.isLoading || reviews.isLoading || rated.isLoading || dir.isLoading;
  const nothing = !loading && !hasTrend && !hasReviews && !ratedItems.length && !revisitItems.length && !fresh.length && !(plans.data?.length ?? 0) && !trending.error && !reviews.error && !rated.error && !dir.error;

  if (nothing)
    return (
      <p className="discover-empty" data-testid="discover-empty">
        아직 공개된 한줄평이나 등록된 목욕탕이 없습니다. 한탕주의자들이 공개한 평가와 새로 등록된 목욕탕이 이곳에 모입니다.
      </p>
    );

  return (
    <>
      {(trending.isLoading || reviews.isLoading || hasTrend || hasReviews || trending.error || reviews.error) && (
        <div className={cn('discover-duo', hasTrend && hasReviews && 'is-split')}>
          {trending.error ? (
            <SectionError error={trending.error} onRetry={() => trending.refetch()} />
          ) : trending.isLoading ? (
            <Skeleton />
          ) : (
            hasTrend && (
              <Section title="요즘 뜨는 탕" caption="최근 30일 · 한탕주의보 기록 기준(방문 통계 집계에 동의한 한탕주의자, 실제 혼잡도 아님)" testId="discover-trending">
                <ol className="discover-rank-list">
                  {trending.data!.items.map((s, i) => (
                    <RankRow key={s.sauna_id} rank={i + 1} s={s} metric="visitors" />
                  ))}
                </ol>
              </Section>
            )
          )}
          {reviews.error ? (
            <SectionError error={reviews.error} onRetry={() => reviews.refetch()} />
          ) : reviews.isLoading ? (
            <Skeleton />
          ) : (
            hasReviews && (
              <Section title="최근 한줄평" testId="discover-recent-reviews">
                <div className="discover-review-stack">
                  {reviews.data!.items.map((r) => (
                    <ReviewCard key={r.id} r={r} onReport={setReportId} />
                  ))}
                </div>
              </Section>
            )
          )}
        </div>
      )}

      {rated.error ? (
        <SectionError error={rated.error} onRetry={() => rated.refetch()} />
      ) : (
        ratedItems.length > 0 && (
          <Section title="한탕주의자들의 추천" caption="평가 3명 이상 · 평균 평점 높은 순" testId="discover-rated">
            <div className="discover-card-grid">
              {ratedItems.map((s) => (
                <PlaceCard key={s.sauna_id} s={toCard(s)} foot={<PublicScore avg={s.avg_rating} count={s.rating_count} size={14} />} />
              ))}
            </div>
          </Section>
        )
      )}

      {dir.error ? (
        <SectionError error={dir.error} onRetry={() => dir.refetch()} />
      ) : dir.isLoading ? (
        <Skeleton kind="card" rows={2} />
      ) : (
        fresh.length > 0 && (
          <Section title="새롭게 발견된 탕" caption="한탕주의보에 최근 등록된 목욕탕(개업일과 무관)" testId="discover-new">
            <NewList items={fresh} />
          </Section>
        )
      )}

      {revisitItems.length > 0 && (
        <Section title="다시 찾는 탕" caption="방문 통계 집계에 동의한 방문자 중 2회 이상 방문한 비율 · 방문자 5명 이상인 곳만" testId="discover-revisit">
          <div className="discover-card-grid">
            {revisitItems.map((s) => (
              <PlaceCard key={s.sauna_id} s={toCard(s)} foot={<span className="num text-mute">재방문 {s.revisit_rate}%</span>} />
            ))}
          </div>
        </Section>
      )}

      {(plans.data?.length ?? 0) > 0 && (
        <Section title="최근 고쳐진 탕 도면" caption="한탕주의자들이 함께 고치는 층별 공동 도면" testId="discover-plans">
          <div className="discover-card-grid">
            {plans.data!.map((p) => (
              <Link key={p.id} to={`/explore/saunas/${p.sauna_id}?tab=plans`} className="discover-plan" data-testid="discover-plan">
                <div className="discover-plan-thumb">
                  <PlanThumb plan={p.canvas_data} category={p.sauna?.category as Category | undefined} title={p.title} />
                </div>
                <div className="dex-card-body">
                  <h3>{p.sauna?.name ?? '목욕탕'}</h3>
                  <p>{[p.floor, p.title].filter(Boolean).join(' · ')}</p>
                  <p className="num">{p.version}판{p.updated_by_name && ` · ${p.updated_by_name}`}</p>
                </div>
              </Link>
            ))}
          </div>
        </Section>
      )}
      {reportId && <ReportSheet open onClose={() => setReportId(null)} target="review" targetId={reportId} title="한줄평 신고" />}
    </>
  );
}

/** 신규 장소: 1곳이면 가로형 카드, 2곳 이상이면 그리드. */
function NewList({ items }: { items: SaunaDirectoryRow[] }) {
  if (items.length === 1) return <PlaceCard s={items[0]} wide foot={<span className="text-mute num">{formatDotDate(items[0].created_at)} 등록</span>} />;
  return (
    <div className="discover-card-grid">
      {items.map((s) => (
        <PlaceCard key={s.id} s={s} foot={<span className="text-mute num">{formatDotDate(s.created_at)} 등록</span>} />
      ))}
    </div>
  );
}

// ── 인기탕 ────────────────────────────────────────────────────────────────
function PopularTab({ available }: { available?: Record<DiscoverMetric, boolean> }) {
  const [params, setParams] = useSearchParams();
  const { region, category } = useFilters();
  const metrics = METRIC_ORDER.filter((m) => available?.[m]);
  const requested = params.get('metric') as DiscoverMetric | null;
  const metric = requested && metrics.includes(requested) ? requested : metrics[0];
  const periodParam = params.get('period') as DiscoverPeriod | null;
  const period: DiscoverPeriod = PERIOD_METRICS.includes(metric) ? (periodParam && periodParam in PERIOD_LABEL ? periodParam : '30d') : 'all';
  const set = (k: string, v: string | null) =>
    setParams(
      (p) => {
        if (v) p.set(k, v);
        else p.delete(k);
        return p;
      },
      { preventScrollReset: true, replace: true },
    );
  const list = useInfiniteQuery({
    queryKey: ['discover', 'saunas', metric, period, region, category],
    enabled: Boolean(metric),
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.discoverSaunas({ metric, period, region, category, offset: pageParam, limit: 20 }),
    getNextPageParam: (last, pages) => {
      const n = pages.reduce((a, p) => a + p.items.length, 0);
      return n < last.total && last.items.length ? n : undefined;
    },
  });
  if (!metric) return null;
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <>
      <div className="discover-controls">
        <Select value={metric} onChange={(e) => set('metric', e.target.value)} aria-label="인기 기준" className="h-9 w-auto" data-testid="popular-metric">
          {metrics.map((m) => (
            <option key={m} value={m}>
              {METRIC_LABEL[m]}
            </option>
          ))}
        </Select>
        {PERIOD_METRICS.includes(metric) && (
          <Chips label="기간" value={period} options={(Object.keys(PERIOD_LABEL) as DiscoverPeriod[]).map((id) => ({ id, label: PERIOD_LABEL[id] }))} onChange={(v) => set('period', v === '30d' ? null : v)} />
        )}
      </div>
      <PlaceFilters />
      <p className="discover-note">
        {PERIOD_METRICS.includes(metric) || metric === 'revisit'
          ? `${metric === 'revisit' ? '전체 기간' : PERIOD_LABEL[period]} · 방문 통계 집계에 동의한 한탕주의자 기록 기준, 방문자 5명 이상인 목욕탕만 표시합니다.`
          : metric === 'rating'
            ? '방문이 확인된 평가 3명 이상인 목욕탕의 평균입니다(평점 비공개 포함, 기간 구분 없음).'
            : '공개된 평가 기준입니다(기간 구분 없음).'}
      </p>
      {list.error ? (
        <SectionError error={list.error} onRetry={() => list.refetch()} />
      ) : list.isLoading ? (
        <Skeleton rows={5} />
      ) : items.length === 0 ? (
        <p className="discover-empty">이 조건에서 공개할 수 있는 집계가 아직 없습니다.</p>
      ) : (
        <ol className="discover-rank-list" data-testid="popular-list">
          {items.map((s, i) => (
            <RankRow key={s.sauna_id} rank={i + 1} s={s} metric={metric} />
          ))}
        </ol>
      )}
      {list.hasNextPage && (
        <div className="discover-more">
          <Button size="sm" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
            더 보기
          </Button>
        </div>
      )}
    </>
  );
}

// ── 한줄평 ────────────────────────────────────────────────────────────────
function ReviewsTab() {
  const [params, setParams] = useSearchParams();
  const { region, category } = useFilters();
  const dir = useDirectory();
  const sort = (params.get('sort') as ReviewSort | null) && params.get('sort')! in REVIEW_SORT ? (params.get('sort') as ReviewSort) : 'latest';
  const saunaId = params.get('sauna') || null;
  const [reportId, setReportId] = useState<string | null>(null);
  const set = (k: string, v: string | null) =>
    setParams(
      (p) => {
        if (v) p.set(k, v);
        else p.delete(k);
        return p;
      },
      { preventScrollReset: true, replace: true },
    );
  // 목욕탕별 필터는 공개 한줄평이 있는 곳만(한줄평 결과를 좁히는 용도, 전체 장소 검색 아님)
  const reviewed = (dir.data ?? []).filter((s) => (s.public_review_count ?? 0) > 0).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  const list = useInfiniteQuery({
    queryKey: ['discover', 'reviews', sort, region, category, saunaId],
    initialPageParam: 0,
    queryFn: ({ pageParam }) => api.listPublicReviews({ sort, region, category, saunaId, offset: pageParam, limit: 10 }),
    getNextPageParam: (last, pages) => {
      const n = pages.reduce((a, p) => a + p.items.length, 0);
      return n < last.total && last.items.length ? n : undefined;
    },
  });
  // 페이지 경계에서 같은 리뷰가 두 번 오지 않도록 id로 한 번 더 거릅니다.
  const items = [...new Map((list.data?.pages.flatMap((p) => p.items) ?? []).map((r) => [r.id, r])).values()];
  return (
    <>
      <PlaceFilters
        extra={
          <>
            <Select value={sort} onChange={(e) => set('sort', e.target.value === 'latest' ? null : e.target.value)} aria-label="한줄평 정렬" className="h-9 w-auto" data-testid="discover-review-sort">
              {(Object.keys(REVIEW_SORT) as ReviewSort[]).map((k) => (
                <option key={k} value={k}>
                  {REVIEW_SORT[k]}
                </option>
              ))}
            </Select>
            {reviewed.length > 1 && (
              <Select value={saunaId ?? ''} onChange={(e) => set('sauna', e.target.value || null)} aria-label="목욕탕" className="h-9 w-auto max-w-[12rem]" data-testid="discover-review-sauna">
                <option value="">전체 목욕탕</option>
                {reviewed.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </>
        }
      />
      {sort !== 'latest' && <p className="discover-note">평점을 공개하지 않은 한줄평은 평점순 정렬에서 뒤에 놓입니다.</p>}
      {list.error ? (
        <SectionError error={list.error} onRetry={() => list.refetch()} />
      ) : list.isLoading ? (
        <Skeleton rows={3} />
      ) : items.length === 0 ? (
        <p className="discover-empty">{region || category || saunaId ? '이 조건에 맞는 공개 한줄평이 없습니다.' : '아직 공개된 한줄평이 없습니다. 한줄평은 다녀온 목욕탕의 상세 화면에서 남길 수 있습니다.'}</p>
      ) : (
        <div className="discover-review-grid" data-testid="discover-review-list">
          {items.map((r) => (
            <ReviewCard key={r.id} r={r} onReport={setReportId} />
          ))}
        </div>
      )}
      {list.hasNextPage && (
        <div className="discover-more">
          <Button size="sm" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
            한줄평 더 보기
          </Button>
        </div>
      )}
      <p className="discover-note">날짜는 한줄평을 공개하거나 고친 날입니다. 방문 날짜는 공개되지 않습니다.</p>
      {reportId && <ReportSheet open onClose={() => setReportId(null)} target="review" targetId={reportId} title="한줄평 신고" />}
    </>
  );
}

// ── 신규탕 ────────────────────────────────────────────────────────────────
const NEW_PAGE = 24;
function NewTab() {
  const dir = useDirectory();
  const { region, category } = useFilters();
  const [shown, setShown] = useState(NEW_PAGE);
  const items = (dir.data ?? []).filter((s) => isActive(s) && (!category || s.category === category) && (!region || provinceOfSauna(s) === region));
  return (
    <>
      <PlaceFilters />
      <p className="discover-note">한탕주의보에 등록된 순서입니다. 실제 개업일과는 관계없습니다.</p>
      {dir.error ? (
        <SectionError error={dir.error} onRetry={() => dir.refetch()} />
      ) : dir.isLoading ? (
        <Skeleton kind="card" rows={4} />
      ) : items.length === 0 ? (
        <p className="discover-empty">{region || category ? '이 조건으로 등록된 목욕탕이 없습니다.' : '아직 등록된 목욕탕이 없습니다.'}</p>
      ) : (
        <div data-testid="discover-new-list">
          <NewList items={items.slice(0, shown)} />
        </div>
      )}
      {items.length > shown && (
        <div className="discover-more">
          <Button size="sm" onClick={() => setShown((n) => n + NEW_PAGE)}>
            더 보기
          </Button>
        </div>
      )}
    </>
  );
}
