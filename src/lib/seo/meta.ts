/**
 * 검색엔진용 제목·설명·구조화 데이터(JSON-LD). 서버(초기 HTML)와 브라우저(화면 제목)가 함께 씁니다.
 * 원칙: 실제로 등록된 값만 씁니다. 등록되지 않은 값(미확인)은 문장에서 빼고, 추정해 채우지 않습니다.
 */
import { regionFromAddress } from '../domain/normalize';
import { AMENITIES, FEATURES, repPriceText, type PlaceDirectoryExtras } from '../placeInfo';
import { CATEGORY_LABEL, OPERATING_LABEL, type Category, type OperatingStatus } from '../types';
import { provinceLabel, provinceSlugOf, topicName, topicPath, type Topic } from './topics';

export const SITE_URL = 'https://sauna-alert.pages.dev';
export const SITE_NAME = '한탕주의보';
export const SITE_NAME_EN = 'SAUNA ALERT';

export const HOME_TITLE = '한탕주의보 - 전국 목욕탕·사우나 지도 및 방문 기록 | SAUNA ALERT';
export const HOME_DESCRIPTION =
  '전국 목욕탕·사우나·찜질방을 지도와 목록에서 찾고, 운영시간·요금·시설 정보와 방문자 한줄평을 확인하세요. 다녀온 곳은 방문 기록과 탕 도면으로 남길 수 있습니다.';
export const DISCOVER_TITLE = '탕방 - 목욕탕 순위·한줄평·공개 도면 | 한탕주의보';
export const DISCOVER_DESCRIPTION = '방문 기록과 평점으로 본 목욕탕·사우나 순위, 방문자 한줄평, 이용자가 그린 공개 탕 도면을 둘러보세요.';
export const NOT_FOUND_TITLE = '페이지를 찾을 수 없습니다 | 한탕주의보';

export const OG_IMAGE = {
  url: `${SITE_URL}/social/hantang-share.jpg`,
  type: 'image/jpeg',
  width: 1200,
  height: 675,
  alt: '목욕탕 앞 노천탕의 한탕주의보 마스코트와 노란 오리',
};

/** 검색 화면에 필요한 장소 값(sauna_directory 한 줄의 일부) */
export interface SeoSauna
  extends Pick<PlaceDirectoryExtras, 'rep_price_name' | 'rep_price_amount' | 'rep_price_min' | 'rep_price_max' | 'rep_price_unit' | 'rep_price_usage_time' | 'is_24h'> {
  id: string;
  name: string;
  category: Category;
  address: string | null;
  region: string | null;
  latitude: number | null;
  longitude: number | null;
  location_status: string | null;
  operating_status: OperatingStatus;
  phone: string | null;
  website: string | null;
  instagram_url?: string | null;
  review_count: number;
  avg_rating: number | null;
  public_review_count?: number;
  [key: string]: unknown;
}

export interface SeoHours {
  weekday: number;
  seq: number;
  status: 'open' | '24h' | 'closed' | 'unknown';
  opens_at: string | null;
  closes_at: string | null;
}

export const placeRegion = (s: { region: string | null; address: string | null }) => s.region ?? regionFromAddress(s.address);
export const categoryName = (c: string) => CATEGORY_LABEL[c as Category] ?? '목욕탕';

/** 상세 제목. 같은 이름의 지점이 여러 곳일 수 있어 지역을 함께 씁니다. */
export function saunaTitle(s: { name: string; region: string | null; address: string | null }): string {
  const r = placeRegion(s);
  return `${s.name}${r ? ` (${r})` : ''} 이용 요금·운영시간·시설·후기 | ${SITE_NAME}`;
}

const DAY = ['월', '화', '수', '목', '금', '토', '일'];
const hhmm = (t: string | null) => (t ? t.slice(0, 5) : '');

/** 기본 운영시간(첫 구간) 요약. 판단할 수 없으면 null */
export function hoursSummary(hours: SeoHours[], is24h = false): string | null {
  if (is24h) return '24시간 영업';
  const first = new Map<number, SeoHours>();
  for (const h of hours) if (h.seq === 1 && h.weekday >= 1 && h.weekday <= 7 && !first.has(h.weekday)) first.set(h.weekday, h);
  const known = [...first.values()].filter((h) => h.status !== 'unknown');
  if (!known.length) return null;
  const open = known.filter((h) => h.status === 'open' && h.opens_at && h.closes_at);
  const closed = known.filter((h) => h.status === 'closed').map((h) => h.weekday).sort();
  const times = new Set(open.map((h) => `${hhmm(h.opens_at)}~${hhmm(h.closes_at)}`));
  const off = closed.length ? ` (${closed.map((d) => DAY[d - 1]).join('·')} 휴무)` : '';
  if (open.length && times.size === 1 && open.length + closed.length === 7) {
    return `${closed.length ? '' : '매일 '}${[...times][0]}${off}`;
  }
  if (open.length || closed.length) return `요일별 운영시간 등록${off}`;
  return null;
}

/** '있음'으로 등록된 시설만 */
export function confirmedFacilities(s: Record<string, unknown>): string[] {
  return [...FEATURES, ...AMENITIES].filter(([k]) => s[k] === 'yes').map(([, label]) => label);
}

export function priceLine(s: SeoSauna): string | null {
  const t = repPriceText(s);
  return t ? `${s.rep_price_name ?? '대표 요금'} ${t}` : null;
}

export function ratingLine(s: SeoSauna): string | null {
  return s.review_count > 0 && s.avg_rating != null ? `방문자 평점 ${Number(s.avg_rating).toFixed(1)}점(${s.review_count}명)` : null;
}

const STATUS_NOTE: Partial<Record<OperatingStatus, string>> = {
  temporarily_closed: OPERATING_LABEL.temporarily_closed,
  closed: OPERATING_LABEL.closed,
  relocated: OPERATING_LABEL.relocated,
  renamed: OPERATING_LABEL.renamed,
};

/** 장소 사실 목록(초기 HTML 본문·설명에 함께 씀) */
export function saunaFacts(s: SeoSauna, hours: SeoHours[]): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  const status = STATUS_NOTE[s.operating_status];
  if (status) out.push({ label: '영업 상태', value: status });
  const price = priceLine(s);
  if (price) out.push({ label: '요금', value: price });
  const h = hoursSummary(hours, s.is_24h);
  if (h) out.push({ label: '운영시간', value: h });
  const f = confirmedFacilities(s);
  if (f.length) out.push({ label: '시설', value: f.join('·') });
  const r = ratingLine(s);
  if (r) out.push({ label: '평점', value: r });
  return out;
}

const clip = (t: string, n = 155) => (t.length <= n ? t : t.slice(0, n - 1).replace(/[\s·,]+\S*$/, '') + '…');

export function saunaDescription(s: SeoSauna, hours: SeoHours[]): string {
  const r = placeRegion(s);
  const head = `${s.name}: ${r ? `${r}의 ` : ''}${categoryName(s.category)}.`;
  const facts = saunaFacts(s, hours).map((f) => (f.label === '시설' ? `${f.value} 있음` : f.value));
  const body = facts.length ? ` ${facts.join(' · ')}.` : '';
  return clip(`${head}${body} 운영시간·요금·시설 정보와 방문 한줄평을 한탕주의보에서 확인하세요.`);
}

// ── JSON-LD ───────────────────────────────────────────────────────────────
const ORG_ID = `${SITE_URL}/#organization`;
const SITE_ID = `${SITE_URL}/#website`;

export function siteJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': SITE_ID, url: `${SITE_URL}/`, name: SITE_NAME, alternateName: SITE_NAME_EN, inLanguage: 'ko-KR', publisher: { '@id': ORG_ID } },
      { '@type': 'Organization', '@id': ORG_ID, name: SITE_NAME, alternateName: SITE_NAME_EN, url: `${SITE_URL}/`, logo: `${SITE_URL}/apple-touch-icon.png` },
    ],
  };
}

const DAY_URI = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((d) => `https://schema.org/${d}`);
const httpUrl = (u: unknown) => (typeof u === 'string' && /^https?:\/\/\S+$/i.test(u) ? u : null);

function openingSpec(hours: SeoHours[], is24h: boolean) {
  if (is24h) return [{ '@type': 'OpeningHoursSpecification', dayOfWeek: DAY_URI, opens: '00:00', closes: '23:59' }];
  const out = [];
  for (const h of hours) {
    if (h.weekday < 1 || h.weekday > 7) continue;
    if (h.status === '24h') out.push({ '@type': 'OpeningHoursSpecification', dayOfWeek: DAY_URI[h.weekday - 1], opens: '00:00', closes: '23:59' });
    else if (h.status === 'open' && h.opens_at && h.closes_at)
      out.push({ '@type': 'OpeningHoursSpecification', dayOfWeek: DAY_URI[h.weekday - 1], opens: hhmm(h.opens_at), closes: hhmm(h.closes_at) === '24:00' ? '23:59' : hhmm(h.closes_at) });
  }
  return out;
}

export function breadcrumb(items: { name: string; path: string }[]) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: `${SITE_URL}${it.path}` })),
  };
}

/** 상세 경로(홈 › 광역 지역 › 장소). 지역 페이지가 색인 대상일 때만 지역 단계를 넣습니다. */
export function saunaCrumbs(s: SeoSauna, regionIndexed: boolean) {
  const items = [{ name: SITE_NAME, path: '/' }];
  const slug = provinceSlugOf(s);
  if (slug && regionIndexed) items.push({ name: provinceLabel(slug)!, path: topicPath({ region: slug, feature: null }) });
  items.push({ name: s.name, path: `/explore/saunas/${s.id}` });
  return items;
}

/**
 * 장소 JSON-LD. 한탕주의보가 이 업장을 운영한다는 뜻이 되지 않도록 WebPage(한탕주의보 발행)의 about으로 둡니다.
 * 공용 일러스트는 실제 외관 사진이 아니므로 image에 넣지 않습니다. 평점은 공개된 방문 인증 평점이 있을 때만 넣습니다.
 */
export function saunaJsonLd(s: SeoSauna, hours: SeoHours[], crumbs: { name: string; path: string }[]) {
  const pageUrl = `${SITE_URL}/explore/saunas/${s.id}`;
  const placeId = `${pageUrl}#place`;
  const province = provinceSlugOf(s);
  const place: Record<string, unknown> = {
    '@type': 'HealthAndBeautyBusiness',
    '@id': placeId,
    name: s.name,
    description: `${placeRegion(s) ? `${placeRegion(s)}의 ` : ''}${categoryName(s.category)}`,
  };
  if (s.address) place.address = { '@type': 'PostalAddress', streetAddress: s.address, ...(province ? { addressRegion: provinceLabel(province) } : {}), addressCountry: 'KR' };
  if (s.location_status === 'confirmed' && s.latitude != null && s.longitude != null) place.geo = { '@type': 'GeoCoordinates', latitude: s.latitude, longitude: s.longitude };
  if (s.phone) place.telephone = s.phone;
  const same = [httpUrl(s.website), httpUrl(s.instagram_url)].filter(Boolean);
  if (same.length) place.sameAs = same;
  const spec = openingSpec(hours, s.is_24h);
  if (spec.length) place.openingHoursSpecification = spec;
  const price = repPriceText(s);
  if (price) place.priceRange = price;
  if (s.review_count > 0 && s.avg_rating != null)
    place.aggregateRating = { '@type': 'AggregateRating', ratingValue: Number(Number(s.avg_rating).toFixed(1)), ratingCount: s.review_count, bestRating: 5, worstRating: 1 };
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', '@id': pageUrl, url: pageUrl, name: saunaTitle(s), inLanguage: 'ko-KR', isPartOf: { '@id': SITE_ID }, publisher: { '@id': ORG_ID }, about: { '@id': placeId } },
      place,
      breadcrumb(crumbs),
    ],
  };
}

export function topicJsonLd(t: Topic, places: { id: string; name: string }[]) {
  const url = `${SITE_URL}${topicPath(t)}`;
  const crumbs = [{ name: SITE_NAME, path: '/' }];
  if (t.region && t.feature) crumbs.push({ name: provinceLabel(t.region)!, path: topicPath({ region: t.region, feature: null }) });
  crumbs.push({ name: topicName(t), path: topicPath(t) });
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'CollectionPage',
        '@id': url,
        url,
        name: topicName(t),
        inLanguage: 'ko-KR',
        isPartOf: { '@id': SITE_ID },
        mainEntity: {
          '@type': 'ItemList',
          numberOfItems: places.length,
          itemListElement: places.slice(0, 100).map((p, i) => ({ '@type': 'ListItem', position: i + 1, name: p.name, url: `${SITE_URL}/explore/saunas/${p.id}` })),
        },
      },
      breadcrumb(crumbs),
    ],
  };
}
