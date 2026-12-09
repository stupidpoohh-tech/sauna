/**
 * 탕방 — 장소 중심 발견(DISCOVER). 홈(SEARCH: 지도·조건 검색)과 역할을 나눕니다.
 *  - 콘텐츠의 주인공은 목욕탕입니다. 사람(작성자)은 한줄평 아래 작게만 보입니다.
 *  - 모든 수치는 서버의 공개 집계(discover_saunas·public_reviews)와 공개 디렉터리에서 옵니다.
 *    방문 기반 값은 집계에 동의한 사용자, 장소별 최소 인원 이상일 때만 값이 오며, 없으면 섹션을 숨깁니다.
 *  - 지도·전체 장소 검색은 두지 않습니다(홈). 개인 방문 통계는 표시하지 않습니다(MY).
 * 탭은 추천(최근 한줄평·별점 높은 인기탕)과 한줄평 두 개입니다. 탭과 필터는 URL(?tab=&region=&cat=&sort=&sauna=)에 둡니다.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Bookmark, BookmarkCheck, Flag } from 'lucide-react';
import { api } from '@/lib/api';
import { CATEGORIES, CATEGORY_LABEL, type Category } from '@/lib/types';
import type { DiscoverReview, DiscoverSauna, ReviewSort } from '@/lib/social';
import { provinceOf, regionFromAddress } from '@/lib/domain/normalize';
import { formatDotDate } from '@/lib/domain/dates';
import { useAuth } from '@/stores/auth';
import { PlaceTypeArtwork } from '@/components/PlaceTypeArtwork';
import { categoryLabel, saunaRegion } from '@/components/SaunaBits';
import { ReportSheet } from '@/components/SharedSheets';
import { ProfileAvatar, PublicScore, RatingMarks, usePlanToggle } from '@/components/social/bits';
import { Button, ErrorState, Select } from '@/components/ui';
import { cn } from '@/lib/cn';

// 인기탕·신규탕 탭은 없앴습니다(예전 ?tab=popular·new 주소는 추천으로 열림).
type Tab = 'recommend' | 'reviews';
const TABS: { id: Tab; label: string }[] = [
  { id: 'recommend', label: '추천' },
  { id: 'reviews', label: '한줄평' },
];
const REVIEW_SORT: Record<ReviewSort, string> = { latest: '최신순', rating_high: '평점 높은 순', rating_low: '평점 낮은 순' };

const placeHref = (id: string, tab?: string) => `/explore/saunas/${id}${tab ? `?tab=${tab}` : ''}`;
const regionOf = (s: { region: string | null; address: string | null }) => saunaRegion(s);
/** 시·도 약칭(서버 province_of와 같은 규칙) */
const provinceOfSauna = (s: { region: string | null; address: string | null }) => provinceOf(s.region ?? regionFromAddress(s.address));

function useDirectory() {
  return useQuery({ queryKey: ['saunas', 'discover-directory'], queryFn: () => api.listSaunas({ order: 'recent', limit: 500 }), staleTime: 60_000 });
}
export function DiscoveryPage() {
  const [params, setParams] = useSearchParams();
  const tabs = TABS;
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
        {tab === 'reviews' && <ReviewsTab />}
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

/** 인기 순위 행(행 전체가 상세로 이동). */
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
  const reviews = useQuery({ queryKey: ['discover', 'reviews', 'latest', 'top'], queryFn: () => api.listPublicReviews({ sort: 'latest', limit: 5 }) });
  const rated = useQuery({ queryKey: ['discover', 'saunas', 'rating', 'all', 'top'], queryFn: () => api.discoverSaunas({ metric: 'rating', period: 'all', limit: 8 }) });
  const [reportId, setReportId] = useState<string | null>(null);

  const reviewItems = reviews.data?.items ?? [];
  const ratedItems = rated.data?.items ?? [];
  const loading = reviews.isLoading || rated.isLoading;
  const nothing = !loading && !reviewItems.length && !ratedItems.length && !reviews.error && !rated.error;

  if (nothing)
    return (
      <p className="discover-empty" data-testid="discover-empty">
        아직 공개된 한줄평이나 평점이 없습니다. 한탕주의자들이 공개한 한줄평과 평점 높은 목욕탕이 이곳에 모입니다.
      </p>
    );

  return (
    <>
      {reviews.error ? (
        <SectionError error={reviews.error} onRetry={() => reviews.refetch()} />
      ) : reviews.isLoading ? (
        <Skeleton />
      ) : (
        reviewItems.length > 0 && (
          <Section title="최근 한줄평" caption="새로 등록된 공개 한줄평" testId="discover-recent-reviews">
            <div className="discover-review-stack">
              {reviewItems.map((r) => (
                <ReviewCard key={r.id} r={r} onReport={setReportId} />
              ))}
            </div>
          </Section>
        )
      )}

      {rated.error ? (
        <SectionError error={rated.error} onRetry={() => rated.refetch()} />
      ) : rated.isLoading ? (
        <Skeleton kind="card" rows={2} />
      ) : (
        ratedItems.length > 0 && (
          <Section title="별점 높은 인기탕" caption="평가 3명 이상 · 평균 평점 높은 순" testId="discover-rated">
            <div className="discover-card-grid">
              {ratedItems.map((s) => (
                <PlaceCard key={s.sauna_id} s={toCard(s)} foot={<PublicScore avg={s.avg_rating} count={s.rating_count} size={14} />} />
              ))}
            </div>
          </Section>
        )
      )}
      {reportId && <ReportSheet open onClose={() => setReportId(null)} target="review" targetId={reportId} title="한줄평 신고" />}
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
