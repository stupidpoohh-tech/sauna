/**
 * Register a new public sauna, or confirm the real location of a personal (unverified) place.
 * Flow: search → duplicate check → pick a search result or enter manually → basic info → save.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, MapPin, Search } from 'lucide-react';
import { api } from '@/lib/api';
import { config } from '@/lib/config';
import { AtlasMap, MapUnavailableNotice, type MapStatus } from '@/components/map/AtlasMap';
import { findAddressPoint, searchPlaces, type PlaceSearchResult } from '@/lib/kakao/kakao';
import { regionFromAddress } from '@/lib/domain/normalize';
import { CATEGORIES, CATEGORY_LABEL, type Category, type SaunaCandidate } from '@/lib/types';
import { Button, Chip, EmptyState, Field, IconButton, Input, LoadingBlock, Notice, PageHeader } from '@/components/ui';
import { useMyAtlas, MY_KEY } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { toast } from '@/stores/toast';
import { cn } from '@/lib/cn';

function guessCategory(kakaoCategory: string, name: string): Category {
  const s = `${kakaoCategory} ${name}`;
  if (/찜질/.test(s)) return 'jjimjilbang';
  if (/온천|스파랜드|spa land/i.test(s)) return 'hot_spring';
  if (/한증막/.test(s)) return 'hanjeungmak';
  if (/프라이빗|private/i.test(s)) return 'private_sauna';
  if (/목욕|탕/.test(s)) return 'bathhouse';
  if (/사우나|sauna/i.test(s)) return 'sauna';
  return 'other';
}

const REASON_LABEL: Record<SaunaCandidate['match_reason'], string> = {
  external_id: '같은 지도 장소',
  same_name: '같은 이름',
  nearby: '150m 이내',
  similar_name: '비슷한 이름',
};

export function NewSaunaPage() {
  const [params] = useSearchParams();
  const placeId = params.get('place');
  const returnTo = params.get('return');
  const navigate = useNavigate();
  const qc = useQueryClient();
  const user = useAuth((s) => s.user);
  const { atlas } = useMyAtlas();
  const place = placeId ? atlas?.byPlaceId.get(placeId) : undefined;

  const [query, setQuery] = useState(params.get('name') ?? '');
  const [submitted, setSubmitted] = useState(params.get('name') ?? '');
  const [picked, setPicked] = useState<PlaceSearchResult | null>(null);
  const [manual, setManual] = useState(!config.kakaoConfigured);
  const [form, setForm] = useState({ name: '', address: '', category: 'sauna' as Category, phone: '', admission_fee: '', opening_hours: '', website: '', lat: '', lng: '' });
  const [mapStatus, setMapStatus] = useState<MapStatus>('loading');
  const [lookup, setLookup] = useState(false);
  async function locateAddress() {
    const address = form.address.trim();
    setLookup(true);
    try {
      const point = await findAddressPoint(address);
      setForm(current => current.address.trim() === address ? { ...current, lat: String(point.lat), lng: String(point.lng) } : current);
    } catch (error) { toast.error(error); }
    finally { setLookup(false); }
  }
  const [confirmedNew, setConfirmedNew] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (place && !query) {
      setQuery(place.name);
      setSubmitted(place.name);
      setForm((f) => ({ ...f, name: place.name, category: place.category ?? f.category }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place?.place.id]);

  const kakao = useQuery({ queryKey: ['kakao-search', submitted], queryFn: () => searchPlaces(submitted), enabled: config.kakaoConfigured && submitted.trim().length >= 2, retry: false });

  const candName = picked?.name ?? (manual ? form.name : submitted);
  const lat = picked?.lat ?? (form.lat ? Number(form.lat) : null);
  const lng = picked?.lng ?? (form.lng ? Number(form.lng) : null);
  const candidates = useQuery({
    queryKey: ['candidates', candName, lat, lng, picked?.id],
    queryFn: () => api.findSaunaCandidates(candName, lat, lng, picked?.id ?? null),
    enabled: candName.trim().length >= 2,
  });

  const exact = candidates.data?.find((c) => c.match_reason === 'external_id');
  const coordsValid = (lat == null && lng == null) || (lat != null && lng != null && Math.abs(lat) <= 90 && Math.abs(lng) <= 180);

  const pick = (r: PlaceSearchResult) => {
    setPicked(r);
    setManual(false);
    setConfirmedNew(false);
    setForm((f) => ({ ...f, name: r.name, address: r.roadAddress || r.address, phone: r.phone, category: guessCategory(r.category, r.name) }));
  };

  const finish = async (saunaId: string) => {
    if (placeId) {
      const finalId = await api.linkPlaceToSauna(placeId, saunaId);
      await qc.invalidateQueries({ queryKey: MY_KEY });
      toast.show('위치를 확정했습니다.');
      navigate(`/my/saunas/${finalId}`, { replace: true });
      return;
    }
    await qc.invalidateQueries({ queryKey: ['saunas'] });
    if (returnTo && returnTo.startsWith('/')) navigate(`${returnTo}${returnTo.includes('?') ? '&' : '?'}sauna=${saunaId}`, { replace: true });
    else navigate(`/explore/saunas/${saunaId}`, { replace: true });
  };

  const chooseExisting = async (c: SaunaCandidate) => {
    setBusy(true);
    try {
      await finish(c.id);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  const register = async () => {
    setBusy(true);
    try {
      const s = await api.createSauna({
        name: form.name.trim(),
        category: form.category,
        address: form.address.trim() || null,
        region: regionFromAddress(form.address),
        latitude: lat,
        longitude: lng,
        external_place_id: picked?.id ?? null,
        external_place_url: picked?.url || null,
        phone: form.phone.trim() || null,
        website: form.website.trim() || null,
        opening_hours: form.opening_hours.trim() || null,
        admission_fee: form.admission_fee.trim() || null,
        last_verified_at: form.opening_hours.trim() || form.admission_fee.trim() ? new Date().toISOString().slice(0, 10) : null,
      });
      toast.show('사우나를 등록했습니다.');
      await finish(s.id);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  const canRegister = form.name.trim().length > 0 && coordsValid && (!candidates.data?.length || confirmedNew) && !exact;
  const showForm = picked || manual;

  const otherCandidates = useMemo(() => candidates.data ?? [], [candidates.data]);

  if (!user) return null;

  return (
    <div className="mx-auto max-w-2xl pb-16">
      <div className="px-3 pt-3">
        <IconButton label="뒤로" onClick={() => navigate(-1)}>
          <ArrowLeft className="size-5" />
        </IconButton>
      </div>
      <PageHeader className="pt-1" eyebrow={placeId ? '위치 확인' : '신규 등록'} title={placeId ? `${place?.name ?? '장소'}의 실제 위치` : '사우나 등록'} />
      <div className="space-y-6 px-5 lg:px-8">
        {placeId && (
          <Notice>
            실제로 방문한 지점을 골라 주세요. 같은 상호의 다른 지점일 수 있으니 주소를 꼭 확인해 주세요. 확정하면 이 장소의 기록이 공용 사우나 정보와 연결되고, 개인 방문 정보는 공개되지 않습니다.
          </Notice>
        )}

        {/* 1. search */}
        <section>
          <p className="eyebrow mb-2">1 · 이름 또는 주소 검색</p>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setSubmitted(query.trim());
              setPicked(null);
              setConfirmedNew(false);
              if (!config.kakaoConfigured) setForm((f) => ({ ...f, name: f.name || query.trim() }));
            }}
          >
            <Input className="min-w-0 flex-1" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="예: 스파레이 마포" aria-label="장소 검색" />
            <Button type="submit" variant="primary" className="shrink-0 whitespace-nowrap">
              <Search className="size-4" /> 검색
            </Button>
          </form>
          {!config.kakaoConfigured && <p className="mt-2 text-[12px] text-mute">장소 검색 API(Kakao)가 연결되지 않아 지도 검색 결과를 표시할 수 없습니다. 이미 등록된 장소만 확인하고, 정보는 직접 입력합니다.</p>}
        </section>

        {/* 2. existing duplicates */}
        {candName.trim().length >= 2 && (
          <section>
            <p className="eyebrow mb-2">2 · 이미 등록된 장소 확인</p>
            {candidates.isLoading ? (
              <LoadingBlock className="min-h-16" />
            ) : otherCandidates.length === 0 ? (
              <p className="text-[13px] text-mute">비슷한 등록 장소가 없습니다.</p>
            ) : (
              <ul className="divide-y divide-line rounded-md border border-line bg-surface" data-testid="duplicate-candidates">
                {otherCandidates.map((c) => (
                  <li key={c.id} className="flex items-center gap-3 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[14px] font-medium">{c.name}</p>
                      <p className="truncate text-[12px] text-mute">
                        {c.address ?? '주소 미등록'} · {REASON_LABEL[c.match_reason]}
                        {c.distance_m != null && ` · ${Math.round(c.distance_m)}m`}
                      </p>
                    </div>
                    <Button size="sm" variant="primary" loading={busy} onClick={() => chooseExisting(c)}>
                      {placeId ? '이 장소로 확정' : '이 장소 보기'}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {otherCandidates.length > 0 && !exact && showForm && (
              <label className="mt-2 flex items-center gap-2 text-[13px]">
                <input type="checkbox" checked={confirmedNew} onChange={(e) => setConfirmedNew(e.target.checked)} className="size-4 accent-pine" />
                위 장소들과 다른 곳입니다. 새로 등록합니다.
              </label>
            )}
            {exact && <p className="mt-2 text-[13px] text-pine-deep">선택한 지도 장소는 이미 등록되어 있습니다. 위 항목을 이용해 주세요.</p>}
          </section>
        )}

        {/* 3. kakao results */}
        {config.kakaoConfigured && submitted && (
          <section>
            <p className="eyebrow mb-2">3 · 지도 검색 결과에서 선택</p>
            {kakao.isLoading ? (
              <LoadingBlock className="min-h-16" />
            ) : kakao.error ? (
              <Notice tone="error">장소 검색에 실패했습니다. 잠시 후 다시 시도하거나 직접 입력해 주세요.</Notice>
            ) : (kakao.data?.length ?? 0) === 0 ? (
              <EmptyState title="검색 결과가 없습니다" className="py-6" />
            ) : (
              <ul className="divide-y divide-line rounded-md border border-line bg-surface">
                {kakao.data!.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => pick(r)} className={cn('flex w-full items-start gap-3 px-3 py-2.5 text-left', picked?.id === r.id && 'bg-pine-soft')}>
                      <MapPin className="mt-0.5 size-4 shrink-0 text-mute" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[14px] font-medium">{r.name}</span>
                        <span className="block truncate text-[12px] text-mute">{r.roadAddress || r.address}</span>
                        <span className="block truncate text-[11px] text-mute/80">{r.category}</span>
                      </span>
                      {picked?.id === r.id && <Check className="size-4 text-pine" />}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {!manual && (
              <button type="button" className="mt-2 text-[13px] text-pine underline-offset-2 hover:underline" onClick={() => (setManual(true), setPicked(null), setForm((f) => ({ ...f, name: f.name || submitted })))}>
                검색 결과에 없어요 · 직접 입력
              </button>
            )}
          </section>
        )}

        {/* 4. info */}
        {showForm && (
          <section className="space-y-4">
            <p className="eyebrow">{config.kakaoConfigured ? '4' : '3'} · 기본 정보</p>
            <Field label="이름" htmlFor="ns-name">
              <Input id="ns-name" value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </Field>
            <Field label="시설 유형">
              <div className="flex flex-wrap gap-1.5">
                {CATEGORIES.map((c) => (
                  <Chip key={c} active={form.category === c} onClick={() => setForm({ ...form, category: c })}>
                    {CATEGORY_LABEL[c]}
                  </Chip>
                ))}
              </div>
            </Field>
            <Field label="주소" htmlFor="ns-addr" optional={!picked}>
              <Input id="ns-addr" value={form.address} maxLength={200} disabled={Boolean(picked)} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </Field>
            <div className="space-y-2">
                {manual && config.kakaoConfigured && <Button type="button" disabled={lookup || !form.address.trim()} onClick={locateAddress}>주소로 위치 찾기</Button>}
                {manual && <p className="text-xs text-mute">지도를 눌러 입구 위치를 지정할 수 있습니다.</p>}
                {mapStatus !== 'error' && <div className="h-56 overflow-hidden rounded-md border border-line">
                  <AtlasMap variant="public" points={coordsValid && lat != null && lng != null ? [{ id:'registration', title:form.name || '등록 위치', lat, lng }] : []}
                    selectedId={null} onSelect={() => {}} onStatus={setMapStatus}
                    onPick={manual ? point => setForm(current => ({ ...current, lat:point.lat.toFixed(6), lng:point.lng.toFixed(6) })) : undefined} />
                </div>}
                <MapUnavailableNotice status={mapStatus}/>
              </div>
              {manual && (
              <details className="rounded-md border border-line bg-surface p-3">
                <summary className="cursor-pointer text-[13px]">좌표 직접 입력 (선택)</summary>
                <p className="mt-2 text-[12px] text-mute">좌표가 없으면 지도에 표시되지 않고 &lsquo;위치 미확인&rsquo;으로 등록됩니다. 임의의 좌표를 넣지 마세요.</p>
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Input inputMode="decimal" placeholder="위도 (37.5…)" value={form.lat} onChange={(e) => setForm({ ...form, lat: e.target.value })} aria-label="위도" />
                  <Input inputMode="decimal" placeholder="경도 (126.9…)" value={form.lng} onChange={(e) => setForm({ ...form, lng: e.target.value })} aria-label="경도" />
                </div>
                {!coordsValid && <p className="mt-1 text-[12px] text-danger">위도와 경도를 모두 올바르게 입력해 주세요.</p>}
              </details>
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="입장료" htmlFor="ns-fee" optional>
                <Input id="ns-fee" value={form.admission_fee} maxLength={300} placeholder="예: 성인 12,000원" onChange={(e) => setForm({ ...form, admission_fee: e.target.value })} />
              </Field>
              <Field label="영업시간" htmlFor="ns-hours" optional>
                <Input id="ns-hours" value={form.opening_hours} maxLength={300} placeholder="예: 05:30–22:00, 둘째 주 월 휴무" onChange={(e) => setForm({ ...form, opening_hours: e.target.value })} />
              </Field>
              <Field label="전화번호" htmlFor="ns-phone" optional>
                <Input id="ns-phone" value={form.phone} maxLength={40} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
              </Field>
              <Field label="홈페이지" htmlFor="ns-web" optional>
                <Input id="ns-web" type="url" value={form.website} maxLength={300} onChange={(e) => setForm({ ...form, website: e.target.value })} />
              </Field>
            </div>
            <p className="text-[12px] text-mute">확인한 정보만 입력해 주세요. 비워 둔 항목은 &lsquo;미등록&rsquo;으로 표시됩니다.</p>
            <Button variant="primary" size="lg" block disabled={!canRegister} loading={busy} onClick={register} data-testid="register-sauna">
              {placeId ? '등록하고 위치 확정' : '등록하기'}
            </Button>
          </section>
        )}
      </div>
    </div>
  );
}
