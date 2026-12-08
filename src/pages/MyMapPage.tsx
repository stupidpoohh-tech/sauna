import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Plus, SlidersHorizontal, Star, X } from 'lucide-react';
import { useMyAtlas } from '@/hooks/useAtlas';
import type { KakaoStatus } from '@/lib/kakao/kakao';
import { config } from '@/lib/config';
import type { PlaceSummary } from '@/lib/domain/places';
import { formatDotDate } from '@/lib/domain/dates';
import { provinceOf } from '@/lib/domain/normalize';
import { CATEGORIES, CATEGORY_LABEL, type Category } from '@/lib/types';
import { AtlasMap, MapUnavailableNotice, type MapPoint } from '@/components/map/AtlasMap';
import { PlanThumb } from '@/components/plan/PlanSvg';
import { ButtonLink, Chip, EmptyState, ErrorState, IconButton, LoadingBlock, Select, Sheet, Stat, Button } from '@/components/ui';
import { categoryLabel } from '@/components/SaunaBits';
import { markerSize } from '@/lib/domain/places';

interface Filters {
  period: 'all' | 'year' | 'month';
  year: string;
  month: string; // YYYY-MM
  region: string;
  category: Category | '';
  show: 'all' | 'visited' | 'planned' | 'favorite';
  plan: 'any' | 'with' | 'without';
}

export function MyMapPage() {
  const { atlas, isLoading, error, refetch } = useMyAtlas();
  const [mapStatus, setMapStatus] = useState<KakaoStatus>(config.kakaoConfigured ? 'loading' : 'unconfigured');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [f, setF] = useState<Filters>({ period: 'all', year: '', month: '', region: '', category: '', show: 'all', plan: 'any' });

  const filtered = useMemo(() => {
    if (!atlas) return [] as (PlaceSummary & { periodCount: number })[];
    const inPeriod = (d: string) => (f.period === 'year' ? d.startsWith(f.year) : f.period === 'month' ? d.startsWith(f.month) : true);
    const counts = new Map<string, number>();
    for (const v of atlas.data.visits) if (v.visit_date <= atlas.today && inPeriod(v.visit_date)) counts.set(v.user_place_id, (counts.get(v.user_place_id) ?? 0) + 1);
    return atlas.summaries
      .map((s) => ({ ...s, periodCount: f.period === 'all' ? s.visitCount : (counts.get(s.place.id) ?? 0) }))
      .filter((s) => (f.period === 'all' ? s.visitCount > 0 || s.wishlist : s.periodCount > 0 || (f.show === 'planned' && s.wishlist)))
      .filter((s) => (f.show === 'visited' ? s.periodCount > 0 : f.show === 'planned' ? Boolean(s.wishlist) : f.show === 'favorite' ? s.isFavorite : true))
      .filter((s) => !f.region || provinceOf(s.region) === f.region)
      .filter((s) => !f.category || s.category === f.category)
      .filter((s) => (f.plan === 'with' ? s.plans.length > 0 : f.plan === 'without' ? s.plans.length === 0 : true));
  }, [atlas, f]);

  if (isLoading) return <LoadingBlock className="h-full" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!atlas) return null;

  const visited = atlas.summaries.filter((s) => s.visitCount > 0);
  const year = atlas.today.slice(0, 4);
  const totalVisits = visited.reduce((a, s) => a + s.visitCount, 0);
  const plansCount = atlas.data.plans.length;
  const points: MapPoint[] = filtered.filter((s) => s.hasLocation).map((s) => ({ id: s.place.id, lat: s.lat!, lng: s.lng!, title: s.name, count: s.periodCount, planned: Boolean(s.wishlist), favorite: s.isFavorite }));
  const unlocated = filtered.filter((s) => !s.hasLocation);
  const selected = filtered.find((s) => s.place.id === selectedId) ?? null;
  const mapOk = mapStatus === 'ready' || mapStatus === 'loading';
  const years = [...new Set(atlas.data.visits.map((v) => v.visit_date.slice(0, 4)))].sort().reverse();
  const regions = [...new Set(atlas.summaries.map((s) => provinceOf(s.region)).filter(Boolean) as string[])].sort();
  const activeFilters = (f.period !== 'all' ? 1 : 0) + (f.region ? 1 : 0) + (f.category ? 1 : 0) + (f.show !== 'all' ? 1 : 0) + (f.plan !== 'any' ? 1 : 0);

  if (atlas.summaries.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center px-6">
        <EmptyState
          title="아직 기록이 없습니다"
          body="다녀온 사우나를 기록하면 이 지도가 방문 횟수만큼 채워집니다. 예전에 메모해 둔 기록이 있다면 한 번에 가져올 수도 있습니다."
          action={
            <div className="flex flex-col gap-2 sm:flex-row">
              <ButtonLink to="/visits/new" variant="primary">
                <Plus className="size-4" /> 첫 방문 기록하기
              </ButtonLink>
              <ButtonLink to="/my/import">기존 기록 가져오기</ButtonLink>
              <ButtonLink to="/explore" variant="ghost">
                사우나 탐색
              </ButtonLink>
            </div>
          }
        />
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line bg-surface px-4 pt-3 pb-3 lg:px-8 lg:pt-6">
        <div className="flex items-end justify-between gap-3">
          <div className="grid flex-1 grid-cols-4 gap-3" data-testid="my-summary">
            <Stat label="방문 장소" value={visited.length} />
            <Stat label="누적 방문" value={totalVisits} />
            <Stat label={`${year}년 방문`} value={visited.reduce((a, s) => a + s.visitsThisYear, 0)} />
            <Stat label="평면도" value={plansCount} />
          </div>
          <IconButton label="지도 필터" onClick={() => setFiltersOpen(true)} active={activeFilters > 0} className="relative">
            <SlidersHorizontal className="size-5" />
            {activeFilters > 0 && <span className="absolute top-1 right-1 size-2 rounded-full bg-pine" />}
          </IconButton>
        </div>
      </div>

      {mapOk ? (
        <div className="relative min-h-0 flex-1">
          <AtlasMap points={points} variant="personal" selectedId={selectedId} onSelect={setSelectedId} onStatus={setMapStatus} fitKey={JSON.stringify(f)} />
          <MapLegend />
          {selected ? (
            <PlaceCard s={selected} onClose={() => setSelectedId(null)} />
          ) : unlocated.length > 0 ? (
            <Link to="/my/collection" className="absolute inset-x-3 bottom-3 rounded-md bg-surface/95 px-3 py-2 text-[12px] text-mute shadow-float lg:right-auto lg:max-w-sm">
              위치 미확인 장소 {unlocated.length}곳은 지도에 표시되지 않습니다 · 컬렉션에서 보기
            </Link>
          ) : null}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3 lg:px-8">
          <MapUnavailableNotice status={mapStatus} />
          <ul className="mt-3 divide-y divide-line" data-testid="my-place-list">
            {filtered
              .slice()
              .sort((a, b) => b.periodCount - a.periodCount || a.name.localeCompare(b.name, 'ko'))
              .map((s) => (
                <li key={s.place.id}>
                  <Link to={`/my/saunas/${s.place.id}`} className="flex items-center gap-3 py-3">
                    <CountMarker count={s.periodCount} planned={Boolean(s.wishlist)} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 truncate text-[15px] font-medium">
                        {s.name}
                        {s.isFavorite && <Star className="size-3.5 fill-wood text-wood" />}
                      </span>
                      <span className="block truncate text-[12px] text-mute">
                        {s.address ?? s.region ?? '위치 미확인'} · {categoryLabel(s.category)}
                      </span>
                    </span>
                    <span className="text-right text-[12px] text-mute num">{s.lastVisit ? formatDotDate(s.lastVisit) : s.wishlist ? '방문 예정' : ''}</span>
                  </Link>
                </li>
              ))}
          </ul>
          {filtered.length === 0 && <EmptyState title="조건에 맞는 장소가 없습니다" />}
        </div>
      )}

      <Sheet
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="지도 필터"
        footer={
          <div className="flex justify-between">
            <Button variant="ghost" onClick={() => setF({ period: 'all', year: '', month: '', region: '', category: '', show: 'all', plan: 'any' })}>
              초기화
            </Button>
            <Button variant="primary" onClick={() => setFiltersOpen(false)}>
              적용
            </Button>
          </div>
        }
      >
        <div className="space-y-5">
          <div>
            <p className="mb-2 text-[13px] font-medium">기간</p>
            <div className="flex flex-wrap gap-1.5">
              <Chip active={f.period === 'all'} onClick={() => setF({ ...f, period: 'all' })}>
                전체 기간
              </Chip>
              {years.map((y) => (
                <Chip key={y} active={f.period === 'year' && f.year === y} onClick={() => setF({ ...f, period: 'year', year: y })}>
                  {y}년
                </Chip>
              ))}
            </div>
            <label className="mt-2 flex items-center gap-2 text-[13px]">
              월별
              <input
                type="month"
                value={f.period === 'month' ? f.month : ''}
                onChange={(e) => setF({ ...f, period: e.target.value ? 'month' : 'all', month: e.target.value })}
                className="h-9 rounded-md border border-line-strong px-2"
                aria-label="월 선택"
              />
            </label>
          </div>
          <div>
            <p className="mb-2 text-[13px] font-medium">표시</p>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['all', '전체'],
                  ['visited', '방문 장소'],
                  ['planned', '방문 예정'],
                  ['favorite', '즐겨찾기'],
                ] as const
              ).map(([v, l]) => (
                <Chip key={v} active={f.show === v} onClick={() => setF({ ...f, show: v })}>
                  {l}
                </Chip>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-[13px] font-medium">
              지역
              <Select className="mt-1.5" value={f.region} onChange={(e) => setF({ ...f, region: e.target.value })}>
                <option value="">전체</option>
                {regions.map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </Select>
            </label>
            <label className="block text-[13px] font-medium">
              시설 유형
              <Select className="mt-1.5" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as Category | '' })}>
                <option value="">전체</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABEL[c]}
                  </option>
                ))}
              </Select>
            </label>
          </div>
          <div>
            <p className="mb-2 text-[13px] font-medium">평면도</p>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  ['any', '전체'],
                  ['with', '제작함'],
                  ['without', '아직 없음'],
                ] as const
              ).map(([v, l]) => (
                <Chip key={v} active={f.plan === v} onClick={() => setF({ ...f, plan: v })}>
                  {l}
                </Chip>
              ))}
            </div>
          </div>
        </div>
      </Sheet>
    </div>
  );
}

export function CountMarker({ count, planned }: { count: number; planned?: boolean }) {
  const visited = count > 0;
  const s = visited ? markerSize(count, 30, 44) : 30;
  return (
    <span className="relative grid shrink-0 place-items-center" style={{ width: 44, height: 44 }}>
      <span
        className="grid place-items-center rounded-full text-[13px] font-semibold num"
        style={{ width: s, height: s, background: visited ? '#304F46' : '#fff', color: visited ? '#fff' : '#304F46', border: visited ? 'none' : '2px solid #304F46' }}
      >
        {visited ? count : ''}
      </span>
      {planned && visited && <span className="absolute top-0.5 right-0.5 size-3 rounded-full border-2 border-pine-deep bg-white" title="방문 예정" />}
    </span>
  );
}

function MapLegend() {
  return (
    <div className="absolute top-3 left-3 z-10 flex gap-3 rounded-md bg-surface/95 px-2.5 py-1.5 text-[11px] text-mute shadow-float">
      <span className="flex items-center gap-1">
        <span className="size-3 rounded-full bg-pine-deep" /> 방문
      </span>
      <span className="flex items-center gap-1">
        <span className="size-3 rounded-full border-2 border-pine-deep bg-white" /> 예정
      </span>
      <span className="flex items-center gap-1">
        <span className="text-wood">★</span> 즐겨찾기
      </span>
    </div>
  );
}

function PlaceCard({ s, onClose }: { s: PlaceSummary; onClose: () => void }) {
  return (
    <div className="absolute inset-x-3 bottom-3 z-20 rounded-lg border border-line bg-surface p-3 shadow-float lg:right-auto lg:w-[400px]" data-testid="my-place-card">
      <div className="flex gap-3">
        <Link to={`/my/saunas/${s.place.id}`} className="w-24 shrink-0">
          <PlanThumb plan={s.plans[0]?.canvas_data} category={s.category} className="aspect-square overflow-hidden rounded-md border border-line" />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="truncate text-[16px] font-semibold">{s.name}</p>
            <IconButton label="닫기" onClick={onClose} className="-mt-1.5 -mr-1.5 size-8">
              <X className="size-4" />
            </IconButton>
          </div>
          <p className="truncate text-[12px] text-mute">{s.address ?? s.region}</p>
          <dl className="mt-1.5 grid grid-cols-3 gap-1 text-[12px] num">
            <div>
              <dt className="text-mute">방문</dt>
              <dd className="font-semibold">{s.visitCount}회</dd>
            </div>
            <div>
              <dt className="text-mute">처음</dt>
              <dd>{s.firstVisit ? formatDotDate(s.firstVisit).slice(2) : '—'}</dd>
            </div>
            <div>
              <dt className="text-mute">최근</dt>
              <dd>{s.lastVisit ? formatDotDate(s.lastVisit).slice(2) : '—'}</dd>
            </div>
          </dl>
        </div>
      </div>
      <div className="mt-3 flex gap-2">
        <ButtonLink to={`/visits/new?place=${s.place.id}`} variant="primary" size="sm" className="flex-1">
          <Plus className="size-4" /> 방문 기록 추가
        </ButtonLink>
        <ButtonLink to={`/my/saunas/${s.place.id}`} size="sm" className="flex-1">
          상세 보기
        </ButtonLink>
      </div>
    </div>
  );
}
