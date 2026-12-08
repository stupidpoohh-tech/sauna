import { describe, expect, it } from 'vitest';
import {
  AddressError,
  cleanKeyword,
  coordForAddress,
  handleAddressRequest,
  mapCoordResponse,
  mapSearchResponse,
  mapUpstreamError,
  RateLimiter,
  searchAddress,
  utmkToWgs84,
  type Fetcher,
} from './address';

// 기준값: pyproj(PROJ, EPSG 데이터베이스의 EPSG:5179 정의)로 계산 — 이 모듈의 proj4 문자열과 독립된 출처.
const REF: [number, number, number, number][] = [
  [953898.0, 1952036.0, 126.97796391245124, 37.56653516439985], // 서울시청 부근
  [1000000, 2000000, 127.5, 38.0], // 투영 원점
  [1145000, 1688000, 129.09237634141056, 35.176838205836894], // 부산 부근
  [935000, 1500000, 126.80030111370691, 33.48986904851233], // 제주 부근
];

const sampleJuso = {
  roadAddr: '서울특별시 중구 세종대로 110 (태평로1가)',
  roadAddrPart1: '서울특별시 중구 세종대로 110',
  roadAddrPart2: ' (태평로1가)',
  jibunAddr: '서울특별시 중구 태평로1가 31 서울특별시청',
  zipNo: '04524',
  admCd: '1114010300',
  rnMgtSn: '111403005007',
  udrtYn: '0',
  buldMnnm: '110',
  buldSlno: '0',
  bdNm: '서울특별시청',
  siNm: '서울특별시',
  sggNm: '중구',
  emdNm: '태평로1가',
};
const ok = (juso: unknown[], extra = {}) => ({ results: { common: { errorCode: '0', errorMessage: '정상', totalCount: String(juso.length), currentPage: '1', countPerPage: '10', ...extra }, juso } });

function fakeFetch(handler: (url: URL) => { status?: number; body: unknown } | Error): Fetcher & { calls: URL[] } {
  const calls: URL[] = [];
  const f = (async (url: string) => {
    const u = new URL(url);
    calls.push(u);
    const r = handler(u);
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as Fetcher & { calls: URL[] };
  f.calls = calls;
  return f;
}

describe('UTM-K(EPSG:5179) → WGS84', () => {
  it.each(REF)('(%d, %d) matches PROJ reference', (x, y, lng, lat) => {
    const r = utmkToWgs84(x, y);
    expect(Math.abs(r.lat - lat)).toBeLessThan(1e-6);
    expect(Math.abs(r.lng - lng)).toBeLessThan(1e-6);
  });
  it('rejects values outside Korea and non-numbers (no arbitrary coordinates)', () => {
    expect(() => utmkToWgs84(0, 0)).toThrow(AddressError);
    expect(() => utmkToWgs84(Number.NaN, 1952036)).toThrow(AddressError);
    // 위경도를 UTM-K로 잘못 넘긴 경우
    expect(() => utmkToWgs84(126.97, 37.56)).toThrow(/범위/);
  });
});

describe('response mapping', () => {
  it('maps search results including road and parcel addresses', () => {
    const r = mapSearchResponse(ok([sampleJuso]));
    expect(r.total).toBe(1);
    expect(r.items[0]).toMatchObject({
      roadAddress: '서울특별시 중구 세종대로 110',
      parcelAddress: '서울특별시 중구 태평로1가 31 서울특별시청',
      buildingName: '서울특별시청',
      coordKey: { admCd: '1114010300', rnMgtSn: '111403005007', udrtYn: '0', buldMnnm: '110', buldSlno: '0' },
    });
  });
  it('empty result is not an error', () => {
    expect(mapSearchResponse(ok([])).items).toEqual([]);
    expect(mapSearchResponse({ results: { common: { errorCode: '0', totalCount: '0' }, juso: null } }).items).toEqual([]);
  });
  it('skips rows without usable coordinate keys', () => {
    expect(mapSearchResponse(ok([{ ...sampleJuso, admCd: '' }])).items).toHaveLength(0);
  });
  it('maps coordinates to WGS84', () => {
    const r = mapCoordResponse(ok([{ entX: '953898.0', entY: '1952036.0' }]));
    expect(r.lat).toBeCloseTo(37.566535, 5);
    expect(r.lng).toBeCloseTo(126.977964, 5);
  });
  it('missing coordinates → coord_not_found', () => {
    expect(() => mapCoordResponse(ok([]))).toThrow(expect.objectContaining({ code: 'coord_not_found' }));
    expect(() => mapCoordResponse(ok([{ entX: '', entY: '' }]))).toThrow(expect.objectContaining({ code: 'coord_not_found' }));
  });
  it('upstream errors are classified', () => {
    expect(mapUpstreamError({ errorCode: 'E0001', errorMessage: '승인되지 않은 KEY 입니다.' })?.code).toBe('key_rejected');
    expect(mapUpstreamError({ errorCode: '-999', errorMessage: '시스템 에러' })?.code).toBe('upstream_error');
    expect(mapUpstreamError({ errorCode: 'E0009', errorMessage: '일일 호출 제한을 초과하였습니다.' })?.code).toBe('rate_limited');
    expect(mapUpstreamError({ errorCode: 'E0006', errorMessage: '주소를 상세히 입력해 주시기 바랍니다.' })?.code).toBe('invalid_request');
    expect(mapUpstreamError({ errorCode: '0' })).toBeNull();
    expect(() => mapSearchResponse({ nope: true })).toThrow(expect.objectContaining({ code: 'upstream_error' }));
  });
  it('cleans keywords', () => {
    expect(cleanKeyword("  세종대로 110 ; drop%=<> ")).toBe('세종대로 110 drop');
  });
});

describe('calls', () => {
  it('search: key required, key sent only upstream, json format', async () => {
    const f = fakeFetch(() => ({ body: ok([sampleJuso]) }));
    await expect(searchAddress({}, f, '세종대로 110')).rejects.toMatchObject({ code: 'not_configured' });
    const r = await searchAddress({ JUSO_SEARCH_KEY: 'S-KEY' }, f, '세종대로 110');
    expect(r.items).toHaveLength(1);
    expect(f.calls[0].searchParams.get('confmKey')).toBe('S-KEY');
    expect(f.calls[0].searchParams.get('resultType')).toBe('json');
    expect(f.calls[0].searchParams.get('keyword')).toBe('세종대로 110');
  });
  it('coord: separate key and validated input', async () => {
    const f = fakeFetch(() => ({ body: ok([{ entX: '953898.0', entY: '1952036.0' }]) }));
    await expect(coordForAddress({ JUSO_SEARCH_KEY: 'S' }, f, {})).rejects.toMatchObject({ code: 'not_configured' });
    await expect(coordForAddress({ JUSO_COORD_KEY: 'C' }, f, { admCd: 'x' })).rejects.toMatchObject({ code: 'invalid_request' });
    const r = await coordForAddress({ JUSO_COORD_KEY: 'C-KEY' }, f, { admCd: '1114010300', rnMgtSn: '111403005007', udrtYn: '0', buldMnnm: '110', buldSlno: '0' });
    expect(r.lat).toBeCloseTo(37.5665, 3);
    expect(f.calls[0].searchParams.get('confmKey')).toBe('C-KEY');
  });
  it('network failure and HTTP 429 are distinguished', async () => {
    await expect(searchAddress({ JUSO_SEARCH_KEY: 'k' }, fakeFetch(() => new Error('reset')), '세종대로')).rejects.toMatchObject({ code: 'upstream_error' });
    await expect(searchAddress({ JUSO_SEARCH_KEY: 'k' }, fakeFetch(() => ({ status: 429, body: {} })), '세종대로')).rejects.toMatchObject({ code: 'rate_limited' });
  });
});

describe('HTTP handler', () => {
  const env = { JUSO_SEARCH_KEY: 'SECRET-S', JUSO_COORD_KEY: 'SECRET-C' };
  const mem = () => {
    const m = new Map<string, unknown>();
    return { get: async (k: string) => m.get(k), put: async (k: string, v: unknown) => void m.set(k, v) };
  };

  it('status never returns key values', async () => {
    const res = await handleAddressRequest('status', new Request('http://x/api/address/status'), env, { fetcher: fakeFetch(() => ({ body: {} })), limiter: new RateLimiter(5, 1000) });
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ search: true, coord: true, authRequired: false });
    expect(text).not.toContain('SECRET');
  });
  it('not configured → 503 not_configured', async () => {
    const res = await handleAddressRequest('search', new Request('http://x/api/address/search?q=세종대로'), {}, { fetcher: fakeFetch(() => ({ body: {} })), limiter: new RateLimiter(5, 1000) });
    expect(res.status).toBe(503);
    expect((await res.json()).error.code).toBe('not_configured');
  });
  it('identical requests are served from cache (one upstream call)', async () => {
    const f = fakeFetch(() => ({ body: ok([sampleJuso]) }));
    const deps = { fetcher: f, limiter: new RateLimiter(5, 1000), cache: mem() };
    const a = await handleAddressRequest('search', new Request('http://x/api/address/search?q=세종대로 110'), env, deps);
    const b = await handleAddressRequest('search', new Request('http://x/api/address/search?q=%20세종대로%20%20110'), env, deps);
    expect(a.status).toBe(200);
    expect(b.headers.get('x-address-cache')).toBe('hit');
    expect(f.calls).toHaveLength(1);
    expect(await a.text()).not.toContain('SECRET');
  });
  it('rate limit per client', async () => {
    const deps = { fetcher: fakeFetch(() => ({ body: ok([]) })), limiter: new RateLimiter(2, 60_000) };
    const codes: number[] = [];
    for (const q of ['가나', '다라', '마바']) codes.push((await handleAddressRequest('search', new Request(`http://x/api/address/search?q=${q}`), env, deps)).status);
    expect(codes).toEqual([200, 200, 429]);
  });
  it('requires login when Supabase settings exist', async () => {
    const f = fakeFetch((u) => (u.pathname === '/auth/v1/user' ? { status: 401, body: {} } : { body: ok([]) }));
    const e2 = { ...env, SUPABASE_URL: 'https://p.supabase.co', SUPABASE_ANON_KEY: 'anon' };
    const deps = { fetcher: f, limiter: new RateLimiter(5, 1000) };
    const none = await handleAddressRequest('search', new Request('http://x/api/address/search?q=세종대로'), e2, deps);
    expect(none.status).toBe(401);
    const bad = await handleAddressRequest('search', new Request('http://x/api/address/search?q=세종대로', { headers: { authorization: 'Bearer t' } }), e2, deps);
    expect(bad.status).toBe(401);
    const f2 = fakeFetch((u) => (u.pathname === '/auth/v1/user' ? { body: { id: 'u' } } : { body: ok([]) }));
    const good = await handleAddressRequest('search', new Request('http://x/api/address/search?q=세종대로', { headers: { authorization: 'Bearer t2' } }), e2, { fetcher: f2, limiter: new RateLimiter(5, 1000) });
    expect(good.status).toBe(200);
  });
  it('coord rejects GET and malformed bodies', async () => {
    const deps = { fetcher: fakeFetch(() => ({ body: ok([]) })), limiter: new RateLimiter(5, 1000) };
    expect((await handleAddressRequest('coord', new Request('http://x/api/address/coord'), env, deps)).status).toBe(405);
    expect((await handleAddressRequest('coord', new Request('http://x/api/address/coord', { method: 'POST', body: '{' }), env, deps)).status).toBe(400);
  });
});
