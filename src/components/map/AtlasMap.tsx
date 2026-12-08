/**
 * Kakao map with brand-styled custom markers and clustering.
 * Reports its status so pages can switch to the list fallback when the map is unavailable
 * (no key, SDK blocked, network failure). It never pretends to be connected.
 */
import { useEffect, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import { loadKakao, type KakaoStatus } from '@/lib/kakao/kakao';
import { config } from '@/lib/config';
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
  const el = document.createElement('div');
  el.className = 'atlas-marker';
  el.dataset.selected = String(selected);
  el.setAttribute('role', 'button');
  el.setAttribute('aria-label', p.title);
  el.title = p.title;
  if (variant === 'public') {
    const s = selected ? 22 : 16;
    Object.assign(el.style, { width: `${s}px`, height: `${s}px`, background: '#426C61', border: '2.5px solid #fff', boxShadow: '0 1px 4px rgb(0 0 0 / 0.25)' });
  } else {
    const visited = (p.count ?? 0) > 0;
    const s = visited ? markerSize(p.count ?? 0) : 28;
    Object.assign(el.style, {
      width: `${s}px`,
      height: `${s}px`,
      background: visited ? '#304F46' : 'rgba(255,255,255,0.92)',
      color: visited ? '#fff' : '#304F46',
      border: visited ? '2px solid #fff' : '2px solid #304F46',
      boxShadow: '0 1px 5px rgb(0 0 0 / 0.22)',
      position: 'relative',
    });
    el.textContent = visited ? String(p.count) : '';
    if (!visited) el.innerHTML = '<span style="width:6px;height:6px;border-radius:9999px;background:#304F46;display:block"></span>';
    if (p.planned && visited) {
      const b = document.createElement('span');
      Object.assign(b.style, { position: 'absolute', top: '-5px', right: '-5px', width: '14px', height: '14px', borderRadius: '9999px', background: '#fff', border: '2px solid #304F46' });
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
  onStatus?: (s: KakaoStatus) => void;
  fitKey?: string;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const map = useRef<any>(null);
  const kakaoRef = useRef<any>(null);
  const overlays = useRef<any[]>([]);
  const clusterer = useRef<any>(null);
  const [status, setStatus] = useState<KakaoStatus>(config.kakaoConfigured ? 'loading' : 'unconfigured');
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const lastFit = useRef<string | undefined>(undefined);

  useEffect(() => {
    onStatus?.(status);
  }, [status, onStatus]);

  useEffect(() => {
    if (!config.kakaoConfigured) return;
    let cancelled = false;
    loadKakao()
      .then((kakao) => {
        if (cancelled || !box.current) return;
        kakaoRef.current = kakao;
        map.current = new kakao.maps.Map(box.current, { center: new kakao.maps.LatLng(37.5665, 126.978), level: 8 });
        kakao.maps.event.addListener(map.current, 'click', () => onSelectRef.current(null));
        try {
          clusterer.current = new kakao.maps.MarkerClusterer({
            map: map.current,
            averageCenter: true,
            minLevel: 7,
            disableClickZoom: false,
            styles: [
              { width: '40px', height: '40px', background: 'rgba(48,79,70,0.88)', borderRadius: '9999px', color: '#fff', textAlign: 'center', lineHeight: '40px', fontWeight: '600', fontSize: '13px', border: '2px solid #fff' },
            ],
          });
        } catch {
          clusterer.current = null;
        }
        setStatus('ready');
      })
      .catch(() => !cancelled && setStatus('error'));
    return () => {
      cancelled = true;
    };
  }, []);

  // (re)draw markers
  useEffect(() => {
    const kakao = kakaoRef.current;
    if (status !== 'ready' || !kakao || !map.current) return;
    overlays.current.forEach((o) => o.setMap(null));
    clusterer.current?.clear?.();
    overlays.current = points.map(
      (p) =>
        new kakao.maps.CustomOverlay({
          position: new kakao.maps.LatLng(p.lat, p.lng),
          content: markerEl(p, variant, p.id === selectedId, () => onSelectRef.current(p.id)),
          zIndex: p.id === selectedId ? 10 : 1,
          clickable: true,
        }),
    );
    let clustered = false;
    if (clusterer.current) {
      try {
        clusterer.current.addMarkers(overlays.current);
        clustered = true;
      } catch {
        clustered = false;
      }
    }
    if (!clustered) overlays.current.forEach((o) => o.setMap(map.current));

    const key = fitKey ?? points.map((p) => p.id).join(',');
    if (lastFit.current !== key && points.length) {
      lastFit.current = key;
      const bounds = new kakao.maps.LatLngBounds();
      points.forEach((p) => bounds.extend(new kakao.maps.LatLng(p.lat, p.lng)));
      if (points.length === 1) {
        map.current.setCenter(new kakao.maps.LatLng(points[0].lat, points[0].lng));
        map.current.setLevel(4);
      } else map.current.setBounds(bounds, 40, 40, 160, 40);
    }
  }, [points, status, selectedId, variant, fitKey]);

  // pan to selection
  useEffect(() => {
    const kakao = kakaoRef.current;
    const p = points.find((x) => x.id === selectedId);
    if (status === 'ready' && kakao && map.current && p) map.current.panTo(new kakao.maps.LatLng(p.lat, p.lng));
  }, [selectedId, status, points]);

  const locate = () => {
    if (!navigator.geolocation) return toast.error(new Error('이 브라우저는 위치 정보를 지원하지 않습니다.'));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const kakao = kakaoRef.current;
        if (kakao && map.current) {
          map.current.setCenter(new kakao.maps.LatLng(pos.coords.latitude, pos.coords.longitude));
          map.current.setLevel(5);
        }
      },
      (err) => toast.error(new Error(err.code === err.PERMISSION_DENIED ? '위치 권한이 거부되었습니다. 브라우저 설정에서 허용해 주세요.' : '현재 위치를 확인하지 못했습니다.')),
      { enableHighAccuracy: false, timeout: 8000 },
    );
  };

  return (
    <div className={`relative h-full w-full bg-[#e9ece6] ${className ?? ''}`}>
      <div ref={box} className="absolute inset-0" style={{ touchAction: 'none' }} />
      {status === 'loading' && (
        <div className="absolute inset-0 grid place-items-center">
          <Spinner />
        </div>
      )}
      {status === 'ready' && (
        <div className="absolute right-3 bottom-3 z-10 flex flex-col overflow-hidden rounded-md border border-line bg-surface shadow-float">
          <IconButton label="확대" onClick={() => map.current?.setLevel(map.current.getLevel() - 1)}>
            <Plus className="size-4" />
          </IconButton>
          <IconButton label="축소" onClick={() => map.current?.setLevel(map.current.getLevel() + 1)}>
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

export function MapUnavailableNotice({ status }: { status: KakaoStatus }) {
  if (status === 'ready' || status === 'loading') return null;
  return (
    <p className="text-[12px] text-mute" data-testid="map-unavailable">
      {status === 'unconfigured' ? '지도 API가 연결되지 않아 목록으로 표시합니다. (Kakao JavaScript 키 미설정)' : '지도를 불러오지 못해 목록으로 표시합니다. 네트워크 상태를 확인해 주세요.'}
    </p>
  );
}
