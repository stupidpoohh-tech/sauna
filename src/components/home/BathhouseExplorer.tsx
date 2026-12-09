/**
 * 전국한탕(홈 탐색). 기존 /explore 화면의 검색·시설 유형 필터·지도·목록·장소 등록을 홈으로 옮긴 것입니다.
 * - 검색 조건은 하나의 URL 상태(?q=&f=&price=&op=&am=&region=&district=&sort=&type=)에 두고, 상단 속성 토글·상세 필터·지도·목록이 같은 값을 씁니다.
 * - 시설 필터는 핵심 속성 4개(여성전용·프라이빗·노천탕·불가마)의 독립 토글(AND)입니다. 대표 유형(category)은 에셋 표시에만 쓰고 걸러내지 않습니다.
 * - 속성·편의시설·가격대·영업 조건은 서버(sauna_directory)에서 걸러서 지도와 목록이 같은 결과를 씁니다. '있음'으로 확인된 장소만 조회합니다.
 * - 홈 안의 지도는 두 손가락으로 조작(페이지 스크롤과 충돌 방지)하고, 전체화면에서는 한 손가락으로 조작합니다.
 *   전체화면은 같은 지도 인스턴스를 CSS로 확장하므로 검색어·필터·지도 위치가 그대로 유지됩니다.
 * - 위치 권한은 '내 주변'을 누를 때만 요청합니다.
 * - PC(1024px 이상)에서는 왼쪽 목록이 지금 지도에 보이는 범위의 목욕탕만 보여 줍니다(이동·확대 시 갱신).
 *   그보다 좁은 화면은 처음 몇 곳만 보이고 ‘더 보기’로 펼칩니다.
 */
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { LocateFixed, Maximize2, Minimize2, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { SaunaDirectoryRow } from '@/lib/types';
import type { SaunaListOrder } from '@/lib/api/types';
import { AMENITIES, FEATURES, PRICE_BANDS, repPriceText, type AmenityKey, type FeatureKey, type PriceBand } from '@/lib/placeInfo';
import { AtlasMap, type MapPoint, type MapStatus, type MapView } from '@/components/map/AtlasMap';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { PlaceTypeArtwork } from '@/components/PlaceTypeArtwork';
import { categoryLabel, FeatureTags, OperatingTag, saunaRegion } from '@/components/SaunaBits';
import { Button, ButtonLink, Chip, EmptyState, ErrorState, IconButton, LoadingBlock, Select, Sheet } from '@/components/ui';
import { PlanSaveButton, PublicScore } from '@/components/social/bits';
import { UserSearchResults } from '@/components/social/UserSearchResults';
import { useDebounced } from '@/hooks/useDebounced';
import { track } from '@/lib/analytics/tracker';
import { useMyAtlas } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { provinceOf } from '@/lib/domain/normalize';
import { toast } from '@/stores/toast';
import { cn } from '@/lib/cn';

type Sort = SaunaListOrder | 'distance';
const SORT_LABEL: Record<Sort, string> = { name: '이름순', distance: '거리순', price_asc: '기본 목욕료 낮은 순', price_desc: '기본 목욕료 높은 순', rating: '평균 평점순', reviews: '평가 수순', recent: '신규 등록순' };
const OPS = [
  ['open', '현재 영업 중'],
  ['24h', '24시간'],
  ['resv', '예약제'],
] as const;
type Op = (typeof OPS)[number][0];
const PAGE = 30;
/** 좁은 화면에서 처음 보이는 수와 ‘더 보기’ 한 번에 늘어나는 수 */
const MOBILE_FIRST = 5;
const MOBILE_STEP = 10;

const inView = (v: MapView, s: SaunaDirectoryRow) =>
  s.latitude != null && s.longitude != null && s.latitude >= v.south && s.latitude <= v.north && (v.west <= v.east ? s.longitude >= v.west && s.longitude <= v.east : s.longitude >= v.west || s.longitude <= v.east);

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
    // 검색어 자체는 기록하지 않습니다. 빈 검색창에서 새로 검색을 시작할 때 1건만 셉니다.
    if (debounced && !(params.get('q') ?? '')) track('search', { target: params.get('type') === 'user' ? 'profile' : 'sauna' });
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
            <button key={v} type="button" role="tab" aria-selected={(v === 'user') === userMode} onClick={() => set({ type: v === 'user' ? 'user' : null, q: text.trim() || null })} data-testid={`search-type-${v}`}>
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 전국한탕 검색 조건(URL 단일 상태). 상단 토글과 상세 필터가 같은 값을 읽고 씁니다. */
export function useExploreFilters() {
  const { params, set } = useExploreParams();
  const list = <T extends string>(k: string, allowed: readonly T[]) => (params.get(k) ?? '').split(',').filter((x): x is T => (allowed as readonly string[]).includes(x));
  const features = list<FeatureKey>('f', FEATURES.map((f) => f[0]));
  const amenities = list<AmenityKey>('am', AMENITIES.map((a) => a[0]));
  const bands = list<string>('price', ['1', '2', '3', '4', '5']).map(Number) as PriceBand[];
  const ops = list<Op>('op', OPS.map((o) => o[0]));
  const region = params.get('region') ?? '';
  const district = params.get('district') ?? '';
  const toggle = <T extends string | number>(k: string, cur: T[], v: T) => {
    // 필터 종류만 셉니다(가격대는 구간 값 대신 'price').
    if (!cur.includes(v)) track('filter_apply', { filter: k === 'price' ? 'price' : `${k}_${v}`.toLowerCase() });
    set({ [k]: (cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v]).join(',') || null });
  };
  const detailCount = amenities.length + bands.length + ops.length + (region ? 1 : 0);
  return {
    features,
    amenities,
    bands,
    ops,
    region,
    district,
    detailCount,
    any: features.length + detailCount > 0,
    toggleFeature: (v: FeatureKey) => toggle('f', features, v),
    toggleAmenity: (v: AmenityKey) => toggle('am', amenities, v),
    toggleBand: (v: PriceBand) => toggle('price', bands, v),
    toggleOp: (v: Op) => toggle('op', ops, v),
    setRegion: (r: string) => (r && track('filter_apply', { filter: 'region' }), set({ region: r || null, district: null })),
    setDistrict: (d: string) => set({ district: d || null }),
    resetAll: () => set({ f: null, am: null, price: null, op: null, region: null, district: null, cat: null }),
    resetDetail: () => set({ am: null, price: null, op: null, region: null, district: null }),
  };
}

const provinceOfRow = (s: SaunaDirectoryRow) => provinceOf(saunaRegion(s)) ?? '지역 미확인';
const districtOfRow = (s: SaunaDirectoryRow) => saunaRegion(s).split(/\s+/).slice(1).join(' ') || '';

export function BathhouseExplorer() {
  const { params, set } = useExploreParams();
  const f = useExploreFilters();
  const user = useAuth((s) => s.user);
  const q = params.get('q') ?? '';
  const [origin, setOrigin] = useState<{ lat: number; lng: number } | null>(null);
  const requestedSort = (params.get('sort') as Sort | null) ?? 'name';
  const userMode = params.get('type') === 'user';
  const [full, setFull] = useState(false);
  const [panel, setPanel] = useState(false);
  const [mapStatus, setMapStatus] = useState<MapStatus>('loading');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const desktop = useMediaQuery('(min-width: 1024px)');
  const first = desktop ? PAGE : MOBILE_FIRST;
  const step = desktop ? PAGE : MOBILE_STEP;
  const [shown, setShown] = useState(first);
  const [view, setView] = useState<MapView | null>(null);
  const [refit, setRefit] = useState(0);
  const [locating, setLocating] = useState(false);
  const my = useMyAtlas();

  const serverSort: SaunaListOrder = requestedSort === 'distance' || !(requestedSort in SORT_LABEL) ? 'name' : (requestedSort as SaunaListOrder);
  const filterKey = [f.features, f.amenities, f.bands, f.ops].map((x) => x.join(',')).join('|');
  const saunas = useQuery({
    queryKey: ['saunas', q, filterKey, serverSort],
    queryFn: () =>
      api.listSaunas({
        query: q,
        order: serverSort,
        features: f.features,
        amenities: f.amenities,
        priceBands: f.bands,
        openNow: f.ops.includes('open'),
        is24h: f.ops.includes('24h'),
        reservation: f.ops.includes('resv'),
      }),
    placeholderData: (p) => p,
  });
  const all = useMemo(() => saunas.data ?? [], [saunas.data]);
  // 가격순은 1인 대표 요금이 확인된 장소가 있을 때만, 거리순은 위치를 받은 뒤에만 보입니다.
  const hasPrice = all.some((s) => s.bath_price != null);
  const sorts = (Object.keys(SORT_LABEL) as Sort[]).filter((k) => (k !== 'distance' || origin) && ((k !== 'price_asc' && k !== 'price_desc') || hasPrice));
  const sort: Sort = sorts.includes(requestedSort) ? requestedSort : 'name';
  const regions = useMemo(() => [...new Set(all.map(provinceOfRow))].sort((a, b) => a.localeCompare(b, 'ko')), [all]);
  const districts = useMemo(() => (f.region ? [...new Set(all.filter((s) => provinceOfRow(s) === f.region).map(districtOfRow).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ko')) : []), [all, f.region]);
  const list = useMemo(() => {
    const filtered = all.filter((s) => (!f.region || provinceOfRow(s) === f.region) && (!f.district || districtOfRow(s) === f.district));
    if (sort !== 'distance' || !origin) return filtered;
    return filtered
      .map((s) => ({ s, d: s.latitude != null ? distanceKm(origin, { lat: s.latitude, lng: s.longitude! }) : Infinity }))
      .sort((a, b) => a.d - b.d)
      .map((x) => x.s);
  }, [all, f.region, f.district, sort, origin]);
  const points: MapPoint[] = useMemo(() => list.filter((s) => s.latitude != null).map((s) => ({ id: s.id, lat: s.latitude!, lng: s.longitude!, title: s.name })), [list]);
  // PC: 지도에 보이는 범위만 목록에 표시합니다. 지도를 못 불러오면 전체 목록을 보여 줍니다.
  const areaMode = desktop && mapStatus === 'ready' && view !== null;
  const rows = useMemo(() => (areaMode ? list.filter((s) => inView(view!, s)) : list), [areaMode, list, view]);
  const selected = list.find((s) => s.id === selectedId) ?? null;
  const mine = useMemo(() => new Map((user ? my.atlas?.summaries : [])?.filter((s) => s.place.sauna_id).map((s) => [s.place.sauna_id!, s]) ?? []), [my.atlas, user]);

  useEffect(() => setShown(first), [q, filterKey, f.region, f.district, sort, first]);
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
        <GlobalSearch />
        <UserSearchResults query={q} />
      </section>
    );

  const activeLabels = [
    ...f.bands.map((b) => ({ key: `p${b}`, label: PRICE_BANDS[b - 1].short, off: () => f.toggleBand(b) })),
    ...f.ops.map((o) => ({ key: o, label: OPS.find((x) => x[0] === o)![1], off: () => f.toggleOp(o) })),
    ...f.amenities.map((a) => ({ key: a, label: AMENITIES.find((x) => x[0] === a)![1], off: () => f.toggleAmenity(a) })),
    ...(f.region ? [{ key: 'region', label: f.district ? `${f.region} ${f.district}` : f.region, off: () => f.setRegion('') }] : []),
  ];

  const filters = (
    <div className="explorer-filters">
      <div className="no-scrollbar explorer-chips" role="group" aria-label="시설 속성(복수 선택)" data-testid="feature-filters">
        <Chip active={!f.any} onClick={f.resetAll}>
          전체
        </Chip>
        {FEATURES.map(([k, label]) => (
          <Chip key={k} active={f.features.includes(k)} onClick={() => f.toggleFeature(k)}>
            <span data-testid={`feature-${k}`}>{label}</span>
          </Chip>
        ))}
        <button type="button" className={cn('explorer-filter-btn', f.detailCount > 0 && 'is-on')} onClick={() => setPanel(true)} aria-haspopup="dialog" data-testid="open-filters">
          <SlidersHorizontal className="size-4" /> 필터{f.detailCount > 0 && <b className="num">{f.detailCount}</b>}
        </button>
      </div>
      <div className="explorer-selects">
        {activeLabels.length > 0 && (
          <div className="no-scrollbar explorer-active" aria-label="적용된 상세 조건">
            {activeLabels.map((a) => (
              <button key={a.key} type="button" onClick={a.off} aria-label={`${a.label} 조건 해제`}>
                {a.label} <X className="size-3" />
              </button>
            ))}
          </div>
        )}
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
      <GlobalSearch />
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
                {f.features.map((k) => FEATURES.find((x) => x[0] === k)![1]).join('·')} {points.length}곳
              </p>
            </div>
          )}
          <AtlasMap points={points} variant="public" selectedId={selectedId} onSelect={setSelectedId} onStatus={setMapStatus} fitKey={`${q}|${filterKey}|${f.region}|${f.district}|${refit}`} cooperative={!full} onView={desktop ? setView : undefined} />
          {mapStatus === 'ready' && !full && (
            <button type="button" className="explorer-expand" onClick={() => (setFull(true), track('map_fullscreen'))} aria-label="지도 전체화면" data-testid="map-fullscreen">
              <Maximize2 className="size-4" /> 크게 보기
            </button>
          )}
          {mapStatus === 'error' && (
            <p className="explorer-map-error" data-testid="map-unavailable">
              지도를 불러오지 못했습니다. 목록에서 검색 결과를 볼 수 있습니다.
            </p>
          )}
          {selected && <MarkerSummary s={selected} visits={mine.get(selected.id)?.visitCount ?? 0} onClose={() => setSelectedId(null)} />}
        </div>
        <div className="explorer-list">
          <div className="explorer-list-head">
            <p className="num" data-testid="explorer-count" data-mode={areaMode ? 'area' : 'all'}>
              {areaMode ? (
                <>
                  지도 영역 {rows.length.toLocaleString('ko-KR')}곳 · 전체 {list.length.toLocaleString('ko-KR')}곳
                </>
              ) : (
                <>
                  목욕탕 {list.length.toLocaleString('ko-KR')}곳{list.length > points.length && ` · 위치 미확인 ${list.length - points.length}곳`}
                </>
              )}
            </p>
            <Select value={sort} onChange={(e) => set({ sort: e.target.value === 'name' ? null : e.target.value })} aria-label="정렬" className="h-9 w-auto" data-testid="explorer-sort">
              {sorts.map((k) => (
                <option key={k} value={k}>
                  {SORT_LABEL[k]}
                </option>
              ))}
            </Select>
          </div>
          {(f.features.length > 0 || f.amenities.length > 0) && <p className="explorer-filter-note">선택한 시설이 ‘있음’으로 확인된 장소만 표시합니다. 정보가 미확인인 장소는 제외됩니다.</p>}
          {(sort === 'price_asc' || sort === 'price_desc' || f.bands.length > 0) && <p className="explorer-filter-note">1인 기본 목욕료 기준입니다. 가격 미확인·객실 단위 요금 장소는 {f.bands.length ? '제외됩니다' : '맨 뒤에 둡니다'}.</p>}
          {saunas.isLoading ? (
            <LoadingBlock className="min-h-32" />
          ) : saunas.error ? (
            <ErrorState error={saunas.error} onRetry={() => saunas.refetch()} />
          ) : list.length === 0 ? (
            <EmptyState
              title={q || f.any ? '조건에 맞는 목욕탕이 없습니다' : '아직 등록된 목욕탕이 없습니다'}
              body={f.any ? '조건을 줄이거나 초기화해 보세요. 시설·가격 정보가 확인된 장소만 조건 검색에 나타납니다.' : '다른 이름이나 지역으로 찾아보거나, 아직 없는 곳이라면 직접 등록해 주세요.'}
              action={
                f.any ? (
                  <Button onClick={f.resetAll}>조건 초기화</Button>
                ) : (
                  <ButtonLink to="/saunas/new" variant="primary">
                    목욕탕 등록
                  </ButtonLink>
                )
              }
            />
          ) : rows.length === 0 ? (
            <div className="explorer-area-empty" data-testid="area-empty">
              <p>지금 보이는 지도 영역에 목욕탕이 없습니다.</p>
              <p className="text-mute">지도를 옮기거나 축소해 보세요.{list.length > points.length && ` 위치 미확인 ${list.length - points.length}곳은 지도에 표시되지 않습니다.`}</p>
              {points.length > 0 && (
                <Button size="sm" onClick={() => setRefit((n) => n + 1)} data-testid="area-fit">
                  검색 결과 {points.length}곳이 보이게 지도 맞추기
                </Button>
              )}
            </div>
          ) : (
            <>
              <ul className="explorer-rows" data-testid="sauna-list">
                {rows.slice(0, shown).map((s) => (
                  <SaunaRow key={s.id} s={s} visits={mine.get(s.id)?.visitCount ?? 0} planned={Boolean(mine.get(s.id)?.wishlist)} distance={sort === 'distance' && origin && s.latitude != null ? distanceKm(origin, { lat: s.latitude, lng: s.longitude! }) : null} />
                ))}
              </ul>
              {shown < rows.length && (
                <button type="button" className="explorer-more" onClick={() => setShown((n) => n + step)} data-testid="explorer-more">
                  더 보기 <span className="num">({(rows.length - shown).toLocaleString('ko-KR')}곳 남음)</span>
                </button>
              )}
              {areaMode && list.length > points.length && <p className="explorer-filter-note">위치 미확인 {list.length - points.length}곳은 지도에 표시되지 않아 목록에서도 빠집니다.</p>}
            </>
          )}
        </div>
      </div>
      <Sheet
        open={panel}
        onClose={() => setPanel(false)}
        title="상세 필터"
        footer={
          <div className="explorer-panel-foot">
            <Button onClick={f.resetDetail} disabled={f.detailCount === 0}>
              초기화
            </Button>
            <Button variant="primary" onClick={() => setPanel(false)} data-testid="apply-filters" loading={saunas.isFetching}>
              검색 결과 {list.length.toLocaleString('ko-KR')}곳 보기
            </Button>
          </div>
        }
      >
        <div className="explorer-panel" data-testid="filter-panel">
          <section>
            <h3>지역</h3>
            <div className="explorer-panel-selects">
              <Select value={f.region} onChange={(e) => f.setRegion(e.target.value)} aria-label="시·도" data-testid="filter-region">
                <option value="">전체 지역</option>
                {[...new Set([...regions, ...(f.region ? [f.region] : [])])].map((r) => (
                  <option key={r}>{r}</option>
                ))}
              </Select>
              <Select value={f.district} onChange={(e) => f.setDistrict(e.target.value)} aria-label="시·군·구" disabled={!f.region || districts.length === 0} data-testid="filter-district">
                <option value="">{f.region ? '전체 시·군·구' : '시·도를 먼저 고르세요'}</option>
                {districts.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </Select>
            </div>
          </section>
          <section>
            <h3>
              가격대 <small>1인 기본 목욕료 · 여러 구간 선택 시 하나라도 해당</small>
            </h3>
            <div className="explorer-panel-chips">
              {PRICE_BANDS.map((b) => (
                <Chip key={b.band} active={f.bands.includes(b.band)} onClick={() => f.toggleBand(b.band)}>
                  <span data-testid={`band-${b.band}`} title={b.label}>{b.short}</span>
                </Chip>
              ))}
            </div>
          </section>
          <section>
            <h3>
              운영 조건 <small>등록된 운영시간 기준 · 실제 영업 여부를 보장하지 않습니다</small>
            </h3>
            <div className="explorer-panel-chips">
              {OPS.map(([k, label]) => (
                <Chip key={k} active={f.ops.includes(k)} onClick={() => f.toggleOp(k)}>
                  <span data-testid={`op-${k}`}>{label}</span>
                </Chip>
              ))}
            </div>
          </section>
          <section>
            <h3>
              편의시설 <small>모두 갖춘 곳</small>
            </h3>
            <div className="explorer-panel-chips">
              {AMENITIES.map(([k, label]) => (
                <Chip key={k} active={f.amenities.includes(k)} onClick={() => f.toggleAmenity(k)}>
                  <span data-testid={`amenity-${k}`}>{label}</span>
                </Chip>
              ))}
            </div>
          </section>
        </div>
      </Sheet>
    </section>
  );
}

function SaunaRow({ s, visits, planned, distance }: { s: SaunaDirectoryRow; visits: number; planned: boolean; distance: number | null }) {
  const price = repPriceText(s);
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
          {price && (
            <span className="explorer-row-price num" data-testid="row-price">
              {price}
            </span>
          )}
          <span className="explorer-row-foot">
            <FeatureTags s={s} />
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
  const price = repPriceText(s);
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
          {price && <span className="explorer-row-price num">{price}</span>}
          <span className="mt-1 flex flex-wrap items-center gap-2 text-[12px]">
            <FeatureTags s={s} />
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
