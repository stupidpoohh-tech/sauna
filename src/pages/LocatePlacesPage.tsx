/**
 * /my/locations — 미확인 장소 위치 등록.
 * 위치가 없는 개인 장소만 보여 주고, 장소마다 주소 검색 → 좌표 변환 → 지도 확인 → 확정(대기)한 뒤 한 번에 저장합니다.
 * 저장은 차례로 간격을 두고 실행하며, 실패한 장소만 다시 시도할 수 있습니다.
 * 개인 장소는 지우거나 새로 만들지 않고 link_place_to_sauna로 공용 사우나에 연결합니다(방문·예정·평면도·도감 번호 유지).
 */
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Check, ChevronDown, ChevronUp, Loader2, MapPin } from 'lucide-react';
import { api } from '@/lib/api';
import { regionFromAddress } from '@/lib/domain/normalize';
import type { PlaceSummary } from '@/lib/domain/places';
import type { SaunaInput } from '@/lib/types';
import { useMyAtlas, MY_KEY } from '@/hooks/useAtlas';
import { useDebounced } from '@/hooks/useDebounced';
import { AddressLocator, emptyDraft, type LocationDraft } from '@/components/location/AddressLocator';
import { categoryLabel } from '@/components/SaunaBits';
import { Button, EmptyState, ErrorState, LoadingBlock, Notice, PageHeader } from '@/components/ui';
import { REASON_LABEL } from '@/pages/NewSaunaPage';
import { toast } from '@/stores/toast';
import { cn } from '@/lib/cn';

type Staged = { kind: 'link'; saunaId: string; label: string } | { kind: 'create'; input: SaunaInput; label: string };

interface Entry {
  name: string;
  staged: Staged | null;
  status: 'idle' | 'saving' | 'done' | 'failed';
  error?: string;
  /** 새 사우나를 만든 뒤 연결에 실패했을 때, 다시 시도에서 또 만들지 않도록 보관 */
  createdSaunaId?: string;
  finalPlaceId?: string;
}

const GAP_MS = 400;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function LocatePlacesPage() {
  const { atlas, isLoading, error, refetch } = useMyAtlas();
  const qc = useQueryClient();
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [openId, setOpenId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  const rows = useMemo(
    () => (atlas?.summaries ?? []).filter((s) => !s.hasLocation && entries[s.place.id]?.status !== 'done').sort((a, b) => b.visitCount - a.visitCount || a.name.localeCompare(b.name, 'ko')),
    [atlas, entries],
  );
  const doneList = Object.entries(entries).filter(([, e]) => e.status === 'done');
  const pending = Object.entries(entries).filter(([, e]) => e.staged && (e.status === 'idle' || e.status === 'failed'));
  const failed = Object.entries(entries).filter(([, e]) => e.status === 'failed');

  const patch = (id: string, p: Partial<Entry>) => setEntries((prev) => ({ ...prev, [id]: { ...(prev[id] ?? { name: '', staged: null, status: 'idle' }), ...p } }));

  const save = async (onlyFailed: boolean) => {
    const targets = Object.entries(entriesRef.current).filter(([, e]) => e.staged && (onlyFailed ? e.status === 'failed' : e.status === 'idle' || e.status === 'failed'));
    if (!targets.length) return;
    setRunning(true);
    let ok = 0;
    let bad = 0;
    for (const [i, [placeId, e]] of targets.entries()) {
      if (i > 0) await sleep(GAP_MS);
      patch(placeId, { status: 'saving', error: undefined });
      try {
        let saunaId = e.staged!.kind === 'link' ? e.staged!.saunaId : e.createdSaunaId;
        if (!saunaId && e.staged!.kind === 'create') {
          const s = await api.createSauna(e.staged!.input);
          saunaId = s.id;
          patch(placeId, { createdSaunaId: s.id });
        }
        const finalId = await api.linkPlaceToSauna(placeId, saunaId!);
        patch(placeId, { status: 'done', finalPlaceId: finalId });
        ok++;
      } catch (err) {
        patch(placeId, { status: 'failed', error: err instanceof Error ? err.message : '저장하지 못했습니다.' });
        bad++;
      }
    }
    await qc.invalidateQueries({ queryKey: MY_KEY });
    await qc.invalidateQueries({ queryKey: ['saunas'] });
    setRunning(false);
    if (bad) toast.error(new Error(`${ok}곳 저장, ${bad}곳 실패했습니다. 실패한 장소만 다시 시도할 수 있습니다.`));
    else toast.show(`${ok}곳의 위치를 저장했습니다.`);
  };

  if (isLoading) return <LoadingBlock className="h-full" />;
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />;
  if (!atlas) return null;

  return (
    <div className="mx-auto max-w-2xl pb-10">
      <PageHeader eyebrow="MY ATLAS · 데이터" title="미확인 장소 위치 등록" />
      <div className="space-y-4 px-5 lg:px-8">
        <p className="text-[13px] text-mute">
          위치가 확인되지 않은 개인 장소입니다. 주소를 검색해 고르면 지도에서 위치를 확인할 수 있고, 확정한 장소를 한 번에 저장합니다. 방문 기록·한탕 계획·평면도는 그대로 유지됩니다.
        </p>

        {doneList.length > 0 && (
          <Notice title={`${doneList.length}곳 저장됨`}>
            <ul className="mt-1 space-y-0.5" data-testid="locate-done">
              {doneList.map(([id, e]) => (
                <li key={id}>
                  <Link to={`/my/saunas/${e.finalPlaceId ?? id}`} className="underline-offset-2 hover:underline">
                    {e.name}
                  </Link>{' '}
                  · {e.staged?.label}
                </li>
              ))}
            </ul>
          </Notice>
        )}

        {rows.length === 0 ? (
          <EmptyState title="위치를 확인할 장소가 없습니다" body="모든 개인 장소의 위치가 확인되었습니다." />
        ) : (
          <ul className="space-y-2.5" data-testid="locate-list">
            {rows.map((s) => (
              <PlaceRow
                key={s.place.id}
                s={s}
                entry={entries[s.place.id]}
                open={openId === s.place.id}
                disabled={running}
                onToggle={() => setOpenId((v) => (v === s.place.id ? null : s.place.id))}
                onStage={(staged) => {
                  patch(s.place.id, { name: s.name, staged, status: 'idle', error: undefined, createdSaunaId: staged?.kind === 'create' ? entries[s.place.id]?.createdSaunaId : undefined });
                  if (staged) setOpenId(null);
                }}
              />
            ))}
          </ul>
        )}
      </div>

      {(pending.length > 0 || running) && (
        <div className="sticky bottom-3 z-20 mx-5 mt-6 rounded-md border border-line bg-surface/95 p-3 shadow-float backdrop-blur lg:mx-8">
          <div className="flex flex-wrap items-center gap-2">
            <p className="min-w-0 flex-1 text-[13px]">
              확정 대기 {pending.length}곳{failed.length > 0 && <span className="text-danger"> · 실패 {failed.length}곳</span>}
            </p>
            {failed.length > 0 && (
              <Button onClick={() => void save(true)} loading={running} data-testid="locate-retry">
                실패한 {failed.length}곳 다시 시도
              </Button>
            )}
            <Button variant="primary" onClick={() => void save(false)} loading={running} disabled={!pending.length} data-testid="locate-save-all">
              {pending.length}곳 저장
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

function PlaceRow({ s, entry, open, disabled, onToggle, onStage }: { s: PlaceSummary; entry?: Entry; open: boolean; disabled: boolean; onToggle: () => void; onStage: (st: Staged | null) => void }) {
  const status = entry?.status ?? 'idle';
  return (
    <li className={cn('rounded-md border bg-surface', entry?.status === 'failed' ? 'border-danger/50' : entry?.staged ? 'border-pine/50' : 'border-line')} data-testid="locate-row" data-place-id={s.place.id} data-status={entry?.staged ? status : 'unstaged'}>
      <button type="button" onClick={onToggle} disabled={disabled} className="flex w-full items-center gap-3 px-3 py-3 text-left" data-testid="locate-open" aria-expanded={open}>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-medium">{s.name}</p>
          <p className="truncate text-[12px] text-mute">
            {categoryLabel(s.category)} · 방문 {s.visitCount}회{s.wishlist ? ' · 한탕 계획' : ''}
            {s.plans.length ? ` · 평면도 ${s.plans.length}` : ''}
          </p>
          {entry?.staged && <p className="mt-0.5 truncate text-[12px] text-pine-deep">확정 대기 · {entry.staged.label}</p>}
          {entry?.status === 'failed' && (
            <p className="mt-0.5 flex items-center gap-1 text-[12px] text-danger" data-testid="locate-error">
              <AlertCircle className="size-3.5" /> {entry.error}
            </p>
          )}
        </div>
        <span data-testid="locate-status" className="shrink-0">
          {status === 'saving' ? <Loader2 className="size-4 animate-spin text-mute" /> : entry?.staged ? <Check className="size-4 text-pine" /> : <MapPin className="size-4 text-mute" />}
        </span>
        {open ? <ChevronUp className="size-4 shrink-0 text-mute" /> : <ChevronDown className="size-4 shrink-0 text-mute" />}
      </button>
      {open && <RowEditor s={s} staged={entry?.staged ?? null} onStage={onStage} />}
    </li>
  );
}

function RowEditor({ s, staged, onStage }: { s: PlaceSummary; staged: Staged | null; onStage: (st: Staged | null) => void }) {
  const [draft, setDraft] = useState<LocationDraft>(() => (staged?.kind === 'create' ? { ...emptyDraft(staged.input.address ?? ''), parcelAddress: staged.input.parcel_address ?? '', detailAddress: staged.input.detail_address ?? '', point: staged.input.latitude != null ? { lat: staged.input.latitude, lng: staged.input.longitude! } : null, source: staged.input.location_source ?? null } : emptyDraft()));
  const [confirmNew, setConfirmNew] = useState(false);
  const key = useDebounced(JSON.stringify([s.name, draft.point?.lat ?? null, draft.point?.lng ?? null, draft.address, draft.parcelAddress]), 300);
  const candidates = useQuery({
    queryKey: ['candidates', 'locate', key],
    queryFn: () => {
      const [name, lat, lng, road, parcel] = JSON.parse(key) as [string, number | null, number | null, string, string];
      return api.findSaunaCandidates(name, lat, lng, null, { road: road || null, parcel: parcel || null });
    },
  });
  const dupes = candidates.data ?? [];

  const stageCreate = () => {
    if (!draft.point) return;
    onStage({
      kind: 'create',
      label: draft.address || '지도에서 고른 위치',
      input: {
        name: s.name,
        category: s.category ?? 'other',
        address: draft.address.trim() || null,
        parcel_address: draft.parcelAddress.trim() || null,
        detail_address: draft.detailAddress.trim() || null,
        region: regionFromAddress(draft.address || draft.parcelAddress) ?? s.region,
        latitude: draft.point.lat,
        longitude: draft.point.lng,
        location_source: draft.source,
      },
    });
  };

  return (
    <div className="space-y-4 border-t border-line px-3 pt-3 pb-4">
      {dupes.length > 0 && (
        <div>
          <p className="eyebrow mb-1.5">이미 등록된 사우나와 연결</p>
          <ul className="divide-y divide-line rounded-md border border-line" data-testid="locate-candidates">
            {dupes.slice(0, 6).map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-medium">{c.name}</p>
                  <p className="truncate text-[12px] text-mute">
                    {c.address ?? '주소 미등록'} · {REASON_LABEL[c.match_reason]}
                    {c.latitude == null && ' · 위치 미확인'}
                  </p>
                </div>
                <Button size="sm" disabled={c.latitude == null} onClick={() => onStage({ kind: 'link', saunaId: c.id, label: `${c.name} (${c.address ?? '주소 미등록'})` })}>
                  이 사우나로
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <p className="eyebrow mb-1.5">주소로 위치 찾기</p>
        <AddressLocator idPrefix={`lp-${s.place.id.slice(0, 8)}`} value={draft} onChange={setDraft} showMapInitially={false} />
      </div>
      {dupes.length > 0 && draft.point && (
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={confirmNew} onChange={(e) => setConfirmNew(e.target.checked)} className="size-4 accent-pine" />위 사우나들과 다른 곳입니다.
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" disabled={!draft.point || (dupes.length > 0 && !confirmNew) || candidates.isFetching} onClick={stageCreate} data-testid="locate-confirm">
          이 위치로 확정
        </Button>
        {staged && <Button onClick={() => onStage(null)}>확정 취소</Button>}
      </div>
    </div>
  );
}
