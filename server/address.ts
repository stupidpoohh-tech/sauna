/**
 * 주소 검색 · 좌표 변환 서버 로직 (Cloudflare Pages Functions와 Vite 개발 서버가 함께 사용).
 *
 * 상위 API: 행정안전부 도로명주소 개발자센터(business.juso.go.kr)
 *  - 주소검색 API  → 공공데이터포털 15057017 "실시간 주소정보 조회(검색API)"
 *  - 좌표제공 API  → 공공데이터포털 15056663 "실시간 주소별 좌표정보 조회(검색API)"
 *
 * 공공데이터포털 명세에서 확인한 것: 요청/응답 항목(승인키·현재 페이지·페이지당 행 수·검색어·결과형식(json),
 * 행정구역코드·도로명코드·지하여부·건물본번·건물부번 → X/Y 좌표), 주소검색 응답 항목이 좌표 API 입력과 일치함.
 * 이 작업 환경에서 juso.go.kr 본 문서에 접속하지 못해(해외 IP TLS 차단 추정) 직접 확인하지 못한 것:
 * 엔드포인트 URL, 영문 파라미터 이름(confmKey 등), 응답 JSON 키 이름, 오류 코드 체계. 아래 값은 널리 쓰이는
 * 형태를 따랐고 URL은 환경 변수로 바꿀 수 있습니다. 좌표계는 개발자센터 Q&A 답변 기준 UTM-K(GRS80, EPSG:5179).
 *
 * 키는 서버 환경 변수에만 있고 응답에 절대 포함하지 않습니다.
 */
import proj4 from 'proj4';

export interface AddressEnv {
  JUSO_SEARCH_KEY?: string;
  JUSO_COORD_KEY?: string;
  JUSO_SEARCH_URL?: string;
  JUSO_COORD_URL?: string;
  /** 로그인 사용자만 허용할 때 토큰 확인에 사용(공개 값). 없으면 VITE_ 이름을 읽습니다. */
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  /** 'false'이면 로그인 확인을 건너뜁니다(로컬 체험 모드 배포용). 기본: Supabase 값이 있으면 확인. */
  ADDRESS_REQUIRE_AUTH?: string;
}

export const DEFAULT_SEARCH_URL = 'https://business.juso.go.kr/addrlink/addrLinkApi.do';
export const DEFAULT_COORD_URL = 'https://business.juso.go.kr/addrlink/addrCoordApi.do';

export type AddressErrorCode =
  | 'not_configured' // 서버에 키 없음
  | 'invalid_request' // 검색어/입력 형식 오류
  | 'unauthenticated' // 로그인 필요
  | 'key_rejected' // 상위 API가 키를 거부
  | 'rate_limited' // 호출 제한(우리 서버 또는 상위)
  | 'upstream_error' // 상위 API 오류·접속 실패·시간 초과
  | 'coord_not_found' // 좌표 결과 없음
  | 'conversion_failed'; // 좌표 변환 실패/범위 밖

export class AddressError extends Error {
  constructor(
    public readonly code: AddressErrorCode,
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

export interface CoordKey {
  admCd: string;
  rnMgtSn: string;
  udrtYn: string;
  buldMnnm: string;
  buldSlno: string;
}

export interface AddressCandidate {
  /** 도로명주소(참고항목 제외) */
  roadAddress: string;
  /** 전체 도로명주소(참고항목 포함) */
  roadAddressFull: string;
  /** 지번주소 */
  parcelAddress: string;
  zipCode: string;
  buildingName: string;
  sido: string;
  sigungu: string;
  emd: string;
  /** 좌표 API 입력값 */
  coordKey: CoordKey;
}

export interface SearchResult {
  total: number;
  page: number;
  perPage: number;
  items: AddressCandidate[];
}

export interface CoordResult {
  lat: number;
  lng: number;
  /** 원본 좌표(UTM-K) — 디버깅용, 저장하지 않음 */
  source: { crs: 'EPSG:5179'; x: number; y: number };
}

// ── 좌표 변환 ────────────────────────────────────────────────────────────────
/** EPSG:5179 (Korea 2000 / Unified CS, GRS80 UTM-K) */
export const EPSG_5179 = '+proj=tmerc +lat_0=38 +lon_0=127.5 +k=0.9996 +x_0=1000000 +y_0=2000000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs';
const toWgs84 = proj4(EPSG_5179, 'EPSG:4326');

/** 대한민국 영역(여유 포함). 이 밖이면 변환 실패로 처리합니다. */
export const KOREA_BBOX = { minLng: 124.5, maxLng: 132.0, minLat: 33.0, maxLat: 38.7 };

export function insideKorea(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= KOREA_BBOX.minLat && lat <= KOREA_BBOX.maxLat && lng >= KOREA_BBOX.minLng && lng <= KOREA_BBOX.maxLng;
}

export function utmkToWgs84(x: number, y: number): { lat: number; lng: number } {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new AddressError('conversion_failed', '좌표 값이 올바르지 않습니다.', 422);
  const [lng, lat] = toWgs84.forward([x, y]);
  if (!insideKorea(lat, lng)) throw new AddressError('conversion_failed', '변환한 좌표가 대한민국 범위를 벗어났습니다.', 422);
  return { lat: Math.round(lat * 1e7) / 1e7, lng: Math.round(lng * 1e7) / 1e7 };
}

// ── 입력 검증 ────────────────────────────────────────────────────────────────
/** 검색어 정리: 상위 API가 거부하는 특수문자 제거, 공백 정리, 길이 제한. */
export function cleanKeyword(raw: string): string {
  return raw
    .replace(/[%=<>[\]{}"'`;\\|^*$#&+]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}

const digits = (v: unknown, max: number) => typeof v === 'string' && new RegExp(`^\\d{1,${max}}$`).test(v);

export function validCoordKey(k: unknown): k is CoordKey {
  if (!k || typeof k !== 'object') return false;
  const o = k as Record<string, unknown>;
  return digits(o.admCd, 10) && digits(o.rnMgtSn, 12) && (o.udrtYn === '0' || o.udrtYn === '1') && digits(o.buldMnnm, 5) && digits(o.buldSlno, 5);
}

// ── 상위 응답 해석 ───────────────────────────────────────────────────────────
interface JusoCommon {
  errorCode?: string;
  errorMessage?: string;
  totalCount?: string;
  currentPage?: string | number;
  countPerPage?: string | number;
}

/** 상위 오류 코드를 우리 오류로. 코드 체계를 공식 문서로 확인하지 못해 메시지도 함께 봅니다. */
export function mapUpstreamError(common: JusoCommon): AddressError | null {
  const code = String(common.errorCode ?? '').trim();
  if (code === '0' || code === '') return null;
  const msg = String(common.errorMessage ?? '');
  if (/승인|KEY|키/i.test(msg) || code === 'E0001' || code === 'E0014') return new AddressError('key_rejected', '주소 API가 승인키를 거부했습니다. 서버 설정을 확인해 주세요.', 502);
  if (/초과|제한|트래픽|limit/i.test(msg)) return new AddressError('rate_limited', '주소 API 호출 한도를 넘었습니다. 잠시 후 다시 시도해 주세요.', 429);
  if (code === '-999' || /시스템|system/i.test(msg)) return new AddressError('upstream_error', '주소 API 시스템 오류입니다. 잠시 후 다시 시도해 주세요.', 502);
  return new AddressError('invalid_request', msg ? `검색어를 확인해 주세요. (${msg})` : '검색어를 확인해 주세요.', 400);
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());

export function mapSearchResponse(body: unknown): SearchResult {
  const results = (body as { results?: { common?: JusoCommon; juso?: unknown[] | null } })?.results;
  if (!results?.common) throw new AddressError('upstream_error', '주소 API 응답 형식이 예상과 다릅니다.', 502);
  const err = mapUpstreamError(results.common);
  if (err) throw err;
  const items: AddressCandidate[] = [];
  for (const raw of results.juso ?? []) {
    const j = raw as Record<string, unknown>;
    const coordKey = { admCd: str(j.admCd), rnMgtSn: str(j.rnMgtSn), udrtYn: str(j.udrtYn) || '0', buldMnnm: str(j.buldMnnm), buldSlno: str(j.buldSlno) || '0' };
    if (!validCoordKey(coordKey)) continue;
    items.push({
      roadAddress: str(j.roadAddrPart1) || str(j.roadAddr),
      roadAddressFull: str(j.roadAddr),
      parcelAddress: str(j.jibunAddr),
      zipCode: str(j.zipNo),
      buildingName: str(j.bdNm),
      sido: str(j.siNm),
      sigungu: str(j.sggNm),
      emd: str(j.emdNm),
      coordKey,
    });
  }
  return {
    total: Number(results.common.totalCount ?? items.length) || 0,
    page: Number(results.common.currentPage ?? 1) || 1,
    perPage: Number(results.common.countPerPage ?? items.length) || items.length,
    items,
  };
}

export function mapCoordResponse(body: unknown): CoordResult {
  const results = (body as { results?: { common?: JusoCommon; juso?: unknown[] | null } })?.results;
  if (!results?.common) throw new AddressError('upstream_error', '좌표 API 응답 형식이 예상과 다릅니다.', 502);
  const err = mapUpstreamError(results.common);
  if (err) throw err;
  const first = (results.juso ?? [])[0] as Record<string, unknown> | undefined;
  if (!first) throw new AddressError('coord_not_found', '이 주소의 좌표 정보가 없습니다. 지도에서 직접 위치를 골라 주세요.', 404);
  const x = Number(str(first.entX));
  const y = Number(str(first.entY));
  if (!str(first.entX) || !str(first.entY)) throw new AddressError('coord_not_found', '이 주소의 좌표 정보가 없습니다. 지도에서 직접 위치를 골라 주세요.', 404);
  const { lat, lng } = utmkToWgs84(x, y);
  return { lat, lng, source: { crs: 'EPSG:5179', x, y } };
}

// ── 호출 ────────────────────────────────────────────────────────────────────
export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

async function callUpstream(fetcher: Fetcher, url: string, params: Record<string, string>): Promise<unknown> {
  const u = new URL(url);
  for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  let res: Response;
  try {
    res = await fetcher(u.toString(), { method: 'GET', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  } catch {
    throw new AddressError('upstream_error', '주소 API에 접속하지 못했습니다. 잠시 후 다시 시도해 주세요.', 502);
  }
  if (res.status === 429) throw new AddressError('rate_limited', '주소 API 호출 한도를 넘었습니다. 잠시 후 다시 시도해 주세요.', 429);
  if (!res.ok) throw new AddressError('upstream_error', `주소 API 오류(HTTP ${res.status})`, 502);
  try {
    return await res.json();
  } catch {
    throw new AddressError('upstream_error', '주소 API 응답을 읽지 못했습니다.', 502);
  }
}

export async function searchAddress(env: AddressEnv, fetcher: Fetcher, rawKeyword: string, page = 1): Promise<SearchResult> {
  const key = env.JUSO_SEARCH_KEY?.trim();
  if (!key) throw new AddressError('not_configured', '주소 검색 API 키가 서버에 설정되지 않았습니다.', 503);
  const keyword = cleanKeyword(rawKeyword);
  if (keyword.length < 2) throw new AddressError('invalid_request', '검색어를 두 글자 이상 입력해 주세요.', 400);
  const p = Math.min(Math.max(1, Math.floor(page) || 1), 20);
  const body = await callUpstream(fetcher, env.JUSO_SEARCH_URL?.trim() || DEFAULT_SEARCH_URL, {
    confmKey: key,
    currentPage: String(p),
    countPerPage: '10',
    keyword,
    resultType: 'json',
  });
  return mapSearchResponse(body);
}

export async function coordForAddress(env: AddressEnv, fetcher: Fetcher, k: unknown): Promise<CoordResult> {
  const key = env.JUSO_COORD_KEY?.trim();
  if (!key) throw new AddressError('not_configured', '좌표 제공 API 키가 서버에 설정되지 않았습니다.', 503);
  if (!validCoordKey(k)) throw new AddressError('invalid_request', '주소 선택 정보가 올바르지 않습니다. 주소를 다시 검색해 주세요.', 400);
  const body = await callUpstream(fetcher, env.JUSO_COORD_URL?.trim() || DEFAULT_COORD_URL, {
    confmKey: key,
    admCd: k.admCd,
    rnMgtSn: k.rnMgtSn,
    udrtYn: k.udrtYn,
    buldMnnm: k.buldMnnm,
    buldSlno: k.buldSlno,
    resultType: 'json',
  });
  return mapCoordResponse(body);
}

// ── 호출 제한(인스턴스 메모리, 최선 노력) ───────────────────────────────────
/**
 * 클라이언트별 슬라이딩 윈도. Workers 인스턴스마다 따로 동작하므로 정확한 전역 제한은 아닙니다.
 * 정확한 제한이 필요하면 Cloudflare 대시보드의 Rate limiting rule을 함께 쓰세요(문서 참고).
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();
  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}
  take(id: string, now = Date.now()): boolean {
    const arr = (this.hits.get(id) ?? []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.limit) {
      this.hits.set(id, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(id, arr);
    if (this.hits.size > 5000) this.hits.clear();
    return true;
  }
}

// ── 로그인 확인 ─────────────────────────────────────────────────────────────
const tokenCache = new Map<string, number>(); // token → expiry ms

export function authSettings(env: AddressEnv) {
  const url = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const anon = (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim();
  const required = env.ADDRESS_REQUIRE_AUTH?.trim() === 'false' ? false : Boolean(url && anon);
  return { url, anon, required };
}

export async function checkAuth(env: AddressEnv, fetcher: Fetcher, authorization: string | null): Promise<void> {
  const s = authSettings(env);
  if (!s.required) return;
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token) throw new AddressError('unauthenticated', '로그인 후 이용할 수 있습니다.', 401);
  const cached = tokenCache.get(token);
  if (cached && cached > Date.now()) return;
  let res: Response;
  try {
    res = await fetcher(`${s.url}/auth/v1/user`, { headers: { apikey: s.anon, authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
  } catch {
    throw new AddressError('upstream_error', '로그인 상태를 확인하지 못했습니다.', 502);
  }
  if (!res.ok) throw new AddressError('unauthenticated', '로그인이 만료되었습니다. 다시 로그인해 주세요.', 401);
  if (tokenCache.size > 2000) tokenCache.clear();
  tokenCache.set(token, Date.now() + 5 * 60_000);
}

// ── HTTP 처리(Functions·개발 서버 공통) ─────────────────────────────────────
export interface HandlerDeps {
  fetcher: Fetcher;
  limiter: RateLimiter;
  /** 같은 요청의 결과 캐시(선택). Cloudflare에서는 Cache API를 씁니다. */
  cache?: { get(k: string): Promise<unknown | undefined>; put(k: string, v: unknown, ttlSec: number): Promise<void> };
}

export const sharedLimiter = new RateLimiter(30, 60_000);

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra },
  });
}

function errorResponse(e: unknown): Response {
  if (e instanceof AddressError) return json({ error: { code: e.code, message: e.message } }, e.status, e.code === 'rate_limited' ? { 'retry-after': '30' } : {});
  return json({ error: { code: 'upstream_error', message: '주소 처리 중 오류가 발생했습니다.' } }, 500);
}

function clientId(req: Request): string {
  return req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
}

export async function handleAddressRequest(kind: 'status' | 'search' | 'coord', req: Request, env: AddressEnv, deps: HandlerDeps): Promise<Response> {
  try {
    if (kind === 'status') {
      return json({ search: Boolean(env.JUSO_SEARCH_KEY?.trim()), coord: Boolean(env.JUSO_COORD_KEY?.trim()), authRequired: authSettings(env).required });
    }
    if (kind === 'search' && req.method !== 'GET') return json({ error: { code: 'invalid_request', message: 'GET만 허용합니다.' } }, 405);
    if (kind === 'coord' && req.method !== 'POST') return json({ error: { code: 'invalid_request', message: 'POST만 허용합니다.' } }, 405);

    // 키 확인을 먼저: 키가 없으면 로그인·호출 제한과 무관하게 '설정 안 됨'을 알려 줍니다.
    if (kind === 'search' && !env.JUSO_SEARCH_KEY?.trim()) throw new AddressError('not_configured', '주소 검색 API 키가 서버에 설정되지 않았습니다.', 503);
    if (kind === 'coord' && !env.JUSO_COORD_KEY?.trim()) throw new AddressError('not_configured', '좌표 제공 API 키가 서버에 설정되지 않았습니다.', 503);

    await checkAuth(env, deps.fetcher, req.headers.get('authorization'));

    let cacheKey: string;
    let run: () => Promise<unknown>;
    if (kind === 'search') {
      const u = new URL(req.url);
      const keyword = cleanKeyword(u.searchParams.get('q') ?? '');
      const page = Number(u.searchParams.get('page') ?? '1');
      if (keyword.length < 2) throw new AddressError('invalid_request', '검색어를 두 글자 이상 입력해 주세요.', 400);
      cacheKey = `s:${page}:${keyword}`;
      run = () => searchAddress(env, deps.fetcher, keyword, page);
    } else {
      let body: unknown;
      try {
        body = await req.json();
      } catch {
        throw new AddressError('invalid_request', '요청 형식이 올바르지 않습니다.', 400);
      }
      const k = (body as { coordKey?: unknown })?.coordKey;
      if (!validCoordKey(k)) throw new AddressError('invalid_request', '주소 선택 정보가 올바르지 않습니다. 주소를 다시 검색해 주세요.', 400);
      cacheKey = `c:${k.admCd}:${k.rnMgtSn}:${k.udrtYn}:${k.buldMnnm}:${k.buldSlno}`;
      run = () => coordForAddress(env, deps.fetcher, k);
    }

    const hit = await deps.cache?.get(cacheKey).catch(() => undefined);
    if (hit !== undefined) return json(hit, 200, { 'x-address-cache': 'hit' });

    if (!deps.limiter.take(clientId(req))) throw new AddressError('rate_limited', '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.', 429);

    const result = await run();
    await deps.cache?.put(cacheKey, result, kind === 'search' ? 86_400 : 7 * 86_400).catch(() => undefined);
    return json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
