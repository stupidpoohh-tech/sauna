/**
 * 지도에서 위치를 고르는 컴포넌트(MapLibre).
 * - 지도를 누르면 그 자리에 핀을 놓고, 핀은 끌어서 옮길 수 있습니다.
 * - 주소 검색으로 받은 좌표가 들어오면 그 위치로 이동해 핀을 표시합니다.
 * - 주소 API 없이도 동작합니다. 지도를 불러오지 못하면 이유를 표시하고 좌표를 만들지 않습니다.
 * 좌표는 내부 값이며 사용자에게 입력을 받지 않습니다. MapLibre에는 항상 [lng, lat] 순서로 전달합니다.
 */
import { useEffect, useRef, useState } from 'react';
import { Crosshair, LocateFixed, Minus, Plus } from 'lucide-react';
import { atlasStyles, loadSDK } from '@/components/map/maplibre';
import type { MapStatus } from '@/components/map/AtlasMap';
import { insideKorea } from '@/lib/domain/normalize';
import { IconButton, Spinner } from '@/components/ui';

/* eslint-disable @typescript-eslint/no-explicit-any */
type MlMap = any;
type Marker = any;
const DEFAULT_CENTER: [number, number] = [126.978, 37.5665]; // [lng, lat] 서울시청
const KOREA_BOUNDS: [[number, number], [number, number]] = [
  [124.5, 33.0],
  [132.0, 38.7],
];
import { toast } from '@/stores/toast';

export interface PickedPoint {
  lat: number;
  lng: number;
}

function pinEl(): HTMLElement {
  const wrap = document.createElement('div');
  wrap.setAttribute('data-testid', 'picker-marker');
  wrap.setAttribute('aria-label', '선택한 위치(끌어서 옮길 수 있음)');
  wrap.innerHTML =
    '<svg width="34" height="44" viewBox="0 0 34 44" aria-hidden="true" style="display:block;filter:drop-shadow(0 2px 3px rgb(0 0 0 / .3))"><path d="M17 43c0 0 15-15.2 15-26A15 15 0 0 0 2 17c0 10.8 15 26 15 26z" fill="#304F46" stroke="#fff" stroke-width="2.5"/><circle cx="17" cy="17" r="5.5" fill="#fff"/></svg>';
  wrap.style.cursor = 'grab';
  return wrap;
}

const round = (n: number) => Math.round(n * 1e7) / 1e7;

export function LocationPicker({
  value,
  onChange,
  focusKey,
  className,
  onStatus,
}: {
  value: PickedPoint | null;
  onChange: (p: PickedPoint) => void;
  /** 바뀌면 value 위치로 지도를 이동합니다(주소 선택 직후 등). */
  focusKey?: string;
  className?: string;
  onStatus?: (s: MapStatus) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const [status, setStatus] = useState<MapStatus>('loading');
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const valueRef = useRef(value);
  valueRef.current = value;

  useEffect(() => onStatus?.(status), [status, onStatus]);

  const place = (p: PickedPoint) => {
    const m = map.current;
    if (!m) return;
    if (!marker.current) {
      void loadSDK().then((ml) => {
        if (!map.current || marker.current) return;
        const mk = new ml.Marker({ element: pinEl(), anchor: 'bottom', draggable: true }).setLngLat([p.lng, p.lat]).addTo(map.current);
        mk.on('dragend', () => {
          const ll = mk.getLngLat();
          if (!insideKorea(ll.lat, ll.lng)) {
            toast.error(new Error('대한민국 범위 밖입니다. 핀을 다시 옮겨 주세요.'));
            const prev = valueRef.current;
            if (prev) mk.setLngLat([prev.lng, prev.lat]);
            return;
          }
          onChangeRef.current({ lat: round(ll.lat), lng: round(ll.lng) });
        });
        marker.current = mk;
      });
    } else marker.current.setLngLat([p.lng, p.lat]);
  };

  useEffect(() => {
    if (status !== 'loading') return;
    let cancelled = false;
    let loaded = false;
    let ro: ResizeObserver | null = null;
    const timer = window.setTimeout(() => !loaded && !cancelled && setStatus('error'), 15000);
    const styles = atlasStyles();
    let triedFallback = false;
    loadSDK()
      .then((ml) => {
        if (cancelled || !box.current) return;
        const v = valueRef.current;
        let m: MlMap;
        try {
          m = new ml.Map({
            container: box.current,
            style: styles.primary,
            center: v ? [v.lng, v.lat] : DEFAULT_CENTER,
            zoom: v ? 17 : 11,
            maxBounds: [
              [KOREA_BOUNDS[0][0] - 2, KOREA_BOUNDS[0][1] - 2],
              [KOREA_BOUNDS[1][0] + 2, KOREA_BOUNDS[1][1] + 2],
            ],
            attributionControl: { compact: true },
            dragRotate: false,
            pitchWithRotate: false,
            touchPitch: false,
          });
        } catch {
          setStatus('error');
          return;
        }
        map.current = m;
        m.touchZoomRotate.disableRotation();
        let styleReady = false;
        m.on('style.load', () => (styleReady = true));
        m.on('error', () => {
          if (loaded || styleReady) return; // 스타일을 읽은 뒤의 타일·글꼴 오류는 무시
          if (!triedFallback) {
            triedFallback = true; // 자체 스타일 실패 시 OpenFreeMap Positron
            m.setStyle(styles.fallback);
          } else setStatus('error');
        });
        m.on('load', () => {
          loaded = true;
          window.clearTimeout(timer);
          setStatus('ready');
          if (valueRef.current) place(valueRef.current);
        });
        m.on('click', (e: any) => {
          const { lat, lng } = e.lngLat;
          if (!insideKorea(lat, lng)) return toast.error(new Error('대한민국 범위 안에서 골라 주세요.'));
          const p = { lat: round(lat), lng: round(lng) };
          place(p);
          onChangeRef.current(p);
        });
        ro = new ResizeObserver(() => m.resize());
        ro.observe(box.current);
      })
      .catch(() => !cancelled && setStatus('error'));
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      ro?.disconnect();
      marker.current?.remove();
      marker.current = null;
      map.current?.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 외부에서 좌표가 들어오면(주소 → 좌표) 핀과 화면을 맞춥니다.
  useEffect(() => {
    if (status !== 'ready' || !map.current) return;
    if (value) place(value);
    else {
      marker.current?.remove();
      marker.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value?.lat, value?.lng, status]);

  useEffect(() => {
    if (status === 'ready' && map.current && valueRef.current && focusKey) {
      map.current.jumpTo({ center: [valueRef.current.lng, valueRef.current.lat], zoom: 17 });
    }
  }, [focusKey, status]);

  const locate = () => {
    if (!navigator.geolocation) return toast.error(new Error('이 브라우저는 위치 정보를 지원하지 않습니다.'));
    navigator.geolocation.getCurrentPosition(
      (pos) => map.current?.flyTo({ center: [pos.coords.longitude, pos.coords.latitude], zoom: 16 }),
      (err) => toast.error(new Error(err.code === err.PERMISSION_DENIED ? '위치 권한이 거부되었습니다.' : '현재 위치를 확인하지 못했습니다.')),
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const pinCenter = () => {
    const m = map.current;
    if (!m) return;
    const c = m.getCenter();
    if (!insideKorea(c.lat, c.lng)) return toast.error(new Error('대한민국 범위 안에서 골라 주세요.'));
    const p = { lat: round(c.lat), lng: round(c.lng) };
    place(p);
    onChange(p);
  };

  return (
    <div className={className}>
      <div className="relative h-64 overflow-hidden rounded-md border border-line bg-[#e9ece6] sm:h-80" data-testid="location-picker" data-status={status}>
        <div ref={box} style={{ position: 'absolute', inset: 0 }} />
        {status === 'loading' && (
          <div className="absolute inset-0 grid place-items-center">
            <Spinner />
          </div>
        )}
        {status === 'ready' && (
          <>
            <div className="absolute top-2 right-2 z-10 flex flex-col overflow-hidden rounded-md border border-line bg-surface shadow-float">
              <IconButton label="확대" onClick={() => map.current?.zoomIn()}>
                <Plus className="size-4" />
              </IconButton>
              <IconButton label="축소" onClick={() => map.current?.zoomOut()}>
                <Minus className="size-4" />
              </IconButton>
              <IconButton label="현재 위치로 이동" onClick={locate}>
                <LocateFixed className="size-4" />
              </IconButton>
            </div>
            {!value && (
              <p className="pointer-events-none absolute inset-x-2 top-2 mr-12 rounded-md bg-surface/95 px-2.5 py-1.5 text-[12px] shadow-float">
                지도를 눌러 시설 입구 위치에 핀을 놓아 주세요.
              </p>
            )}
          </>
        )}
        {status === 'error' && (
          <div className="absolute inset-0 grid place-items-center p-4 text-center text-[13px] text-mute" data-testid="picker-unavailable">
            지도를 불러오지 못했습니다. 네트워크·WebGL 지원을 확인하거나, 위치 미확인으로 저장해 주세요. 임의의 좌표는 만들지 않습니다.
          </div>
        )}
      </div>
      {status === 'ready' && (
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[12px] text-mute">
          <span data-testid="picked-coords" data-lat={value?.lat ?? ''} data-lng={value?.lng ?? ''}>
            {value ? '핀 위치가 선택되었습니다. 끌어서 정확한 입구로 옮길 수 있습니다.' : '아직 위치를 고르지 않았습니다.'}
          </span>
          <button type="button" onClick={pinCenter} className="inline-flex items-center gap-1 text-pine underline-offset-2 hover:underline">
            <Crosshair className="size-3.5" /> 화면 가운데에 핀 놓기
          </button>
        </div>
      )}
    </div>
  );
}
