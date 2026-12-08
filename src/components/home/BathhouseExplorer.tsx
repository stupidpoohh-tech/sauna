/**
 * 전국한탕(홈 탐색). 기존 /explore 화면의 검색·시설 유형 필터·지도·목록·장소 등록을 홈으로 옮긴 것입니다.
 * - 검색어·유형·지역·정렬은 URL(?q=&cat=&region=&sort=&type=)에 두고, 지도와 목록이 같은 결과를 씁니다.
 * - 홈 안의 지도는 두 손가락으로 조작(페이지 스크롤과 충돌 방지)하고, 전체화면에서는 한 손가락으로 조작합니다.
 *   전체화면은 같은 지도 인스턴스를 CSS로 확장하므로 검색어·필터·지도 위치가 그대로 유지됩니다.
 * - 위치 권한은 '내 주변'을 누를 때만 요청합니다.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { LocateFixed, Maximize2, Minimize2, Plus, Search, X } from 'lucide-react';
import { api } from '@/lib/api';
import { CATEGORIES, CATEGORY_LABEL, type Category, type SaunaDirectoryRow } from '@/lib/types';
import type { SaunaOrder } from '@/lib/social';
import { AtlasMap, type MapPoint, type MapStatus } from '@/components/map/AtlasMap';
import { PlaceTypeArtwork } from '@/components/PlaceTypeArtwork';
import { categoryLabel, OperatingTag, saunaRegion } from '@/components/SaunaBits';
import { ButtonLink, Chip, EmptyState, ErrorState, IconButton, LoadingBlock, Select } from '@/components/ui';
import { PlanSaveButton, PublicScore } from '@/components/social/bits';
import { UserSearchResults } from '@/components/social/UserSearchResults';
import { useDebounced } from '@/hooks/useDebounced';
import { useMyAtlas } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { provinceOf } from '@/lib/domain/normalize';
import { toast } from '@/stores/toast';
import { cn } from '@/lib/cn';

type Sort = SaunaOrder | 'distance';
const SORT_LABEL: Record<Sort, string> = { name: '이름순', recent: '신규 등록순', distance: '거리순', rating: '공개 평점순', reviews: '평가 수순' };
const PAGE = 30;

function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = Math.PI / 180;
  const x = (b.lng - a.lng) * r * Math.cos(((a.lat + b.lat) / 2) * r);
  const y = (b.lat - a.lat) * r;
  return Math.sqrt(x * x + y * y) * 6371;
}

export function useExploreParams() {
  const [params, setParams] = useSearchParams();
  const set = (patch: Record<string, string | null>) =>
    setParams(
      (p) => {
        const next = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) v ? next.set(k, v) : next.delete(k);
        return next;
      },
      { replace: true, preventScrollReset: true },
    );
  return { params, set };
}

/** 홈의 단일 검색창. 목욕탕·한탕주의자 검색이 같은 입력값을 씁니다. */
export function GlobalSearch() {
  const { params, set } = useExploreParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const debounced = useDebounced(text.trim(), 300);
  useEffect(() => {
    if ((params.get('q') ?? '') !== debounced) set({ q: debounced || null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);
  const external = params.get('q') ?? '';
  useEffect(() => {
    if (external !== text.trim()) setText(external);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [external]);
  const userMode = params.get('type') === 'user';
  return (
    <div className="home-search-wrap">
      <form
        className="home-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          set({ q: text.trim() || null });
          document.getElementById('explorer')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
      >
        <button type="submit" aria-label="검색">
          <Search size={21} />
        </button>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={userMode ? '한탕주의자 검색' : '목욕탕 또는 지역 검색'}
          placeholder={userMode ? '닉네임 또는 아이디로 한탕주의자 찾기' : '어느 목욕탕으로 떠나시겠습니까?'}
          type="search"
          maxLength={40}
          data-testid="home-search"
        />
        {text && (
          <button type="button" aria-label="검색어 지우기" onClick={() => (setText(''), set({ q: null, type: null }))}>
            <X size={18} />
          </button>
        )}
      </form>
      {(text.trim() || userMode) && (
        <div className="search-type" role="tablist" aria-label="검색 대상">
          {[
            ['sauna', '목욕탕'],
            ['user', '한탕주의자'],
          ].map(([v, label]) => (
            <button key={v} type="button" role="tab" aria-selected={(v === 'user') === userMode} onClick={() => set({ type: v === 'user' ? 'user' : null })} data-testid={`search-type-${v}`}>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function BathhouseExplorer() {
  const { params, set } = useExploreParams();
  const user = useAuth((s) => s.user);
  const q = params.get('q') ?? '';
  const category = (params.get('cat') as Category | null) ?? null;
  const region = params.get('region') ?? '';
  const [origin, setOrigin] = useState<{ lat: number; lng: number } | null>(null);
  const requestedSort = (params.get('sort') as Sort | null) ?? 'name';
  const sort: Sort = requestedSort === 'distance' && !origin ? 'name' : requestedSort in SORT_LABEL ? requestedSort : 'name';
  const userMode = params.get('type') === 'user';
  const [full, setFull] = useState(false);
  const [mapStatus, setMapStatus] = useState<MapStatus>('loading');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [locating, setLocating] = useState(false);
  const my = useMyAtlas();

  const order: SaunaOrder = sort === 'distance' ? 'name' : sort;
  const saunas = useQuery({ queryKey: ['saunas', q, category, order], queryFn: () => api.listSaunas({ query: q, category, order }), placeholderData: (p) => p });
  const all = useMemo(() => saunas.data ?? [], [saunas.data]);
  const regions = useMemo(() => [...new Set(all.map((s) => provinceOf(saunaRegion(s)) ?? '지역 미확인'))].sort((a, b) => a.localeCompare(b, 'ko')), [all]);
  const list = useMemo(() => {
    const filtered = region ? all.filter((s) => (provinceOf(saunaRegion(s)) ?? '지역 미확인') === region) : all;
    if (sort !== 'distance' || !origin) return filtered;
    return filtered
      .map((s) => ({ s, d: s.latitude != null ? distanceKm(origin, { lat: s.latitude, lng: s.longitude! }) : Infinity }))
      .sort((a, b) => a.d - b.d)
      .map((x) => x.s);
  }, [all, region, sort, origin]);
  const points: MapPoint[] = useMemo(() => list.filter((s) => s.latitude != null).map((s) => ({ id: s.id, lat: s.latitude!, lng: s.longitude!, title: s.name })), [list]);
  const selected = list.find((s) => s.id === selectedId) ?? null;
  const mine = useMemo(() => new Map((user ? my.atlas?.summaries : [])?.filter((s) => s.place.sauna_id).map((s) => [s.place.sauna_id!, s]) ?? []), [my.atlas, user]);

  useEffect(() => setShown(PAGE), [q, category, region, sort]);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setFull(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [full]);

  const nearMe = () => {
    if (!navigator.geolocation) return toast.error(new Error('이 브라우저는 위치 정보를 지원하지 않습니다. 지역으로 찾아 주세요.'));
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        setOrigin({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        set({ sort: 'distance' });
      },
      (err) => {
        setLocating(false);
        toast.error(new Error(err.code === err.PERMISSION_DENIED ? '위치 권한이 거부되었습니다. 지역 선택이나 검색으로 찾아 주세요.' : '현재 위치를 확인하지 못했습니다.'));
      },
      { timeout: 8000 },
    );
  };

  if (userMode)
    return (
      <section className="explorer" id="explorer" aria-label="한탕주의자 검색 결과">
        <UserSearchResults query={q} />
      </section>
    );

  const filters = (
    <div className="explorer-filters">
      <div className="no-scrollbar explorer-chips" role="group" aria-label="시설 유형">
        <Chip active={!category} onClick={() => set({ cat: null })}>
          전체
        </Chip>
        {CATEGORIES.map((c) => (
          <Chip key={c} active={category === c} onClick={() => set({ cat: category === c ? null : c })}>
            {CATEGORY_LABEL[c]}
          </Chip>
        ))}
      </div>
      <div className="explorer-selects">
        <Select value={region} onChange={(e) => set({ region: e.target.value || null })} aria-label="지역" className="h-9 min-w-0">
          <option value="">전체 지역</option>
          {regions.map((r) => (
            <option key={r}>{r}</option>
          ))}
        </Select>
        <button type="button" className={cn('explorer-near', origin && 'is-on')} onClick={nearMe} disabled={locating} aria-label="내 주변 목욕탕 찾기(위치 권한 요청)">
          <LocateFixed className="size-4" /> {locating ? '확인 중' : '내 주변'}
        </button>
      </div>
    </div>
  );

  return (
    <section className="explorer" id="explorer" aria-labelledby="explorer-title" data-testid="explorer">
      <div className="explorer-head">
        <h2 id="explorer-title">전국한탕</h2>
        <ButtonLink to="/saunas/new" size="sm" variant="ghost">
          <Plus className="size-4" /> 목욕탕 등록
        </ButtonLink>
      </div>
      {filters}
      <div className="explorer-body">
        <div className={cn('explorer-map', full && 'is-full')} data-testid="explorer-map" data-full={full}>
          {full && (
            <div className="explorer-full-bar">
              <IconButton label="전체화면 닫기" onClick={() => setFull(false)}>
                <Minimize2 className="size-5" />
              </IconButton>
              <p className="truncate">
                {q ? `‘${q}’ ` : ''}
                {category ? CATEGORY_LABEL[category] + ' ' : ''}
                {points.length}곳
              </p>
            </div>
          )}
          <AtlasMap points={points} variant="public" selectedId={selectedId} onSelect={setSelectedId} onStatus={setMapStatus} fitKey={`${q}|${category}|${region}`} cooperative={!full} />
          {mapStatus === 'ready' && !full && (
            <button type="button" className="explorer-expand" onClick={() => setFull(true)} aria-label="지도 전체화면" data-testid="map-fullscreen">
              <Maximize2 className="size-4" /> 크게 보기
            </button>
          )}
          {mapStatus === 'error' && (
            <p className="explorer-map-error" data-testid="map-unavailable">
              지도를 불러오지 못했습니다. 아래 목록에서 검색 결과를 볼 수 있습니다.
            </p>
          )}
          {selected && <MarkerSummary s={selected} visits={mine.get(selected.id)?.visitCount ?? 0} onClose={() => setSelectedId(null)} />}
        </div>
        <div className="explorer-list">
          <div className="explorer-list-head">
            <p className="num">
              목욕탕 {list.length.toLocaleString('ko-KR')}곳{list.length > points.length && ` · 위치 미확인 ${list.length - points.length}곳`}
            </p>
            <Select value={sort} onChange={(e) => (e.target.value === 'distance' && !origin ? nearMe() : set({ sort: e.target.value === 'name' ? null : e.target.value }))} aria-label="정렬" className="h-9 w-auto" data-testid="explorer-sort">
              {(Object.keys(SORT_LABEL) as Sort[]).map((k) => (
                <option key={k} value={k}>
                  {SORT_LABEL[k]}
                  {k === 'distance' && !origin ? ' (위치 필요)' : ''}
                </option>
              ))}
            </Select>
          </div>
          {saunas.isLoading ? (
            <LoadingBlock className="min-h-32" />
          ) : saunas.error ? (
            <ErrorState error={saunas.error} onRetry={() => saunas.refetch()} />
          ) : list.length === 0 ? (
            <EmptyState
              title={q || category || region ? '조건에 맞는 목욕탕이 없습니다' : '아직 등록된 목욕탕이 없습니다'}
              body="다른 이름이나 지역으로 찾아보거나, 아직 없는 곳이라면 직접 등록해 주세요."
              action={<ButtonLink to="/saunas/new" variant="primary">목욕탕 등록</ButtonLink>}
            />
          ) : (
            <>
              <ul className="explorer-rows" data-testid="sauna-list">
                {list.slice(0, shown).map((s) => (
                  <SaunaRow key={s.id} s={s} visits={mine.get(s.id)?.visitCount ?? 0} planned={Boolean(mine.get(s.id)?.wishlist)} distance={sort === 'distance' && origin && s.latitude != null ? distanceKm(origin, { lat: s.latitude, lng: s.longitude! }) : null} />
                ))}
              </ul>
              {shown < list.length && (
                <button type="button" className="explorer-more" onClick={() => setShown((n) => n + PAGE)}>
                  {Math.min(PAGE, list.length - shown)}곳 더 보기
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function SaunaRow({ s, visits, planned, distance }: { s: SaunaDirectoryRow; visits: number; planned: boolean; distance: number | null }) {
  return (
    <li>
      <Link to={`/explore/saunas/${s.id}`} className="explorer-row" data-testid="sauna-row">
        <span className={'explorer-art type-' + s.category}>
          <PlaceTypeArtwork category={s.category} size={44} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="explorer-row-title">
            <span className="truncate">{s.name}</span>
            <OperatingTag status={s.operating_status} />
          </span>
          <span className="explorer-row-meta">
            {saunaRegion(s)} · {categoryLabel(s.category)}
            {distance != null && ` · ${distance < 1 ? Math.round(distance * 1000) + 'm' : distance.toFixed(1) + 'km'}`}
          </span>
          <span className="explorer-row-foot">
            <PublicScore avg={s.avg_rating} count={s.review_count} size={13} />
            {visits > 0 && <span className="explorer-badge is-visited">{visits}회 한탕</span>}
            {planned && <span className="explorer-badge">계획</span>}
          </span>
        </span>
      </Link>
    </li>
  );
}

function MarkerSummary({ s, visits, onClose }: { s: SaunaDirectoryRow; visits: number; onClose: () => void }) {
  return (
    <div className="marker-summary" data-testid="selected-sauna">
      <Link to={`/explore/saunas/${s.id}`} className="marker-summary-link">
        <span className={'explorer-art type-' + s.category}>
          <PlaceTypeArtwork category={s.category} size={52} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="eyebrow">{categoryLabel(s.category)}</span>
          <span className="block truncate text-[16px] font-semibold">{s.name}</span>
          <span className="block truncate text-[12px] text-mute">{s.address ?? saunaRegion(s)}</span>
          <span className="mt-1 flex items-center gap-2 text-[12px]">
            <PublicScore avg={s.avg_rating} count={s.review_count} size={13} />
            {s.public_plan_count > 0 && <span className="text-mute num">공개 도면 {s.public_plan_count}</span>}
            {visits > 0 && <span className="explorer-badge is-visited">{visits}회 한탕</span>}
          </span>
        </span>
      </Link>
      <div className="marker-summary-actions">
        <IconButton label="닫기" onClick={onClose}>
          <X className="size-4" />
        </IconButton>
        <PlanSaveButton saunaId={s.id} label="한탕 계획" />
      </div>
    </div>
  );
}
