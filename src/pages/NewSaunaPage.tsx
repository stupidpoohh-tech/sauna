/**
 * 사우나 등록 / 개인 장소의 실제 위치 확인.
 * 1) 이미 등록된 사우나 검색(자체 DB) → 있으면 연결
 * 2) 없으면 이름·시설 유형·주소(도로명/지번) 입력 → 주소 후보 선택 → 좌표 변환 → 지도에서 확인·조정 → 등록
 * 3) 주소 API가 없거나 실패하면 지도에서 직접 위치를 고르거나 위치 미확인으로 저장
 * 위도·경도는 사용자가 입력하지 않습니다.
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, MapPin, Search } from 'lucide-react';
import { api } from '@/lib/api';
import { regionFromAddress } from '@/lib/domain/normalize';
import { CATEGORIES, CATEGORY_LABEL, type Category, type SaunaCandidate } from '@/lib/types';
import { Button, Chip, Field, IconButton, Input, LoadingBlock, Notice, PageHeader } from '@/components/ui';
import { AddressLocator, emptyDraft, type LocationDraft } from '@/components/location/AddressLocator';
import { useMyAtlas, MY_KEY } from '@/hooks/useAtlas';
import { useAuth } from '@/stores/auth';
import { toast } from '@/stores/toast';
import { useDebounced } from '@/hooks/useDebounced';

export const REASON_LABEL: Record<SaunaCandidate['match_reason'], string> = {
  external_id: '같은 지도 장소',
  same_address: '같은 주소',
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
  const q = useDebounced(query.trim(), 300);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: params.get('name') ?? '', category: 'sauna' as Category, phone: '', admission_fee: '', opening_hours: '', website: '' });
  const [loc, setLoc] = useState<LocationDraft>(emptyDraft());
  const [confirmedNew, setConfirmedNew] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (place) {
      if (!query) setQuery(place.name);
      setForm((f) => ({ ...f, name: f.name || place.name, category: place.category ?? f.category }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [place?.place.id]);

  // 1. 자체 DB 검색(이름·주소)
  const existing = useQuery({ queryKey: ['saunas', 'lookup', q], queryFn: () => api.listSaunas({ query: q, limit: 10 }), enabled: q.length >= 2, placeholderData: (p) => p });

  // 2. 중복 후보(이름 + 좌표 + 주소)
  const candKey = [form.name.trim(), loc.point?.lat ?? null, loc.point?.lng ?? null, loc.address.trim(), loc.parcelAddress.trim()] as const;
  const dCandKey = useDebounced(JSON.stringify(candKey), 300);
  const candidates = useQuery({
    queryKey: ['candidates', dCandKey],
    queryFn: () => {
      const [name, lat, lng, road, parcel] = JSON.parse(dCandKey) as [string, number | null, number | null, string, string];
      return api.findSaunaCandidates(name || road, lat, lng, null, { road: road || null, parcel: parcel || null });
    },
    enabled: creating && (form.name.trim().length >= 2 || loc.address.trim().length >= 4),
  });
  const dupes = useMemo(() => candidates.data ?? [], [candidates.data]);
  useEffect(() => setConfirmedNew(false), [dCandKey]);

  const finish = async (saunaId: string) => {
    if (placeId) {
      // 개인 장소는 지우거나 새로 만들지 않고 공용 사우나에 연결합니다(방문·예정·평면도 유지).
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

  const chooseExisting = async (id: string) => {
    setBusy(true);
    try {
      await finish(id);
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
        address: loc.address.trim() || null,
        parcel_address: loc.parcelAddress.trim() || null,
        detail_address: loc.detailAddress.trim() || null,
        region: regionFromAddress(loc.address || loc.parcelAddress),
        latitude: loc.point?.lat ?? null,
        longitude: loc.point?.lng ?? null,
        location_source: loc.point ? loc.source : null,
        phone: form.phone.trim() || null,
        website: form.website.trim() || null,
        opening_hours: form.opening_hours.trim() || null,
        admission_fee: form.admission_fee.trim() || null,
        last_verified_at: form.opening_hours.trim() || form.admission_fee.trim() ? new Date().toISOString().slice(0, 10) : null,
      });
      toast.show(loc.point ? '사우나를 등록했습니다.' : '위치 미확인으로 등록했습니다.');
      await finish(s.id);
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  // 개인 장소의 위치 확인은 실제 좌표가 있어야 확정합니다(없으면 장소를 그대로 둡니다).
  const needsPoint = Boolean(placeId) && !loc.point;
  const canRegister = form.name.trim().length > 0 && !needsPoint && !candidates.isFetching && (dupes.length === 0 || confirmedNew);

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
            실제로 방문한 지점을 골라 주세요. 같은 상호의 다른 지점일 수 있으니 주소를 꼭 확인해 주세요. 확정하면 이 장소의 방문 기록·한탕 계획·평면도는 그대로 유지된 채 공용 사우나 정보와 연결되며, 개인 방문 정보는 공개되지 않습니다.
          </Notice>
        )}

        {/* 1. 자체 DB 검색 */}
        <section>
          <p className="eyebrow mb-2">1 · 이미 등록된 사우나 찾기</p>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-mute" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="이름 또는 주소 (예: 스파레이)" aria-label="등록된 사우나 검색" className="pl-9" />
          </div>
          {q.length >= 2 && (
            <div className="mt-2">
              {existing.isLoading ? (
                <LoadingBlock className="min-h-16" />
              ) : (existing.data?.length ?? 0) === 0 ? (
                <p className="text-[13px] text-mute">등록된 사우나 중에 &lsquo;{q}&rsquo;와 일치하는 곳이 없습니다.</p>
              ) : (
                <ul className="divide-y divide-line rounded-md border border-line bg-surface" data-testid="existing-saunas">
                  {existing.data!.map((s) => (
                    <li key={s.id} className="flex items-center gap-3 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] font-medium">{s.name}</p>
                        <p className="truncate text-[12px] text-mute">
                          {s.address ?? '주소 미등록'}
                          {s.location_status !== 'confirmed' && ' · 위치 미확인'}
                        </p>
                      </div>
                      <Button size="sm" variant="primary" loading={busy} onClick={() => void chooseExisting(s.id)}>
                        {placeId ? '이 장소로 확정' : '보기'}
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {!creating && (
            <Button className="mt-3" onClick={() => (setCreating(true), setForm((f) => ({ ...f, name: f.name || query.trim() })))} data-testid="start-new-sauna">
              <MapPin className="size-4" /> 목록에 없어요 · 새로 등록
            </Button>
          )}
        </section>

        {creating && (
          <>
            {/* 2. 기본 정보 */}
            <section className="space-y-4">
              <p className="eyebrow">2 · 이름과 시설 유형</p>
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
            </section>

            {/* 3. 주소와 위치 */}
            <section className="space-y-3">
              <p className="eyebrow">3 · 주소와 지도 위치</p>
              <AddressLocator idPrefix="ns" value={loc} onChange={setLoc} />
            </section>

            {/* 중복 확인 */}
            {dupes.length > 0 && (
              <section>
                <p className="eyebrow mb-2">이미 등록된 비슷한 장소</p>
                <ul className="divide-y divide-line rounded-md border border-line bg-surface" data-testid="duplicate-candidates">
                  {dupes.map((c) => (
                    <li key={c.id} className="flex items-center gap-3 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[14px] font-medium">{c.name}</p>
                        <p className="truncate text-[12px] text-mute">
                          {c.address ?? '주소 미등록'} · {REASON_LABEL[c.match_reason]}
                          {c.distance_m != null && ` · ${Math.round(c.distance_m)}m`}
                        </p>
                      </div>
                      <Button size="sm" variant="primary" loading={busy} onClick={() => void chooseExisting(c.id)}>
                        {placeId ? '이 장소로 확정' : '이 장소 보기'}
                      </Button>
                    </li>
                  ))}
                </ul>
                <label className="mt-2 flex items-center gap-2 text-[13px]">
                  <input type="checkbox" checked={confirmedNew} onChange={(e) => setConfirmedNew(e.target.checked)} className="size-4 accent-pine" data-testid="confirm-new" />
                  위 장소들과 다른 곳입니다. 새로 등록합니다.
                </label>
              </section>
            )}

            {/* 4. 선택 정보 */}
            <section className="space-y-4">
              <p className="eyebrow">4 · 추가 정보 (선택)</p>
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
                {placeId ? '등록하고 위치 확정' : loc.point ? '등록하기' : '위치 미확인으로 등록'}
              </Button>
              {needsPoint && <p className="text-[12px] text-mute">위치를 확정하려면 주소를 고르거나 지도에서 위치를 선택해 주세요. 지금 확정하지 않으면 이 장소는 위치 미확인 상태로 그대로 남습니다.</p>}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
