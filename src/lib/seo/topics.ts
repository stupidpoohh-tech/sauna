/**
 * 지역·시설별 탐색 페이지(/explore/area/:region, /explore/feature/:feature, /explore/area/:region/:feature) 규칙.
 * 브라우저(React 화면)와 서버(Pages Functions의 초기 HTML·사이트맵)가 같은 규칙을 쓰도록 별칭(@/) 없이 둡니다.
 * 별도 데이터는 만들지 않고, 공개 장소 목록(saunas)의 지역·핵심 시설 값으로만 계산합니다.
 */
import { provinceOf, regionFromAddress } from '../domain/normalize';

/** 이 수 이상 공개 장소가 있어야 검색 색인·사이트맵에 넣습니다(미만은 noindex, 얇은 페이지 방지). */
export const MIN_INDEX_PLACES = 3;

export const PROVINCES = [
  ['seoul', '서울'],
  ['busan', '부산'],
  ['daegu', '대구'],
  ['incheon', '인천'],
  ['gwangju', '광주'],
  ['daejeon', '대전'],
  ['ulsan', '울산'],
  ['sejong', '세종'],
  ['gyeonggi', '경기'],
  ['gangwon', '강원'],
  ['chungbuk', '충북'],
  ['chungnam', '충남'],
  ['jeonbuk', '전북'],
  ['jeonnam', '전남'],
  ['gyeongbuk', '경북'],
  ['gyeongnam', '경남'],
  ['jeju', '제주'],
] as const;
export type ProvinceSlug = (typeof PROVINCES)[number][0];

/** 핵심 시설 4종(장소 정보의 '있음' 값) */
export const TOPIC_FEATURES = [
  ['women-only', 'women_only', '여성전용'],
  ['private', 'is_private', '프라이빗'],
  ['outdoor-bath', 'outdoor_bath', '노천탕'],
  ['fire-kiln', 'fire_kiln', '불가마'],
] as const;
export type FeatureSlug = (typeof TOPIC_FEATURES)[number][0];
export type TopicFeatureKey = (typeof TOPIC_FEATURES)[number][1];

const PROVINCE_BY_SLUG = new Map<string, string>(PROVINCES.map(([s, l]) => [s, l]));
const SLUG_BY_PROVINCE = new Map<string, ProvinceSlug>(PROVINCES.map(([s, l]) => [l, s]));
const FEATURE_BY_SLUG = new Map<string, { key: TopicFeatureKey; label: string }>(TOPIC_FEATURES.map(([s, k, l]) => [s, { key: k, label: l }]));

export interface Topic {
  region: ProvinceSlug | null;
  feature: FeatureSlug | null;
}

/** 공개 장소 중 주제 판정에 필요한 값 */
export interface TopicPlace {
  region: string | null;
  address: string | null;
  women_only?: string | null;
  is_private?: string | null;
  outdoor_bath?: string | null;
  fire_kiln?: string | null;
}

export const provinceLabel = (slug: string) => PROVINCE_BY_SLUG.get(slug) ?? null;
export const featureInfo = (slug: string) => FEATURE_BY_SLUG.get(slug) ?? null;

/** 장소의 광역 지역 slug(주소 기준). 판단할 수 없으면 null */
export function provinceSlugOf(p: Pick<TopicPlace, 'region' | 'address'>): ProvinceSlug | null {
  const label = provinceOf(p.region ?? regionFromAddress(p.address)) ?? provinceOf(regionFromAddress(p.address));
  return (label && SLUG_BY_PROVINCE.get(label)) || null;
}

/** 주소 → 주제. 올바르지 않은 slug면 null(404) */
export function parseTopicPath(pathname: string): Topic | null {
  const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean).map((p) => decodeURIComponent(p));
  if (parts[0] !== 'explore') return null;
  if (parts[1] === 'area' && (parts.length === 3 || parts.length === 4)) {
    if (!PROVINCE_BY_SLUG.has(parts[2])) return null;
    if (parts.length === 4 && !FEATURE_BY_SLUG.has(parts[3])) return null;
    return { region: parts[2] as ProvinceSlug, feature: (parts[3] as FeatureSlug) ?? null };
  }
  if (parts[1] === 'feature' && parts.length === 3 && FEATURE_BY_SLUG.has(parts[2])) {
    return { region: null, feature: parts[2] as FeatureSlug };
  }
  return null;
}

export function topicPath(t: Topic): string {
  if (t.region && t.feature) return `/explore/area/${t.region}/${t.feature}`;
  if (t.region) return `/explore/area/${t.region}`;
  return `/explore/feature/${t.feature}`;
}

export function topicMatches(t: Topic, p: TopicPlace): boolean {
  if (t.region && provinceSlugOf(p) !== t.region) return false;
  if (t.feature) {
    const f = FEATURE_BY_SLUG.get(t.feature);
    if (!f || p[f.key] !== 'yes') return false;
  }
  return true;
}

/** 화면 제목용 이름: "서울 노천탕", "서울", "노천탕" */
export function topicName(t: Topic): string {
  const r = t.region ? provinceLabel(t.region) : null;
  const f = t.feature ? featureInfo(t.feature)?.label : null;
  return [r, f].filter(Boolean).join(' ');
}

export function topicTitle(t: Topic): string {
  const r = t.region ? provinceLabel(t.region) : null;
  const f = t.feature ? featureInfo(t.feature)?.label : null;
  if (r && f) return `${r} ${f} 목욕탕·사우나 목록 | 한탕주의보`;
  if (r) return `${r} 목욕탕·사우나·찜질방 목록 | 한탕주의보`;
  return `${f} 목욕탕·사우나 목록 | 한탕주의보`;
}

/** 공개 장소 수에 맞춘 설명. 숫자는 실제 집계값만 씁니다. */
export function topicDescription(t: Topic, count: number): string {
  const what = t.feature ? `${featureInfo(t.feature)!.label} 시설이 등록된 ` : '';
  const where = t.region ? `${provinceLabel(t.region)} 지역` : '전국';
  return `${where}의 ${what}목욕탕·사우나 ${count}곳을 한탕주의보에서 확인하세요. 장소별 운영시간·요금·시설 정보와 방문자 한줄평을 볼 수 있습니다.`;
}

/** 모든 주제(지역 17 + 시설 4 + 지역×시설 68) */
export function allTopics(): Topic[] {
  const out: Topic[] = [];
  for (const [r] of PROVINCES) out.push({ region: r, feature: null });
  for (const [f] of TOPIC_FEATURES) out.push({ region: null, feature: f });
  for (const [r] of PROVINCES) for (const [f] of TOPIC_FEATURES) out.push({ region: r, feature: f });
  return out;
}

/** 이 주제에서 연결할 하위·관련 주제(장소 수가 기준 이상인 것만) */
export function relatedTopics<P extends TopicPlace>(t: Topic, places: P[]): { topic: Topic; count: number }[] {
  const cands: Topic[] = [];
  if (t.region && !t.feature) for (const [f] of TOPIC_FEATURES) cands.push({ region: t.region, feature: f });
  if (!t.region && t.feature) for (const [r] of PROVINCES) cands.push({ region: r, feature: t.feature });
  if (t.region && t.feature) cands.push({ region: t.region, feature: null }, { region: null, feature: t.feature });
  return cands
    .map((topic) => ({ topic, count: places.filter((p) => topicMatches(topic, p)).length }))
    .filter((x) => x.count >= MIN_INDEX_PLACES);
}
