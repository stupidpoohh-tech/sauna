/**
 * 주소 검색·좌표 변환 클라이언트. 같은 출처의 서버 함수(/api/address/*)만 호출하며 키를 다루지 않습니다.
 * - 입력할 때마다 호출하지 않습니다(검색 버튼·Enter로만 호출).
 * - 좌표는 주소 후보를 고른 뒤에만 요청합니다.
 * - 같은 요청은 진행 중인 것을 공유하고, 결과는 메모리에 보관합니다.
 * - 연속 호출은 최소 간격을 두고 차례로 보냅니다(일괄 처리 시 호출 제한 대비).
 */
import { api } from '@/lib/api';
import { config } from '@/lib/config';

export interface CoordKey {
  admCd: string;
  rnMgtSn: string;
  udrtYn: string;
  buldMnnm: string;
  buldSlno: string;
}

export interface AddressCandidate {
  roadAddress: string;
  roadAddressFull: string;
  parcelAddress: string;
  zipCode: string;
  buildingName: string;
  sido: string;
  sigungu: string;
  emd: string;
  coordKey: CoordKey;
}

export interface AddressSearchResult {
  total: number;
  page: number;
  perPage: number;
  items: AddressCandidate[];
}

export interface Coordinates {
  lat: number;
  lng: number;
}

export type AddressErrorCode =
  | 'not_configured'
  | 'unavailable' // 서버 함수에 접속 불가(정적 호스팅만 있는 경우 등)
  | 'invalid_request'
  | 'unauthenticated'
  | 'key_rejected'
  | 'rate_limited'
  | 'upstream_error'
  | 'coord_not_found'
  | 'conversion_failed';

export class AddressApiError extends Error {
  constructor(
    public readonly code: AddressErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export const ADDRESS_ERROR_TEXT: Record<AddressErrorCode, string> = {
  not_configured: '주소 검색 API 키가 서버에 설정되지 않았습니다. 지도에서 직접 위치를 고를 수 있습니다.',
  unavailable: '주소 검색 서버에 연결하지 못했습니다. 지도에서 직접 위치를 고를 수 있습니다.',
  invalid_request: '검색어를 확인해 주세요. 도로명과 건물번호(예: 세종대로 110) 또는 동과 지번(예: 태평로1가 31)으로 검색할 수 있습니다.',
  unauthenticated: '로그인이 필요합니다. 다시 로그인해 주세요.',
  key_rejected: '주소 API가 승인키를 거부했습니다. 운영자에게 키 설정 확인을 요청해 주세요.',
  rate_limited: '주소 검색 요청이 많습니다. 잠시 후 다시 시도해 주세요.',
  upstream_error: '주소 API가 응답하지 않습니다. 잠시 후 다시 시도하거나 지도에서 직접 위치를 골라 주세요.',
  coord_not_found: '이 주소의 좌표 정보가 없습니다. 지도에서 직접 위치를 골라 주세요.',
  conversion_failed: '좌표 변환에 실패했습니다. 임의의 위치를 만들지 않았습니다. 지도에서 직접 고르거나 위치 미확인으로 저장해 주세요.',
};

export interface AddressServiceStatus {
  reachable: boolean;
  search: boolean;
  coord: boolean;
}

const MIN_GAP_MS = 350;
let lastSent = 0;
let chain: Promise<unknown> = Promise.resolve();

/** 호출을 차례로, 최소 간격을 두고 보냅니다. */
function throttled<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    const wait = lastSent + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastSent = Date.now();
    return fn();
  });
  chain = run.catch(() => undefined);
  return run;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  if (!config.addressApiBase) throw new AddressApiError('not_configured', ADDRESS_ERROR_TEXT.not_configured);
  const token = await api.getAccessToken().catch(() => null);
  let res: Response;
  try {
    res = await fetch(`${config.addressApiBase}${path}`, {
      ...init,
      headers: { accept: 'application/json', ...(init?.body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    });
  } catch {
    throw new AddressApiError('unavailable', ADDRESS_ERROR_TEXT.unavailable);
  }
  const type = res.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) throw new AddressApiError('unavailable', ADDRESS_ERROR_TEXT.unavailable); // SPA 대체 페이지 등
  const body = (await res.json().catch(() => null)) as { error?: { code?: AddressErrorCode; message?: string } } | null;
  if (!res.ok || body?.error) {
    const code = (body?.error?.code && body.error.code in ADDRESS_ERROR_TEXT ? body.error.code : res.status === 429 ? 'rate_limited' : 'upstream_error') as AddressErrorCode;
    const msg = code === 'invalid_request' && body?.error?.message ? body.error.message : ADDRESS_ERROR_TEXT[code];
    throw new AddressApiError(code, msg);
  }
  return body as T;
}

let statusPromise: Promise<AddressServiceStatus> | null = null;
export function getAddressStatus(): Promise<AddressServiceStatus> {
  if (!config.addressApiBase) return Promise.resolve({ reachable: false, search: false, coord: false });
  statusPromise ??= call<{ search: boolean; coord: boolean }>('/status')
    .then((s) => ({ reachable: true, search: Boolean(s.search), coord: Boolean(s.coord) }))
    .catch(() => {
      statusPromise = null; // 다음에 다시 확인
      return { reachable: false, search: false, coord: false };
    });
  return statusPromise;
}

const memo = new Map<string, { at: number; value: unknown }>();
const inflight = new Map<string, Promise<unknown>>();
const TTL = 10 * 60_000;

function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const m = memo.get(key);
  if (m && Date.now() - m.at < TTL) return Promise.resolve(m.value as T);
  const f = inflight.get(key);
  if (f) return f as Promise<T>;
  const p = throttled(fn)
    .then((v) => {
      memo.set(key, { at: Date.now(), value: v });
      if (memo.size > 300) memo.delete(memo.keys().next().value!);
      return v;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export function normalizeKeyword(q: string): string {
  return q.replace(/\s+/g, ' ').trim();
}

export function searchAddress(query: string, page = 1): Promise<AddressSearchResult> {
  const q = normalizeKeyword(query);
  if (q.length < 2) return Promise.reject(new AddressApiError('invalid_request', '검색어를 두 글자 이상 입력해 주세요.'));
  return once(`s:${page}:${q}`, () => call<AddressSearchResult>(`/search?q=${encodeURIComponent(q)}&page=${page}`));
}

export function resolveCoordinates(k: CoordKey): Promise<Coordinates> {
  const key = `c:${k.admCd}:${k.rnMgtSn}:${k.udrtYn}:${k.buldMnnm}:${k.buldSlno}`;
  return once(key, async () => {
    const r = await call<{ lat: number; lng: number }>('/coord', { method: 'POST', body: JSON.stringify({ coordKey: k }) });
    return { lat: r.lat, lng: r.lng };
  });
}

/** 테스트용 */
export function _resetAddressClient() {
  memo.clear();
  inflight.clear();
  statusPromise = null;
}
