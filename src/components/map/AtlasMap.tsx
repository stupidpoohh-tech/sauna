import { useEffect, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import { createAtlasMap, type AtlasController } from './maplibre';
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
}

function markerEl(p: MapPoint, variant: 'public' | 'personal', selected: boolean, onClick: () => void): HTMLElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'atlas-marker';
  el.style.transform = 'none';
  el.dataset.selected = String(selected);
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', p.title);
  el.title = p.title;
  if (variant === 'public') {
    el.textContent = '♨';
    el.style.color = 'white';
    const s = selected ? 32 : 26;
    Object.assign(el.style, { width: `${s}px`, height: `${s}px`, background: '#0756AB', border: '2.5px solid #fff', boxShadow: '0 1px 4px rgb(0 0 0 / 0.25)' });
  } else {
    const visited = (p.count ?? 0) > 0;
    const s = visited ? markerSize(p.count ?? 0) : 28;
    Object.assign(el.style, {
      width: `${s}px`,
      height: `${s}px`,
      background: visited ? '#073C80' : 'rgba(255,255,255,0.92)',
      color: visited ? '#fff' : '#073C80',
      border: visited ? '2px solid #fff' : '2px solid #073C80',
      boxShadow: '0 1px 5px rgb(0 0 0 / 0.22)',
      position: 'relative',
    });
    el.textContent = visited ? String(p.count) : '';
    if (!visited) el.innerHTML = '<span style="width:6px;height:6px;border-radius:9999px;background:#073C80;display:block"></span>';
    if (p.planned && visited) {
      const b = document.createElement('span');
      Object.assign(b.style, { position: 'absolute', top: '-5px', right: '-5px', width: '14px', height: '14px', borderRadius: '9999px', background: '#fff', border: '2px solid #073C80' });
      b.title = '방문 예정';
      el.appendChild(b);
    }
    if (p.favorite) {
      const f = document.createElement('span');
      Object.assign(f.style, { position: 'absolute', bottom: '-6px', left: '50%', transform: 'translateX(-50%)', fontSize: '10px', lineHeight: '1', color: '#C9A66B' });
      f.textContent = '★';
      el.appendChild(f);
    }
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
  className,
}: {
  points: MapPoint[];
  variant: 'public' | 'personal';
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onStatus?: (s: MapStatus) => void;
  fitKey?: string;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<AtlasController | null>(null);
  const [status, setStatus] = useState<MapStatus>('loading');
  const selection = useRef(onSelect);
  selection.current = onSelect;

  useEffect(() => {
    const controller = new AbortController();
    createAtlasMap(box.current!, controller.signal, () => selection.current(null))
      .then(instance => {
        if (!controller.signal.aborted) {
          map.current = instance;
          setStatus('ready');
        }
      })
      .catch(() => { if (!controller.signal.aborted) setStatus('error'); });
    return () => { controller.abort(); map.current = null; };
  }, []);
  useEffect(() => { onStatus?.(status); }, [status, onStatus]);
  useEffect(() => {
    if (status !== 'ready') return;
    return map.current?.markers(points, p => markerEl(p, variant, p.id === selectedId, () => selection.current(p.id)));
  }, [points, variant, selectedId, status]);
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
    navigator.geolocation.getCurrentPosition(pos => map.current?.center(pos.coords.longitude, pos.coords.latitude, 14),
      () => toast.error(new Error('현재 위치를 확인하지 못했습니다. 위치 권한을 확인해 주세요.')), { timeout: 8000 });
  };
  return (
    <div className={`relative h-full w-full bg-[#e9ece6] ${className ?? ''}`}>
      <div ref={box} className="absolute inset-0" style={{ position: 'absolute', inset: 0, touchAction: 'none' }} />
      {status === 'loading' && (
        <div className="absolute inset-0 grid place-items-center">
          <Spinner />
        </div>
      )}
      {status === 'ready' && (
        <div className="absolute right-3 bottom-10 z-10 flex flex-col overflow-hidden rounded-md border border-line bg-surface shadow-float">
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
