/**
 * Kakao Maps JavaScript SDK loader + place search via the SDK's `services` library.
 * Uses only the JavaScript key (domain-restricted in the Kakao console); no REST key in the browser.
 */
import { config } from '../config';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    kakao?: any;
  }
}

export type KakaoStatus = 'unconfigured' | 'loading' | 'ready' | 'error';

let loading: Promise<any> | null = null;

export function loadKakao(timeoutMs = 12000): Promise<any> {
  if (!config.kakaoConfigured) return Promise.reject(new Error('unconfigured'));
  if (window.kakao?.maps?.LatLng) return Promise.resolve(window.kakao);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `https://dapi.kakao.com/v2/maps/sdk.js?appkey=${encodeURIComponent(config.kakaoJsKey)}&autoload=false&libraries=services,clusterer`;
    script.async = true;
    const timer = window.setTimeout(() => reject(new Error('timeout')), timeoutMs);
    script.onload = () => {
      if (!window.kakao?.maps?.load) {
        window.clearTimeout(timer);
        reject(new Error('sdk'));
        return;
      }
      window.kakao.maps.load(() => {
        window.clearTimeout(timer);
        resolve(window.kakao);
      });
    };
    script.onerror = () => {
      window.clearTimeout(timer);
      reject(new Error('network'));
    };
    document.head.appendChild(script);
  }).catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

export interface PlaceSearchResult {
  id: string;
  name: string;
  category: string;
  address: string;
  roadAddress: string;
  lat: number;
  lng: number;
  phone: string;
  url: string;
}

export async function searchPlaces(query: string): Promise<PlaceSearchResult[]> {
  const kakao = await loadKakao();
  return new Promise((resolve, reject) => {
    const ps = new kakao.maps.services.Places();
    ps.keywordSearch(
      query,
      (data: any[], status: string) => {
        if (status === kakao.maps.services.Status.OK) {
          resolve(
            data.map((d) => ({
              id: String(d.id),
              name: d.place_name,
              category: d.category_name ?? '',
              address: d.address_name ?? '',
              roadAddress: d.road_address_name ?? '',
              lat: Number(d.y),
              lng: Number(d.x),
              phone: d.phone ?? '',
              url: d.place_url ?? '',
            })),
          );
        } else if (status === kakao.maps.services.Status.ZERO_RESULT) resolve([]);
        else reject(new Error('search_failed'));
      },
      { size: 15 },
    );
  });
}

export async function geocodeAddress(address: string): Promise<{ lat: number; lng: number; address: string } | null> {
  const kakao = await loadKakao();
  return new Promise((resolve) => {
    const geocoder = new kakao.maps.services.Geocoder();
    geocoder.addressSearch(address, (data: any[], status: string) => {
      if (status === kakao.maps.services.Status.OK && data[0]) {
        resolve({ lat: Number(data[0].y), lng: Number(data[0].x), address: data[0].address_name });
      } else resolve(null);
    });
  });
}

export function kakaoMapLink(name: string, lat: number | null, lng: number | null): string {
  if (lat == null || lng == null) return `https://map.kakao.com/?q=${encodeURIComponent(name)}`;
  return `https://map.kakao.com/link/map/${encodeURIComponent(name)},${lat},${lng}`;
}

export async function findAddressPoint(address: string): Promise<{ lat: number; lng: number }> {
  const sdk = await loadKakao();
  return new Promise((resolve, reject) => {
    new sdk.maps.services.Geocoder().addressSearch(address, (rows: { x: string; y: string }[], status: string) => {
      const lat = Number(rows?.[0]?.y);
      const lng = Number(rows?.[0]?.x);
      if (status === sdk.maps.services.Status.OK && Number.isFinite(lat) && Number.isFinite(lng)) resolve({ lat, lng });
      else reject(new Error('주소를 찾지 못했습니다. 지도에서 위치를 선택해 주세요.'));
    });
  });
}
