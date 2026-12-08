import type { MapPoint } from './AtlasMap';
export interface AtlasController {
  markers(points: MapPoint[], render: (point: MapPoint) => HTMLElement): () => void;
  fit(points: MapPoint[]): void;
  center(lng: number, lat: number, zoom?: number): void;
  zoom(delta: number): void;
  setCooperative(on: boolean): void;
}
export function createAtlasMap(container: HTMLElement, signal: AbortSignal, deselect: (point: { lng: number; lat: number }) => void, options?: { cooperative?: boolean }): Promise<AtlasController>;
/* eslint-disable @typescript-eslint/no-explicit-any */
/** CDN에서 불러온 maplibregl 전역 객체 */
export function loadSDK(): Promise<any>;
export function atlasStyles(): { primary: string; fallback: string };
