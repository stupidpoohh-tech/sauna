import { useEffect, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import { createAtlasMap, type AtlasController, type MapView } from './maplibre';
export type { MapView } from './maplibre';
export type MapStatus = 'loading' | 'ready' | 'error';
import { IconButton, Spinner } from '@/components/ui';
import { toast } from '@/stores/toast';
import { markerSize } from '@/lib/domain/places';

export interface MapPoint {
  id: string;
  lat: number;
  lng: number;
  title: string;
  /** personal markers */
  count?: number;
  planned?: boolean;
  favorite?: boolean;
  /** 내부용: 이름표 겹침 처리 때 선택된 핀을 우선합니다. */
  selected?: boolean;
}

function markerEl(p: MapPoint, variant: 'public' | 'personal', selected: boolean, onClick: () => void): HTMLElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'atlas-marker';
  const personal = variant === 'personal';
  const visits = p.count ?? 0;
  el.dataset.selected = String(selected);
  el.dataset.outline = String(personal && (visits === 0 || p.planned));
  el.dataset.planned = String(personal && Boolean(p.planned));
  el.title = p.title;
  el.setAttribute('aria-label', [p.title, personal && visits > 0 && `방문 ${visits}회`, personal && p.planned && '한탕 계획', personal && p.favorite && '즐겨찾기'].filter(Boolean).join(', '));
  const symbol = document.createElement('span');
  symbol.className = 'atlas-bath-symbol';
  symbol.setAttribute('aria-hidden', 'true');
  const pin = document.createElement('img');
  pin.src = '/icons/hot-spring.svg';
  pin.alt = '';
  pin.className = 'atlas-pin-art';
  pin.onerror = () => { pin.remove(); symbol.textContent = '♨'; };
  symbol.appendChild(pin);
  if (personal) symbol.style.setProperty('--marker-size', Math.min(40, markerSize(visits)) + 'px');
  // 핀 위 이름표. 다른 이름표와 겹치면 지도 쪽에서 숨깁니다(data-label=hidden).
  const label = document.createElement('span');
  label.className = 'atlas-marker-label';
  label.setAttribute('aria-hidden', 'true');
  label.textContent = p.title;
  el.appendChild(label);
  el.appendChild(symbol);
  if (personal && visits > 0) {
    const badge = document.createElement('span');
    badge.className = 'atlas-visit-count';
    badge.textContent = String(visits);
    symbol.appendChild(badge);
  }
  if (personal && p.favorite) {
    const star = document.createElement('span');
    star.className = 'atlas-favorite';
    star.textContent = '★';
    symbol.appendChild(star);
  }
  el.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });
  return el;
}

export function AtlasMap({
  points,
  variant,
  selectedId,
  onSelect,
  onStatus,
  fitKey,
  onPick,
  onView,
  onLocate,
  className,
  cooperative = false,
}: {
  points: MapPoint[];
  variant: 'public' | 'personal';
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onStatus?: (s: MapStatus) => void;
  fitKey?: string;
  onPick?: (point: { lng: number; lat: number }) => void;
  /** 보이는 지도 범위가 바뀔 때(이동·확대·크기 변경) 호출합니다. */
  onView?: (view: MapView) => void;
  /** 지도 위 '현재 위치' 버튼으로 위치를 받았을 때(거리순 정렬 등에 씁니다). */
  onLocate?: (pos: { lat: number; lng: number }) => void;
  className?: string;
  /** 페이지 스크롤 안에 넣은 지도(두 손가락으로 조작). 전체화면에서는 false로 바꿉니다. */
  cooperative?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<AtlasController | null>(null);
  const [status, setStatus] = useState<MapStatus>('loading');
  const selection = useRef(onSelect);
  selection.current = onSelect;
  const pick = useRef(onPick);
  pick.current = onPick;
  const viewCb = useRef(onView);
  viewCb.current = onView;
  const wantsView = Boolean(onView);

  useEffect(() => {
    const controller = new AbortController();
    createAtlasMap(box.current!, controller.signal, point => { selection.current(null); pick.current?.(point); }, { cooperative })
      .then(instance => {
        if (!controller.signal.aborted) {
          map.current = instance;
          setStatus('ready');
        }
      })
      .catch(() => { if (!controller.signal.aborted) setStatus('error'); });
    return () => { controller.abort(); map.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { onStatus?.(status); }, [status, onStatus]);
  useEffect(() => { if (status === 'ready') map.current?.setCooperative(cooperative); }, [cooperative, status]);
  useEffect(() => {
    if (status !== 'ready') return;
    return map.current?.markers(points.map(p => ({ ...p, selected: p.id === selectedId })), p => markerEl(p, variant, p.id === selectedId, () => selection.current(p.id)));
  }, [points, variant, selectedId, status]);
  useEffect(() => {
    if (status !== 'ready' || !wantsView) return;
    return map.current?.view(v => viewCb.current?.(v));
  }, [status, wantsView]);
  const lastFit = useRef('');
  useEffect(() => {
    const key = JSON.stringify([fitKey, points.map(p => [p.id,p.lng,p.lat])]);
    if (status === 'ready' && key !== lastFit.current) {
      lastFit.current = key;
      map.current?.fit(points);
    }
  }, [points, fitKey, status]);
  useEffect(() => {
    const p = points.find(p => p.id === selectedId);
    if (p && status === 'ready') map.current?.center(p.lng, p.lat);
  }, [selectedId, points, status]);
  const locate = () => {
    if (!navigator.geolocation) return toast.error(new Error('이 브라우저는 위치 정보를 지원하지 않습니다.'));
    navigator.geolocation.getCurrentPosition(pos => { map.current?.center(pos.coords.longitude, pos.coords.latitude, 14); onLocate?.({ lat: pos.coords.latitude, lng: pos.coords.longitude }); },
      () => toast.error(new Error('현재 위치를 확인하지 못했습니다. 위치 권한을 확인해 주세요.')), { timeout: 8000 });
  };
  return (
    <div className={`relative h-full w-full bg-[#F8F3E5] ${className ?? ''}`}>
      <div ref={box} className="absolute inset-0" style={{ position: 'absolute', inset: 0, touchAction: cooperative ? undefined : 'none' }} />
      {status === 'loading' && (
        <div className="absolute inset-0 grid place-items-center">
          <Spinner />
        </div>
      )}
      {status === 'ready' && (
        <div className="absolute right-3 top-3 z-10 flex flex-col overflow-hidden rounded-md atlas-controls border bg-white shadow-float">
          <IconButton label="확대" onClick={() => map.current?.zoom(1)}>
            <Plus className="size-4" />
          </IconButton>
          <IconButton label="축소" onClick={() => map.current?.zoom(-1)}>
            <Minus className="size-4" />
          </IconButton>
          <IconButton label="현재 위치" onClick={locate}>
            <LocateFixed className="size-4" />
          </IconButton>
        </div>
      )}
    </div>
  );
}

export function MapUnavailableNotice({ status }: { status: MapStatus }) {
  if (status === 'ready' || status === 'loading') return null;
  return (
    <p className="text-[12px] text-mute" data-testid="map-unavailable">
      지도를 불러오지 못해 목록으로 표시합니다.
    </p>
  );
}
