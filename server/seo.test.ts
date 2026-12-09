import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyShell, buildSitemap, classify, handleSeoRequest, handleSitemap, resetDirectoryMemo, type DirectoryPlace, type SeoEnv } from './seo';
import { hoursSummary, saunaDescription, saunaTitle, type SeoHours, type SeoSauna } from '../src/lib/seo/meta';
import { parseTopicPath, provinceSlugOf, topicMatches } from '../src/lib/seo/topics';

const SHELL = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const ID = '11111111-2222-4333-8444-555555555555';
const HIDDEN = '99999999-2222-4333-8444-555555555555';

const sauna = (over: Partial<SeoSauna> = {}): SeoSauna => ({
  id: ID,
  name: '스파레이',
  category: 'jjimjilbang',
  address: '서울특별시 강남구 테헤란로 1',
  region: '서울 강남구',
  latitude: 37.5,
  longitude: 127.0,
  location_status: 'confirmed',
  operating_status: 'operating',
  phone: '02-000-0000',
  website: null,
  instagram_url: null,
  review_count: 0,
  avg_rating: null,
  rep_price_name: '목욕',
  rep_price_amount: 12000,
  rep_price_min: null,
  rep_price_max: null,
  rep_price_unit: 'person',
  rep_price_usage_time: null,
  is_24h: false,
  women_only: 'unknown',
  is_private: 'unknown',
  outdoor_bath: 'yes',
  fire_kiln: 'no',
  visibility: 'public',
  ...over,
});

const dirRow = (id: string, name: string, region: string, over: Partial<DirectoryPlace> = {}): DirectoryPlace => ({
  id,
  name,
  normalized_name: name,
  category: 'sauna',
  region,
  address: null,
  updated_at: '2026-12-01T00:00:00Z',
  women_only: 'unknown',
  is_private: 'unknown',
  outdoor_bath: 'yes',
  fire_kiln: 'unknown',
  ...over,
});

const DIR: DirectoryPlace[] = [
  dirRow(ID, '스파레이', '서울 강남구', { updated_at: '2026-12-03T00:00:00Z' }),
  dirRow('22222222-2222-4333-8444-555555555555', '하늘탕', '서울 마포구'),
  dirRow('33333333-2222-4333-8444-555555555555', '별빛사우나', '서울 송파구'),
  dirRow('44444444-2222-4333-8444-555555555555', '바다온천', '부산 해운대구', { outdoor_bath: 'no' }),
];

function fakeFetch(opts: { fail?: boolean; detail?: SeoSauna | null } = {}) {
  const calls: string[] = [];
  const fn = async (url: string) => {
    calls.push(url);
    if (opts.fail) return new Response('down', { status: 500 });
    const u = new URL(url);
    const table = u.pathname.split('/').pop();
    if (table === 'sauna_directory') {
      const id = u.searchParams.get('id')?.replace('eq.', '');
      const d = opts.detail === undefined ? sauna() : opts.detail;
      return Response.json(d && d.id === id ? [d] : []);
    }
    if (table === 'sauna_hours' && u.searchParams.get('select')?.startsWith('weekday')) {
      return Response.json([1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, seq: 1, status: 'open', opens_at: '06:00:00', closes_at: '22:00:00' })));
    }
    if (table === 'saunas') return Response.json(Number(u.searchParams.get('offset')) > 0 ? [] : DIR);
    if (table === 'sauna_prices') return Response.json([{ sauna_id: ID, updated_at: '2026-12-05T09:00:00Z' }]);
    return Response.json([]);
  };
  return { fn, calls };
}

const env = (over: Partial<SeoEnv> = {}): SeoEnv => ({
  VITE_SUPABASE_URL: 'https://db.example.supabase.co',
  VITE_SUPABASE_ANON_KEY: 'anon',
  ASSETS: { fetch: async () => new Response(SHELL, { headers: { 'content-type': 'text/html' } }) },
  ...over,
});

async function get(path: string, f = fakeFetch(), e = env(), host = 'https://sauna-alert.pages.dev') {
  const res = await handleSeoRequest({ request: new Request(host + path), env: e, next: async () => new Response('asset', { status: 200 }) }, f.fn);
  return { res, html: await res.text(), calls: f.calls };
}

beforeEach(() => resetDirectoryMemo());

describe('경로 분류', () => {
  it('공개·개인·404를 나눕니다', () => {
    expect(classify('/').kind).toBe('home');
    expect(classify('/discover').kind).toBe('discover');
    expect(classify(`/explore/saunas/${ID}`)).toEqual({ kind: 'sauna', id: ID });
    expect(classify('/explore/saunas/not-a-uuid').kind).toBe('not_found');
    for (const p of ['/my', '/my/settings', '/auth/login', '/admin/places', `/admin/places/${ID}`, '/users/someone', `/explore/saunas/${ID}/edit`, `/explore/saunas/${ID}/compare`, '/visits/new', '/editor/abc', '/saunas/new', '/explore/plans/x'])
      expect(classify(p).kind, p).toBe('private');
    expect(classify('/explore').kind).toBe('redirect');
    expect(classify('/nope').kind).toBe('not_found');
    expect(classify('/explore/area/seoul').kind).toBe('topic');
    expect(classify('/explore/area/mars').kind).toBe('not_found');
    expect(classify('/explore/area/seoul/sauna').kind).toBe('not_found');
  });

  it('지역·시설 주소를 해석합니다', () => {
    expect(parseTopicPath('/explore/area/seoul/outdoor-bath')).toEqual({ region: 'seoul', feature: 'outdoor-bath' });
    expect(parseTopicPath('/explore/feature/fire-kiln')).toEqual({ region: null, feature: 'fire-kiln' });
    expect(provinceSlugOf({ region: null, address: '경상남도 창원시 의창구 1' })).toBe('gyeongnam');
    expect(topicMatches({ region: 'seoul', feature: 'outdoor-bath' }, DIR[0])).toBe(true);
    expect(topicMatches({ region: 'busan', feature: 'outdoor-bath' }, DIR[3])).toBe(false);
  });
});

describe('메타 문장', () => {
  it('제목에 이름과 지역이 들어갑니다', () => {
    expect(saunaTitle(sauna())).toBe('스파레이 (서울 강남구) 이용 요금·운영시간·시설·후기 | 한탕주의보');
  });
  it('확인된 값만 설명에 씁니다', () => {
    const hours: SeoHours[] = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, seq: 1, status: weekday === 1 ? 'closed' : 'open', opens_at: '06:00', closes_at: '22:00' }));
    const d = saunaDescription(sauna(), hours);
    expect(d).toContain('서울 강남구의 찜질방');
    expect(d).toContain('목욕 12,000원');
    expect(d).toContain('06:00~22:00 (월 휴무)');
    expect(d).toContain('노천탕 있음');
    expect(d).not.toContain('불가마'); // '없음'
    expect(d).not.toContain('여성전용'); // '미확인'
    expect(d).not.toContain('평점'); // 공개 평점 없음
    expect(d.length).toBeLessThanOrEqual(155);
  });
  it('운영시간을 모르면 요약하지 않습니다', () => {
    expect(hoursSummary([])).toBeNull();
    expect(hoursSummary([], true)).toBe('24시간 영업');
  });
});

describe('초기 HTML', () => {
  it('홈: 제목·canonical·JSON-LD·검증 태그·지역 링크', async () => {
    const { res, html } = await get('/');
    expect(res.status).toBe(200);
    expect(html).toContain('<title>한탕주의보 - 전국 목욕탕·사우나 지도 및 방문 기록 | SAUNA ALERT</title>');
    expect(html).toContain('<link rel="canonical" href="https://sauna-alert.pages.dev/" />');
    expect(html).toContain('"@type":"WebSite"');
    expect(html).toContain('"@type":"Organization"');
    expect(html).toContain('google-site-verification');
    expect(html).toContain('href="/explore/area/seoul"');
    expect(html).not.toContain('href="/explore/area/busan"'); // 1곳뿐(기준 미달)
    expect(res.headers.get('X-Robots-Tag')).toBeNull();
    expect(html.match(/<title>/g)).toHaveLength(1);
  });

  it('홈 검색·필터 주소는 noindex', async () => {
    const { html } = await get('/?q=%EA%B0%95%EB%82%A8');
    expect(html).toContain('noindex, follow');
  });

  it('상세: 고유 제목·설명·LocalBusiness·Breadcrumb, 본문에 H1', async () => {
    const { res, html } = await get(`/explore/saunas/${ID}?tab=plans`);
    expect(res.status).toBe(200);
    expect(html).toContain('<title>스파레이 (서울 강남구) 이용 요금·운영시간·시설·후기 | 한탕주의보</title>');
    expect(html).toContain(`<link rel="canonical" href="https://sauna-alert.pages.dev/explore/saunas/${ID}" />`);
    expect(html).toContain('"@type":"HealthAndBeautyBusiness"');
    expect(html).toContain('"@type":"BreadcrumbList"');
    expect(html).toContain('"item":"https://sauna-alert.pages.dev/explore/area/seoul"');
    expect(html).not.toContain('aggregateRating');
    expect(html).not.toContain('"image"');
    expect(html).toContain('<h1>스파레이</h1>');
    expect(html).toContain('매일 06:00~22:00');
    expect(html).not.toContain('"@type":"WebSite"'); // 홈 전용
    expect(html).not.toContain('noindex');
  });

  it('공개 평점이 있으면 AggregateRating', async () => {
    const { html } = await get(`/explore/saunas/${ID}`, fakeFetch({ detail: sauna({ review_count: 4, avg_rating: 4.25 }) }));
    expect(html).toContain('"aggregateRating":{"@type":"AggregateRating","ratingValue":4.3,"ratingCount":4');
  });

  it('없는·숨긴 장소는 404 + noindex', async () => {
    const { res, html } = await get(`/explore/saunas/${HIDDEN}`);
    expect(res.status).toBe(404);
    expect(html).toContain('noindex');
    expect(res.headers.get('X-Robots-Tag')).toContain('noindex');
    expect(html).not.toContain('rel="canonical"');
  });

  it('잘못된 주소는 404', async () => {
    expect((await get('/explore/saunas/abc')).res.status).toBe(404);
    expect((await get('/what')).res.status).toBe(404);
  });

  it('개인·관리자 화면은 데이터를 읽지 않고 noindex', async () => {
    for (const p of ['/my', '/admin/analytics', '/users/kim', '/auth/login']) {
      const { res, html, calls } = await get(p);
      expect(res.status, p).toBe(200);
      expect(res.headers.get('X-Robots-Tag'), p).toContain('noindex');
      expect(html, p).not.toContain('rel="canonical"');
      expect(calls, p).toHaveLength(0);
    }
  });

  it('지역 페이지: 기준 이상이면 색인, 미만이면 noindex', async () => {
    const seoul = await get('/explore/area/seoul');
    expect(seoul.res.status).toBe(200);
    expect(seoul.html).not.toContain('noindex');
    expect(seoul.html).toContain('"@type":"CollectionPage"');
    expect(seoul.html).toContain(`href="/explore/saunas/${ID}"`);
    const busan = await get('/explore/area/busan');
    expect(busan.html).toContain('noindex, follow');
    expect((await get('/explore/area/atlantis')).res.status).toBe(404);
  });

  it('/explore는 홈으로 301', async () => {
    const { res } = await get('/explore?q=1');
    expect(res.status).toBe(301);
    expect(res.headers.get('Location')).toBe('/?q=1');
  });

  it('DB 조회가 실패해도 앱 껍데기를 돌려주고 홈 canonical을 붙이지 않습니다', async () => {
    const { res, html } = await get(`/explore/saunas/${ID}`, fakeFetch({ fail: true }));
    expect(res.status).toBe(200);
    expect(html).toContain('<div id="root"></div>');
    expect(html).not.toContain('rel="canonical"');
  });

  it('정적 파일·API·POST는 그대로 넘깁니다', async () => {
    expect(await (await get('/assets/x.js')).html).toBe('asset');
    expect(await (await get('/api/address/status')).html).toBe('asset');
  });

  it('미리보기 호스트는 noindex', async () => {
    const { res } = await get('/', fakeFetch(), env(), 'https://abc123.sauna-alert.pages.dev');
    expect(res.headers.get('X-Robots-Tag')).toContain('noindex');
  });

  it('이름의 HTML 특수문자를 이스케이프합니다', async () => {
    const { html } = await get(`/explore/saunas/${ID}`, fakeFetch({ detail: sauna({ name: '<script>x</script>탕' }) }));
    expect(html).not.toContain('<script>x</script>');
    expect(html).toContain('&lt;script&gt;x&lt;/script&gt;탕');
  });
});

describe('사이트맵', () => {
  it('공개 장소·기준 이상 주제만, lastmod는 실제 변경일', async () => {
    const res = await handleSitemap({ request: new Request('https://sauna-alert.pages.dev/sitemap.xml'), env: env() }, fakeFetch().fn);
    const xml = await res.text();
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('application/xml');
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain(`<loc>https://sauna-alert.pages.dev/explore/saunas/${ID}</loc><lastmod>2026-12-05</lastmod>`);
    expect(xml).toContain('<loc>https://sauna-alert.pages.dev/explore/area/seoul</loc>');
    expect(xml).toContain('<loc>https://sauna-alert.pages.dev/explore/area/seoul/outdoor-bath</loc>');
    expect(xml).toContain('<loc>https://sauna-alert.pages.dev/explore/feature/outdoor-bath</loc>');
    expect(xml).not.toContain('/explore/area/busan<');
    for (const loc of xml.match(/<loc>[^<]+<\/loc>/g)!) expect(loc).not.toMatch(/\/my|\/admin|\/auth|\/users|\?/);
    expect(xml.match(/<url>/g)).toHaveLength(2 + 3 + 4); // 홈·탕방 + 주제 3 + 장소 4
  });

  it('빈 목록도 올바른 XML', () => {
    const xml = buildSitemap([], new Map());
    expect(xml).toContain('<urlset');
    expect(xml).toContain('<loc>https://sauna-alert.pages.dev/</loc>');
  });

  it('껍데기 표시가 없으면 그대로', () => {
    expect(applyShell('<html></html>', '<title>x</title>', '')).toBe('<html></html>');
  });
});
