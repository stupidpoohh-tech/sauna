import { SaunaIllustration } from '@/components/SaunaIllustration';
import { BathSprite } from '@/components/BathSprite';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { List, Map as MapIcon, Plus, Search, X } from 'lucide-react';
import { api } from '@/lib/api';
import { CATEGORIES, CATEGORY_LABEL, type Category, type SaunaDirectoryRow } from '@/lib/types';
import type { MapStatus } from '@/components/map/AtlasMap';
import { facilitySummary } from '@/lib/floorplan/ops';
import { AtlasMap, MapUnavailableNotice, type MapPoint } from '@/components/map/AtlasMap';
import { ButtonLink, Chip, EmptyState, ErrorState, IconButton, LoadingBlock, RatingDisplay, Segmented } from '@/components/ui';
import { PlanThumb } from '@/components/plan/PlanSvg';
import { Logo } from '@/components/layout/AppShell';
import { categoryLabel, OperatingTag, saunaRegion, WishlistButton } from '@/components/SaunaBits';
import { zoneLabel } from '@/lib/floorplan/types';

function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = window.setTimeout(() => setD(v), ms);
    return () => window.clearTimeout(t);
  }, [v, ms]);
  return d;
}

export function ExplorePage() {
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const q = useDebounced(text, 250);
  const category = (params.get('cat') as Category | null) ?? null;
  const [view, setView] = useState<'map' | 'list'>('map');
  const [mapStatus, setMapStatus] = useState<MapStatus>('loading');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    const next = new URLSearchParams(params);
    if (q) next.set('q', q);
    else next.delete('q');
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const saunas = useQuery({ queryKey: ['saunas', q, category], queryFn: () => api.listSaunas({ query: q, category }), placeholderData: (p) => p });
  const recent = useQuery({ queryKey: ['pubs', 'recent'], queryFn: () => api.listRecentPublications(8) });

  const mapOk = mapStatus === 'ready' || mapStatus === 'loading';
  const effectiveView = mapOk ? view : 'list';
  const list = saunas.data ?? [];
  const points: MapPoint[] = useMemo(() => list.filter((s) => s.latitude != null).map((s) => ({ id: s.id, lat: s.latitude!, lng: s.longitude!, title: s.name })), [list]);
  const selected = list.find((s) => s.id === selectedId) ?? null;

  const setCategory = (c: Category | null) => {
    const next = new URLSearchParams(params);
    if (c) next.set('cat', c);
    else next.delete('cat');
    setParams(next, { replace: true });
  };

  return (
    <div className="flex h-full flex-col">
      <div className="z-10 border-b border-line bg-surface/95 px-4 pt-3 pb-2 backdrop-blur lg:px-8 lg:pt-6">
        <div className="explore-heading mb-3 flex items-center justify-between gap-2 lg:hidden">
          <div className="flex min-w-0 items-center gap-1"><Logo /><BathSprite name="mascot" size={48} /></div>
          <ButtonLink to="/saunas/new" size="sm" variant="ghost">
            <Plus className="size-4" /> 사우나 등록
          </ButtonLink>
        </div>
        <div className="flex items-center gap-2">
          <label className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-mute" />
            <input
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="어느 목욕탕으로 떠나시겠습니까?"
              className="h-11 w-full rounded-lg border border-pine bg-surface pr-9 pl-9 text-[15px] placeholder:text-mute/70 focus:border-pine focus:outline-none"
              aria-label="사우나 또는 지역 검색"
              type="search"
            />
            {text && (
              <button type="button" aria-label="검색어 지우기" className="absolute top-1/2 right-2 -translate-y-1/2 p-1 text-mute" onClick={() => setText('')}>
                <X className="size-4" />
              </button>
            )}
          </label>
          {mapOk && (
            <Segmented
              ariaLabel="보기 방식"
              value={view}
              onChange={setView}
              options={[
                { value: 'map', label: <MapIcon className="size-4" aria-label="지도" /> },
                { value: 'list', label: <List className="size-4" aria-label="목록" /> },
              ]}
            />
          )}
          <span className="hidden shrink-0 lg:block">
            <ButtonLink to="/saunas/new" size="md">
              <Plus className="size-4" /> 사우나 등록
            </ButtonLink>
          </span>
        </div>
        <div className="atlas-filters no-scrollbar -mx-4 mt-2 flex gap-1.5 overflow-x-auto px-4 lg:mx-0 lg:px-0" role="group" aria-label="시설 유형">
          <Chip active={!category} onClick={() => setCategory(null)}>
            전체
          </Chip>
          {CATEGORIES.map((c) => (
            <Chip key={c} active={category === c} onClick={() => setCategory(category === c ? null : c)}>
              {CATEGORY_LABEL[c]}
            </Chip>
          ))}
        </div>
      </div>

      {effectiveView === 'map' ? (
        <div className="relative min-h-0 flex-1">
          <AtlasMap points={points} variant="public" selectedId={selectedId} onSelect={setSelectedId} onStatus={setMapStatus} fitKey={`${q}|${category}`} />
          {selected && <SelectedSaunaCard sauna={selected} onClose={() => setSelectedId(null)} />}
          {!selected && list.length > 0 && points.length < list.length && (
            <div className="absolute inset-x-3 bottom-3 rounded-md bg-surface/95 px-3 py-2 text-[12px] text-mute shadow-float lg:right-auto lg:max-w-sm">
              위치가 확인되지 않은 {list.length - points.length}곳은 목록 보기에서 확인할 수 있습니다.
            </div>
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="px-4 pt-3 lg:px-8">
            <MapUnavailableNotice status={mapStatus} />
          </div>
          {!q && !category && (recent.data?.length ?? 0) > 0 && (
            <section className="pt-4">
              <h2 className="mb-2 px-4 text-[15px] font-semibold lg:px-8">최근 공개된 평면도</h2>
              <div className="no-scrollbar flex gap-3 overflow-x-auto px-4 pb-1 lg:px-8">
                {recent.data!.map((p) => (
                  <Link key={p.id} to={`/explore/plans/${p.id}`} className="w-44 shrink-0">
                    <PlanThumb plan={p.public_canvas_data} className="aspect-[5/4] overflow-hidden rounded-md border border-line" title={p.title} />
                    <p className="mt-1.5 truncate text-[13px] font-medium">{p.sauna?.name ?? p.title}</p>
                    <p className="truncate text-[12px] text-mute">{[p.floor, zoneLabel(p.zone)].filter(Boolean).join(' · ')} · {p.author?.display_name}</p>
                  </Link>
                ))}
              </div>
            </section>
          )}
          {saunas.isLoading ? (
            <LoadingBlock />
          ) : saunas.error ? (
            <ErrorState error={saunas.error} onRetry={() => saunas.refetch()} />
          ) : list.length === 0 ? (
            q || category ? (
              <EmptyState title="검색 결과가 없습니다" body="다른 이름이나 지역으로 찾아보거나, 아직 없는 곳이라면 직접 등록해 주세요." action={<ButtonLink to="/saunas/new" variant="primary">사우나 등록</ButtonLink>} />
            ) : (
              <EmptyState
                icon={<BathSprite name="mascot" size={112} />}
                title="아직 등록된 사우나가 없습니다"
                body="다녀온 사우나를 처음으로 등록해 보세요. 등록된 곳은 모든 사용자가 탐색할 수 있습니다."
                action={<ButtonLink to="/saunas/new" variant="primary">사우나 등록</ButtonLink>}
              />
            )
          ) : (
            <ul className="divide-y divide-line px-4 pt-3 lg:px-8" data-testid="sauna-list">
              {list.map((s) => (
                <SaunaRow key={s.id} s={s} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function SaunaRow({ s }: { s: SaunaDirectoryRow }) {
  return (
    <li>
      <Link to={`/explore/saunas/${s.id}`} className="flex items-center gap-3 py-3.5"><SaunaIllustration id={s.id} name={s.name} category={s.category} size={44}/>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-[15px] font-medium">{s.name}</p>
            <OperatingTag status={s.operating_status} />
          </div>
          <p className="mt-0.5 truncate text-[13px] text-mute">
            {saunaRegion(s)} · {categoryLabel(s.category)}
            {s.latitude == null && ' · 위치 미확인'}
          </p>
          {s.address && <p className="mt-0.5 truncate text-[12px] text-mute/80">{s.address}</p>}
        </div>
        <div className="shrink-0 text-right text-[12px] text-mute">
          <p className="num">평면도 {s.public_plan_count}</p>
          <RatingDisplay value={s.avg_rating} count={s.review_count || undefined} className="text-[12px]" />
        </div>
      </Link>
    </li>
  );
}

function SelectedSaunaCard({ sauna, onClose }: { sauna: SaunaDirectoryRow; onClose: () => void }) {
  const pubs = useQuery({ queryKey: ['pubs', sauna.id, 'helpful'], queryFn: () => api.listPublications(sauna.id, 'helpful'), enabled: sauna.public_plan_count > 0 });
  const top = pubs.data?.[0];
  const facilities = top ? facilitySummary(top.public_canvas_data.objects).slice(0, 5) : [];
  return (
    <div className="atlas-ticket absolute inset-x-3 bottom-3 z-20 rounded-lg border border-line bg-surface p-4 shadow-float lg:right-auto lg:w-[380px]" data-testid="selected-sauna">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <SaunaIllustration id={sauna.id} name={sauna.name} category={sauna.category} size={64}/><p className="eyebrow">{categoryLabel(sauna.category)}</p>
          <p className="truncate text-[17px] font-semibold">{sauna.name}</p>
          <p className="truncate text-[13px] text-mute">{sauna.address ?? saunaRegion(sauna)}</p>
        </div>
        <IconButton label="닫기" onClick={onClose} className="-mt-1 -mr-2">
          <X className="size-4" />
        </IconButton>
      </div>
      <div className="mt-3 flex items-center gap-4 text-[13px]">
        <span className="num">공개 탕 도면 {sauna.public_plan_count}</span>
        <RatingDisplay value={sauna.avg_rating} count={sauna.review_count || undefined} />
      </div>
      {top ? <Link to={'/explore/plans/'+top.id}><PlanThumb plan={top.public_canvas_data} title={top.title} className="mt-2 h-20 overflow-hidden rounded-md" /></Link> : sauna.public_plan_count === 0 && <p className="text-xs text-mute">도면 미등록</p>}
      {facilities.length > 0 && <p className="mt-1.5 truncate text-[12px] text-mute">{facilities.map((f) => `${f.label} ${f.count}`).join(' · ')}</p>}
      <div className="mt-4 flex gap-2">
        <ButtonLink to={`/explore/saunas/${sauna.id}`} variant="primary" className="flex-1">
          상세보기
        </ButtonLink>
        <ButtonLink to={`/visits/new?sauna=${sauna.id}`}>한탕 완료</ButtonLink>
        <WishlistButton saunaId={sauna.id} />
      </div>
    </div>
  );
}

