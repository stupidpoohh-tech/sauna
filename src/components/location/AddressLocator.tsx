/**
 * 주소로 위치 찾기: 주소 검색(도로명·지번) → 후보 선택 → 좌표 변환(서버) → 지도에서 확인·미세 조정.
 * 주소 API를 쓸 수 없으면 주소를 직접 적고 지도에서 위치를 고릅니다. 좌표를 만들지 못하면 비워 둡니다(위치 미확인).
 */
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Check, MapPin, RotateCcw, Search, X } from 'lucide-react';
import {
  ADDRESS_ERROR_TEXT,
  AddressApiError,
  getAddressStatus,
  resolveCoordinates,
  searchAddress,
  type AddressCandidate,
  type AddressErrorCode,
  type AddressSearchResult,
} from '@/lib/address/client';
import type { LocationSource } from '@/lib/types';
import { LocationPicker, type PickedPoint } from '@/components/map/LocationPicker';
import { Button, Field, Input, Notice, Spinner } from '@/components/ui';
import { cn } from '@/lib/cn';

export interface LocationDraft {
  /** 대표 주소(도로명 우선, 직접 입력 가능) */
  address: string;
  parcelAddress: string;
  detailAddress: string;
  point: PickedPoint | null;
  source: LocationSource | null;
  /** 주소 검색 후보에서 고른 경우 */
  picked: AddressCandidate | null;
}

export const emptyDraft = (address = ''): LocationDraft => ({ address, parcelAddress: '', detailAddress: '', point: null, source: null, picked: null });

function errText(e: unknown): { code: AddressErrorCode; text: string } {
  if (e instanceof AddressApiError) return { code: e.code, text: e.message };
  return { code: 'upstream_error', text: ADDRESS_ERROR_TEXT.upstream_error };
}

export function AddressLocator({
  value,
  onChange,
  idPrefix,
  initialQuery = '',
  showMapInitially = true,
}: {
  value: LocationDraft;
  onChange: (d: LocationDraft) => void;
  idPrefix: string;
  initialQuery?: string;
  /** false면 주소를 고르거나 '지도에서 직접 선택'을 누를 때 지도를 엽니다(목록 화면용). */
  showMapInitially?: boolean;
}) {
  const status = useQuery({ queryKey: ['address-status'], queryFn: getAddressStatus, staleTime: 5 * 60_000, retry: false });
  const searchable = status.data?.search ?? false;
  const coordOk = status.data?.coord ?? false;

  const [query, setQuery] = useState(initialQuery);
  const [result, setResult] = useState<AddressSearchResult | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<{ code: AddressErrorCode; text: string } | null>(null);
  const [resolving, setResolving] = useState(false);
  const [coordError, setCoordError] = useState<{ code: AddressErrorCode; text: string } | null>(null);
  const [mapOpen, setMapOpen] = useState(showMapInitially || Boolean(value.point));
  const [focusKey, setFocusKey] = useState<string | undefined>(undefined);
  const [lastQuery, setLastQuery] = useState('');

  useEffect(() => {
    if (value.point) setMapOpen(true);
  }, [value.point]);

  const run = async (page = 1) => {
    const q = query.trim();
    if (q.length < 2) return setSearchError({ code: 'invalid_request', text: '검색어를 두 글자 이상 입력해 주세요.' });
    setSearching(true);
    setSearchError(null);
    try {
      const r = await searchAddress(q, page);
      setLastQuery(q);
      setResult((prev) => (page > 1 && prev ? { ...r, items: [...prev.items, ...r.items] } : r));
    } catch (e) {
      setResult(null);
      setSearchError(errText(e));
    } finally {
      setSearching(false);
    }
  };

  const choose = async (c: AddressCandidate) => {
    setCoordError(null);
    const base: LocationDraft = { ...value, address: c.roadAddress, parcelAddress: c.parcelAddress, picked: c, point: null, source: null };
    onChange(base);
    setMapOpen(true);
    if (!coordOk) {
      setCoordError({ code: 'not_configured', text: '좌표 제공 API 키가 서버에 설정되지 않았습니다. 지도에서 직접 위치를 골라 주세요.' });
      return;
    }
    setResolving(true);
    try {
      const p = await resolveCoordinates(c.coordKey);
      onChange({ ...base, point: p, source: 'address_api' });
      window.setTimeout(() => document.getElementById(`${idPrefix}-map`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 50);
      setFocusKey(`${c.coordKey.admCd}:${c.coordKey.rnMgtSn}:${c.coordKey.buldMnnm}:${c.coordKey.buldSlno}:${Date.now()}`);
    } catch (e) {
      setCoordError(errText(e));
    } finally {
      setResolving(false);
    }
  };

  const reset = () => {
    onChange({ ...emptyDraft(), detailAddress: value.detailAddress });
    setResult(null);
    setCoordError(null);
  };

  const pick = (p: PickedPoint) => onChange({ ...value, point: p, source: value.source === 'address_api' ? 'address_api' : 'map_pick' });

  const unavailableReason = status.isLoading
    ? null
    : !status.data?.reachable
      ? ADDRESS_ERROR_TEXT.unavailable
      : !searchable
        ? ADDRESS_ERROR_TEXT.not_configured
        : null;

  return (
    <div className="space-y-3" data-testid={`${idPrefix}-locator`}>
      {value.picked ? (
        <div className="flex items-start gap-3 rounded-md border border-pine/40 bg-pine-soft/60 px-3 py-2.5" data-testid="selected-address">
          <MapPin className="mt-0.5 size-4 shrink-0 text-pine" />
          <div className="min-w-0 flex-1 text-[13px]">
            <p className="font-medium text-ink">{value.picked.roadAddress}</p>
            {value.picked.parcelAddress && <p className="text-mute">지번 {value.picked.parcelAddress}</p>}
          </div>
          <button type="button" onClick={reset} className="inline-flex shrink-0 items-center gap-1 text-[12px] text-pine">
            <RotateCcw className="size-3.5" /> 다시 검색
          </button>
        </div>
      ) : status.isLoading ? (
        <Spinner />
      ) : searchable ? (
        <>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void run(1);
            }}
          >
            <Input
              id={`${idPrefix}-addr-q`}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="도로명 또는 지번 주소 (예: 세종대로 110)"
              aria-label="주소 검색"
              maxLength={80}
              enterKeyHint="search"
            />
            <Button type="submit" variant="primary" loading={searching} data-testid={`${idPrefix}-addr-search`}>
              <Search className="size-4" /> 검색
            </Button>
          </form>
          <p className="text-[12px] text-mute">도로명주소(도로명 + 건물번호)나 지번주소(동 + 번지) 모두 검색할 수 있습니다. 검색 버튼을 누를 때만 조회합니다.</p>
          {searchError && (
            <div data-testid="address-error" data-code={searchError.code}>
              <Notice tone={searchError.code === 'invalid_request' ? 'warn' : 'error'} className="text-[13px]">
                {searchError.text}
              </Notice>
            </div>
          )}
          {result && (
            <div data-testid="address-results">
              {result.items.length === 0 ? (
                <p className="text-[13px] text-mute" data-testid="address-no-results">
                  &lsquo;{lastQuery}&rsquo;에 해당하는 주소가 없습니다. 도로명과 건물번호를 확인하거나, 지도에서 직접 위치를 골라 주세요.
                </p>
              ) : (
                <>
                  <p className="mb-1.5 text-[12px] text-mute">
                    {result.total > 1 ? `비슷한 주소 ${result.total.toLocaleString()}건 — 실제 건물을 골라 주세요.` : '검색 결과 1건'}
                    {result.total > 30 && ' 결과가 많습니다. 건물번호까지 입력하면 줄어듭니다.'}
                  </p>
                  <ul className="max-h-72 divide-y divide-line overflow-y-auto rounded-md border border-line bg-surface">
                    {result.items.map((c, i) => (
                      <li key={`${c.coordKey.admCd}-${c.coordKey.rnMgtSn}-${c.coordKey.buldMnnm}-${c.coordKey.buldSlno}-${i}`}>
                        <button type="button" onClick={() => void choose(c)} className="flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-ink/[0.03]" data-testid="address-candidate">
                          <MapPin className="mt-0.5 size-4 shrink-0 text-mute" />
                          <span className="min-w-0 flex-1">
                            <span className="block text-[14px] font-medium">{c.roadAddress}</span>
                            {c.parcelAddress && <span className="block text-[12px] text-mute">지번 {c.parcelAddress}</span>}
                            {c.buildingName && <span className="block text-[11px] text-mute/80">{c.buildingName}</span>}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {result.items.length < Math.min(result.total, 200) && (
                    <Button size="sm" className="mt-2" loading={searching} onClick={() => void run(Math.floor(result.items.length / Math.max(1, result.perPage)) + 1)}>
                      더 보기
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          {unavailableReason && (
            <div data-testid="address-unavailable">
              <Notice className="text-[13px]">{unavailableReason} 주소는 직접 적어 주세요.</Notice>
            </div>
          )}
          <Field label="주소" htmlFor={`${idPrefix}-addr`} optional>
            <Input id={`${idPrefix}-addr`} value={value.address} maxLength={200} placeholder="도로명 또는 지번 주소" onChange={(e) => onChange({ ...value, address: e.target.value, picked: null })} />
          </Field>
        </>
      )}

      <Field label="상세 주소" htmlFor={`${idPrefix}-detail`} optional>
        <Input id={`${idPrefix}-detail`} value={value.detailAddress} maxLength={100} placeholder="예: 지하 1층, 3층" onChange={(e) => onChange({ ...value, detailAddress: e.target.value })} />
      </Field>

      {resolving && (
        <p className="flex items-center gap-2 text-[13px] text-mute">
          <Spinner className="size-4" /> 좌표를 확인하는 중…
        </p>
      )}
      {coordError && (
        <div data-testid="coord-error" data-code={coordError.code}>
          <Notice tone="warn" className="text-[13px]">
            {coordError.text}
          </Notice>
        </div>
      )}

      {mapOpen ? (
        <div id={`${idPrefix}-map`}>
          <LocationPicker value={value.point} onChange={pick} focusKey={focusKey} />
        </div>
      ) : (
        <button type="button" onClick={() => setMapOpen(true)} className="text-[13px] text-pine underline-offset-2 hover:underline" data-testid={`${idPrefix}-open-map`}>
          지도에서 직접 선택
        </button>
      )}

      <div className={cn('flex items-center justify-between gap-2 rounded-md px-3 py-2 text-[13px]', value.point ? 'bg-pine-soft text-pine-deep' : 'bg-ink/[0.04] text-mute')} data-testid="location-state">
        {value.point ? (
          <>
            <span className="inline-flex items-center gap-1.5">
              <Check className="size-4" /> 위치 확인됨 · {value.source === 'address_api' ? '주소로 찾은 위치' : '지도에서 고른 위치'}
            </span>
            <button type="button" className="inline-flex items-center gap-1 text-[12px] underline-offset-2 hover:underline" onClick={() => onChange({ ...value, point: null, source: null })}>
              <X className="size-3.5" /> 위치 지우기
            </button>
          </>
        ) : (
          <span>위치를 고르지 않으면 &lsquo;위치 미확인&rsquo;으로 저장되고 지도에는 표시되지 않습니다.</span>
        )}
      </div>
    </div>
  );
}
