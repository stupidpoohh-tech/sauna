/**
 * 검색엔진용 초기 HTML(Cloudflare Pages Functions).
 * 빌드된 index.html(앱 껍데기)에 경로별 제목·설명·canonical·OG·JSON-LD와 본문 요약을 넣어 돌려줍니다.
 * React는 그대로 #root를 다시 그리므로 화면·기능은 바뀌지 않습니다.
 *
 * - 공개 장소 상세: Supabase 공개 조회(anon 키, RLS 그대로)로 실제 값만 씁니다. 없거나 숨긴 장소는 404.
 * - 개인·관리자·로그인·편집 화면: 서버에서 데이터를 읽지 않고 noindex만 붙입니다.
 * - 알 수 없는 주소: 404 + noindex.
 */
import {
  DISCOVER_DESCRIPTION,
  DISCOVER_TITLE,
  HOME_DESCRIPTION,
  HOME_TITLE,
  NOT_FOUND_TITLE,
  OG_IMAGE,
  SITE_NAME,
  SITE_URL,
  categoryName,
  placeRegion,
  saunaCrumbs,
  saunaDescription,
  saunaFacts,
  saunaJsonLd,
  saunaTitle,
  siteJsonLd,
  topicJsonLd,
  type SeoHours,
  type SeoSauna,
} from '../src/lib/seo/meta';
import {
  MIN_INDEX_PLACES,
  PROVINCES,
  TOPIC_FEATURES,
  allTopics,
  parseTopicPath,
  provinceSlugOf,
  relatedTopics,
  topicDescription,
  topicMatches,
  topicName,
  topicPath,
  topicTitle,
  type Topic,
  type TopicPlace,
} from '../src/lib/seo/topics';

export interface SeoEnv {
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_ANON_KEY?: string;
  /** 정식 주소(기본 https://sauna-alert.pages.dev). 다른 호스트(미리보기 배포)는 noindex */
  SITE_URL?: string;
  ASSETS: { fetch(req: Request | string): Promise<Response> };
}

export interface SeoContext {
  request: Request;
  env: SeoEnv;
  next(): Promise<Response>;
  waitUntil?(p: Promise<unknown>): void;
}

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

// ── 경로 분류 ─────────────────────────────────────────────────────────────
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** 색인하지 않는 화면(개인·관리자·로그인·편집·공개 프로필·사용자 도면). 데이터는 서버에서 읽지 않습니다. */
const PRIVATE: RegExp[] = [
  /^\/my(\/.*)?$/,
  /^\/auth\/(login|signup)$/,
  /^\/visits\/new$/,
  /^\/visits\/[^/]+\/edit$/,
  /^\/editor\/[^/]+$/,
  /^\/saunas\/new$/,
  /^\/admin\/(illustrations|reports|analytics|places)$/,
  /^\/admin\/places\/[^/]+$/,
  /^\/users\/[^/]+$/,
  /^\/explore\/plans\/[^/]+$/,
  /^\/explore\/saunas\/[^/]+\/(compare|edit)$/,
];

export type RouteKind =
  | { kind: 'home' }
  | { kind: 'discover' }
  | { kind: 'sauna'; id: string }
  | { kind: 'topic'; topic: Topic }
  | { kind: 'private' }
  | { kind: 'redirect'; to: string }
  | { kind: 'not_found' };

export function classify(pathname: string): RouteKind {
  const p = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (p === '/' || p === '') return { kind: 'home' };
  if (p === '/explore') return { kind: 'redirect', to: '/' };
  if (p === '/discover') return { kind: 'discover' };
  const m = /^\/explore\/saunas\/([^/]+)$/.exec(p);
  if (m) return UUID.test(m[1]) ? { kind: 'sauna', id: m[1].toLowerCase() } : { kind: 'not_found' };
  if (/^\/explore\/(area|feature)\//.test(p)) {
    const topic = parseTopicPath(p);
    return topic ? { kind: 'topic', topic } : { kind: 'not_found' };
  }
  if (PRIVATE.some((re) => re.test(p))) return { kind: 'private' };
  return { kind: 'not_found' };
}

/** 검색 결과로 둘 필요가 없는 주소 매개변수(필터·검색·탭 등). 광고 추적용 utm_*은 무시합니다. */
const hasFilterQuery = (url: URL) => [...url.searchParams.keys()].some((k) => !/^utm_|^fbclid$|^gclid$/.test(k));

// ── HTML 조립 ─────────────────────────────────────────────────────────────
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const jsonLd = (data: unknown) => `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;

export interface Head {
  title: string;
  description: string;
  /** 사이트 안 경로. 없으면 canonical을 넣지 않습니다(404 등). */
  path?: string;
  noindex?: boolean;
  ogType?: 'website' | 'article';
  ld?: unknown[];
}

export function renderHead(h: Head): string {
  const url = h.path ? `${SITE_URL}${h.path}` : null;
  const tags = [
    `<title>${esc(h.title)}</title>`,
    `<meta name="description" content="${esc(h.description)}" />`,
    h.noindex ? `<meta name="robots" content="noindex, follow" />` : '',
    url ? `<link rel="canonical" href="${esc(url)}" />` : '',
    `<meta property="og:type" content="${h.ogType ?? 'website'}" />`,
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    `<meta property="og:locale" content="ko_KR" />`,
    `<meta property="og:title" content="${esc(h.title)}" />`,
    `<meta property="og:description" content="${esc(h.description)}" />`,
    url ? `<meta property="og:url" content="${esc(url)}" />` : '',
    `<meta property="og:image" content="${OG_IMAGE.url}" />`,
    `<meta property="og:image:type" content="${OG_IMAGE.type}" />`,
    `<meta property="og:image:width" content="${OG_IMAGE.width}" />`,
    `<meta property="og:image:height" content="${OG_IMAGE.height}" />`,
    `<meta property="og:image:alt" content="${esc(OG_IMAGE.alt)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${esc(h.title)}" />`,
    `<meta name="twitter:description" content="${esc(h.description)}" />`,
    `<meta name="twitter:image" content="${OG_IMAGE.url}" />`,
    ...(h.ld ?? []).map(jsonLd),
  ];
  return tags.filter(Boolean).join('\n    ');
}

const SEO_BLOCK = /<!--seo-->[\s\S]*?<!--\/seo-->/;
const ROOT = /<div id="root"><\/div>/;

/** 껍데기의 SEO 블록과 #root 내용을 바꿉니다. 표시가 없으면 껍데기를 그대로 둡니다. */
export function applyShell(shell: string, head: string, body: string): string {
  let out = SEO_BLOCK.test(shell) ? shell.replace(SEO_BLOCK, () => `<!--seo-->\n    ${head}\n    <!--/seo-->`) : shell;
  if (body) out = out.replace(ROOT, () => `<div id="root">${body}</div>`);
  return out;
}

const link = (path: string, text: string) => `<a href="${esc(path)}">${esc(text)}</a>`;
const fallback = (inner: string) => `<main class="seo-fallback">${inner}</main>`;

// ── 데이터(Supabase 공개 조회) ───────────────────────────────────────────
export interface Db {
  /** PostgREST 경로(rest/v1/ 뒤). 실패하면 예외 */
  get<T>(path: string): Promise<T[]>;
}

export function createDb(env: SeoEnv, fetcher: Fetcher): Db | null {
  const base = (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').replace(/\/$/, '');
  const key = env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '';
  if (!base || !key) return null;
  return {
    async get<T>(path: string) {
      const res = await fetcher(`${base}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: 'application/json' } });
      if (!res.ok) throw new Error(`supabase ${res.status}`);
      return (await res.json()) as T[];
    },
  };
}

export interface DirectoryPlace extends TopicPlace {
  id: string;
  name: string;
  category: string;
  normalized_name: string | null;
  updated_at: string;
}

const PAGE = 1000;
async function pages<T>(db: Db, path: string, max = 20): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < max; i++) {
    const rows = await db.get<T>(`${path}&limit=${PAGE}&offset=${i * PAGE}`);
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

const DIR_COLS = 'id,name,normalized_name,category,region,address,updated_at,women_only,is_private,outdoor_bath,fire_kiln';
let memo: { at: number; data: DirectoryPlace[] } | null = null;
const MEMO_MS = 5 * 60 * 1000;

/** 공개 장소 목록(숨김 제외는 RLS와 조건 둘 다로). 같은 isolate에서는 5분 동안 다시 쓰지 않습니다. */
export async function loadDirectory(db: Db, now = Date.now()): Promise<DirectoryPlace[]> {
  if (memo && now - memo.at < MEMO_MS) return memo.data;
  const data = await pages<DirectoryPlace>(db, `saunas?select=${DIR_COLS}&visibility=eq.public&order=id`);
  memo = { at: now, data };
  return data;
}
export const resetDirectoryMemo = () => {
  memo = null;
};

export const countTopic = (t: Topic, places: TopicPlace[]) => places.filter((p) => topicMatches(t, p)).length;

// ── 경로별 결과 ──────────────────────────────────────────────────────────
export interface Rendered {
  status: number;
  head: Head;
  body: string;
  redirect?: string;
}

function homeBody(dir: DirectoryPlace[] | null): string {
  const areas = dir
    ? PROVINCES.map(([slug, label]) => ({ slug, label, n: countTopic({ region: slug, feature: null }, dir) })).filter((a) => a.n >= MIN_INDEX_PLACES)
    : [];
  const feats = dir
    ? TOPIC_FEATURES.map(([slug, , label]) => ({ slug, label, n: countTopic({ region: null, feature: slug }, dir) })).filter((a) => a.n >= MIN_INDEX_PLACES)
    : [];
  return fallback(
    `<h1>오늘도 한탕 하시죠!</h1><p>${esc(HOME_DESCRIPTION)}</p>` +
      `<nav aria-label="둘러보기"><ul><li>${link('/discover', '탕방: 별점 높은 인기탕·최근 한줄평')}</li>` +
      areas.map((a) => `<li>${link(`/explore/area/${a.slug}`, `${a.label} 목욕탕·사우나 ${a.n}곳`)}</li>`).join('') +
      feats.map((a) => `<li>${link(`/explore/feature/${a.slug}`, `${a.label} ${a.n}곳`)}</li>`).join('') +
      `</ul></nav>`,
  );
}

function saunaBody(s: SeoSauna, hours: SeoHours[], crumbs: { name: string; path: string }[]): string {
  const facts = saunaFacts(s, hours);
  const region = placeRegion(s);
  return fallback(
    `<nav aria-label="현재 위치">${crumbs.slice(0, -1).map((c) => link(c.path, c.name)).join(' › ')}</nav>` +
      `<p>${esc(categoryName(s.category))}${region ? ` · ${esc(region)}` : ''}</p>` +
      `<h1>${esc(s.name)}</h1>` +
      `<p>${esc(s.address ?? '주소 미등록')}</p>` +
      (facts.length ? `<dl>${facts.map((f) => `<dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd>`).join('')}</dl>` : '') +
      (s.phone ? `<p>전화 ${esc(s.phone)}</p>` : '') +
      `<p>운영시간·요금은 방문 전 업장에 확인해 주세요. 한탕주의보는 이 업장을 운영하지 않으며, 정보는 이용자가 등록·수정합니다.</p>`,
  );
}

function topicBody(t: Topic, list: DirectoryPlace[], related: { topic: Topic; count: number }[]): string {
  return fallback(
    `<nav aria-label="현재 위치">${link('/', SITE_NAME)}${t.region && t.feature ? ` › ${link(topicPath({ region: t.region, feature: null }), topicName({ region: t.region, feature: null }))}` : ''}</nav>` +
      `<h1>${esc(topicName(t))} 목욕탕·사우나</h1><p>${esc(topicDescription(t, list.length))}</p>` +
      `<ul>${list.map((p) => `<li>${link(`/explore/saunas/${p.id}`, p.name)} <span>${esc(categoryName(p.category))}${placeRegion(p) ? ` · ${esc(placeRegion(p)!)}` : ''}</span></li>`).join('')}</ul>` +
      (related.length ? `<nav aria-label="관련 목록"><ul>${related.map((r) => `<li>${link(topicPath(r.topic), `${topicName(r.topic)} ${r.count}곳`)}</li>`).join('')}</ul></nav>` : ''),
  );
}

const notFound = (): Rendered => ({
  status: 404,
  head: { title: NOT_FOUND_TITLE, description: '요청한 페이지가 없거나 삭제되었습니다.', noindex: true },
  body: fallback(`<h1>페이지를 찾을 수 없습니다</h1><p>${link('/', '한탕주의보 홈으로')}</p>`),
});

const sortKo = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, 'ko');

export async function render(route: RouteKind, url: URL, db: Db | null): Promise<Rendered | null> {
  const filtered = hasFilterQuery(url);
  const safeDir = async () => (db ? loadDirectory(db).catch(() => null) : null);
  switch (route.kind) {
    case 'home':
      return { status: 200, head: { title: HOME_TITLE, description: HOME_DESCRIPTION, path: '/', noindex: filtered, ld: [siteJsonLd()] }, body: homeBody(await safeDir()) };
    case 'discover':
      return {
        status: 200,
        head: { title: DISCOVER_TITLE, description: DISCOVER_DESCRIPTION, path: '/discover', noindex: filtered },
        body: fallback(`<h1>탕방</h1><p>${esc(DISCOVER_DESCRIPTION)}</p><p>${link('/', '전국 목욕탕 지도로 가기')}</p>`),
      };
    case 'private':
      return { status: 200, head: { title: SITE_NAME, description: HOME_DESCRIPTION, noindex: true }, body: '' };
    case 'redirect':
      return { status: 301, head: { title: HOME_TITLE, description: HOME_DESCRIPTION }, body: '', redirect: route.to + url.search };
    case 'not_found':
      return notFound();
    case 'sauna': {
      if (!db) return null;
      const [rows, hours, dir] = await Promise.all([
        db.get<SeoSauna>(`sauna_directory?select=*&id=eq.${route.id}&visibility=eq.public&limit=1`),
        db.get<SeoHours>(`sauna_hours?select=weekday,seq,status,opens_at,closes_at&sauna_id=eq.${route.id}&scope=eq.main&order=weekday,seq`).catch(() => [] as SeoHours[]),
        safeDir(),
      ]);
      const s = rows[0];
      if (!s) return notFound();
      const slug = provinceSlugOf(s);
      const regionIndexed = Boolean(slug && dir && countTopic({ region: slug, feature: null }, dir) >= MIN_INDEX_PLACES);
      const crumbs = saunaCrumbs(s, regionIndexed);
      return {
        status: 200,
        head: { title: saunaTitle(s), description: saunaDescription(s, hours), path: `/explore/saunas/${s.id}`, ogType: 'article', ld: [saunaJsonLd(s, hours, crumbs)] },
        body: saunaBody(s, hours, crumbs),
      };
    }
    case 'topic': {
      if (!db) return null;
      const dir = await loadDirectory(db);
      const list = dir.filter((p) => topicMatches(route.topic, p)).sort(sortKo);
      const thin = list.length < MIN_INDEX_PLACES;
      return {
        status: 200,
        head: {
          title: topicTitle(route.topic),
          description: topicDescription(route.topic, list.length),
          path: topicPath(route.topic),
          noindex: thin || filtered,
          ld: thin ? [] : [topicJsonLd(route.topic, list)],
        },
        body: topicBody(route.topic, list, relatedTopics(route.topic, dir)),
      };
    }
  }
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(self)',
  'X-Frame-Options': 'DENY',
};

/** 미리보기 배포·로컬 등 정식 주소가 아닌 호스트는 색인하지 않습니다. */
export const isCanonicalHost = (url: URL, env: SeoEnv) => url.host === new URL(env.SITE_URL || SITE_URL).host;

export async function handleSeoRequest(ctx: SeoContext, fetcher: Fetcher = (u, i) => fetch(u, i)): Promise<Response> {
  const { request, env } = ctx;
  const url = new URL(request.url);
  if ((request.method !== 'GET' && request.method !== 'HEAD') || url.pathname.startsWith('/api/') || /\.[a-z0-9]+$/i.test(url.pathname)) return ctx.next();

  const route = classify(url.pathname);
  let out: Rendered | null = null;
  try {
    out = await render(route, url, createDb(env, fetcher));
  } catch {
    out = null; // 데이터 조회 실패: 기존처럼 앱 껍데기만 돌려줍니다(화면은 브라우저에서 정상 동작).
  }
  if (out?.redirect) return new Response(null, { status: 301, headers: { Location: out.redirect, ...SECURITY_HEADERS } });

  const shellRes = await env.ASSETS.fetch(new Request(new URL('/', url), { headers: { Accept: 'text/html' } }));
  if (!shellRes.ok) return ctx.next();
  const shell = await shellRes.text();
  // 조회 실패 시에도 껍데기의 홈 canonical이 다른 주소에 붙지 않도록 canonical 없는 기본 머리말로 바꿉니다.
  const html = applyShell(shell, renderHead(out?.head ?? { title: HOME_TITLE, description: HOME_DESCRIPTION, path: route.kind === 'home' ? '/' : undefined }), out?.body ?? '');

  const headers = new Headers({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
  if (out?.head.noindex || !isCanonicalHost(url, env)) headers.set('X-Robots-Tag', 'noindex, follow');
  return new Response(request.method === 'HEAD' ? null : html, { status: out?.status ?? 200, headers });
}

// ── 사이트맵 ─────────────────────────────────────────────────────────────
interface Stamp {
  sauna_id: string;
  updated_at: string;
}

const day = (iso: string) => iso.slice(0, 10);
const later = (a: string | undefined, b: string) => (!a || b > a ? b : a);

/** 장소별 마지막 내용 변경 시각: 장소 행·운영시간·요금·먹거리 중 가장 늦은 값 */
export async function loadLastmods(db: Db, dir: DirectoryPlace[]): Promise<Map<string, string>> {
  const m = new Map<string, string>(dir.map((p) => [p.id, p.updated_at]));
  const tables = ['sauna_hours', 'sauna_prices', 'sauna_menus'];
  const stamps = await Promise.all(tables.map((t) => pages<Stamp>(db, `${t}?select=sauna_id,updated_at&order=sauna_id`).catch(() => [] as Stamp[])));
  for (const rows of stamps) for (const r of rows) if (m.has(r.sauna_id)) m.set(r.sauna_id, later(m.get(r.sauna_id), r.updated_at));
  return m;
}

export function buildSitemap(dir: DirectoryPlace[], lastmods: Map<string, string>): string {
  const entries: { loc: string; lastmod?: string }[] = [];
  const all = [...lastmods.values()].sort();
  entries.push({ loc: `${SITE_URL}/`, lastmod: all.length ? day(all[all.length - 1]) : undefined });
  entries.push({ loc: `${SITE_URL}/discover` });
  for (const t of allTopics()) {
    const members = dir.filter((p) => topicMatches(t, p));
    if (members.length < MIN_INDEX_PLACES) continue;
    const last = members.map((p) => lastmods.get(p.id) ?? p.updated_at).sort().pop();
    entries.push({ loc: `${SITE_URL}${topicPath(t)}`, lastmod: last ? day(last) : undefined });
  }
  for (const p of [...dir].sort((a, b) => a.id.localeCompare(b.id))) {
    entries.push({ loc: `${SITE_URL}/explore/saunas/${p.id}`, lastmod: day(lastmods.get(p.id) ?? p.updated_at) });
  }
  const xml = entries.map((e) => `  <url><loc>${esc(e.loc)}</loc>${e.lastmod ? `<lastmod>${e.lastmod}</lastmod>` : ''}</url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${xml}\n</urlset>\n`;
}

export async function handleSitemap(ctx: Pick<SeoContext, 'env' | 'request'>, fetcher: Fetcher = (u, i) => fetch(u, i)): Promise<Response> {
  const db = createDb(ctx.env, fetcher);
  if (!db) return new Response('sitemap unavailable', { status: 503, headers: { 'Retry-After': '600' } });
  try {
    const dir = await loadDirectory(db);
    const xml = buildSitemap(dir, await loadLastmods(db, dir));
    return new Response(ctx.request.method === 'HEAD' ? null : xml, {
      headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=900', 'X-Content-Type-Options': 'nosniff' },
    });
  } catch {
    return new Response('sitemap unavailable', { status: 503, headers: { 'Retry-After': '600' } });
  }
}
