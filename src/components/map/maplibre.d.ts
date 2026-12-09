import type { MapPoint } from './AtlasMap';
export interface MapView { west: number; south: number; east: number; north: number; zoom: number }
export interface AtlasController {
  markers(points: MapPoint[], render: (point: MapPoint) => HTMLElement): () => void;
  fit(points: MapPoint[]): void;
  center(lng: number, lat: number, zoom?: number): void;
  zoom(delta: number): void;
  setCooperative(on: boolean): void;
  /** 이동·확대·크기 변경 때마다 현재 보이는 범위를 알려 줍니다. 해제 함수를 돌려줍니다. */
  view(cb: (v: MapView) => void): () => void;
}
export function createAtlasMap(container: HTMLElement, signal: AbortSignal, deselect: (point: { lng: number; lat: number }) => void, options?: { cooperative?: boolean }): Promise<AtlasController>;
/* eslint-disable @typescript-eslint/no-explicit-any */
/** CDN에서 불러온 maplibregl 전역 객체 */
export function loadSDK(): Promise<any>;
export function atlasStyles(): { primary: string; fallback: string };
