/** Normalize a place name for duplicate detection (mirrors public.normalize_place_name in SQL). */
export function normalizeName(name: string | null | undefined): string {
  return (name ?? '').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}

/** Normalize an address for duplicate detection (mirrors public.normalize_address in SQL). */
export function normalizeAddress(address: string | null | undefined): string {
  return (address ?? '').toLowerCase().replace(/\([^)]*\)/g, '').replace(/[\s\p{P}\p{S}]/gu, '');
}

/** 대한민국 영역(서버·DB와 같은 값). */
export const KOREA_LAT = [33.0, 38.7] as const;
export const KOREA_LNG = [124.5, 132.0] as const;
export function insideKorea(lat: number | null | undefined, lng: number | null | undefined): boolean {
  return lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng) && lat >= KOREA_LAT[0] && lat <= KOREA_LAT[1] && lng >= KOREA_LNG[0] && lng <= KOREA_LNG[1];
}

const PROVINCE_ALIASES: [RegExp, string][] = [
  [/^서울(특별시|시)?$/, '서울'],
  [/^부산(광역시|시)?$/, '부산'],
  [/^대구(광역시|시)?$/, '대구'],
  [/^인천(광역시|시)?$/, '인천'],
  [/^광주(광역시)?$/, '광주'],
  [/^대전(광역시|시)?$/, '대전'],
  [/^울산(광역시|시)?$/, '울산'],
  [/^세종(특별자치시|시)?$/, '세종'],
  [/^경기(도)?$/, '경기'],
  [/^강원(특별자치도|도)?$/, '강원'],
  [/^충(청)?북(도)?$|^충청북도$/, '충북'],
  [/^충(청)?남(도)?$|^충청남도$/, '충남'],
  [/^전(라)?북(도)?$|^전북특별자치도$|^전라북도$/, '전북'],
  [/^전(라)?남(도)?$|^전라남도$/, '전남'],
  [/^경(상)?북(도)?$|^경상북도$/, '경북'],
  [/^경(상)?남(도)?$|^경상남도$/, '경남'],
  [/^제주(특별자치도|도)?$/, '제주'],
];

/** Derive a short region label ("서울 마포구") from a Korean address. */
export function regionFromAddress(address: string | null | undefined): string | null {
  if (!address) return null;
  const parts = address.trim().split(/\s+/);
  if (parts.length === 0 || !parts[0]) return null;
  let province = parts[0];
  for (const [re, short] of PROVINCE_ALIASES) {
    if (re.test(province)) {
      province = short;
      break;
    }
  }
  const district = parts[1] && /(시|군|구)$/.test(parts[1]) ? parts[1] : null;
  return district ? `${province} ${district}` : province;
}

/** Province-level region ("서울") used for grouping statistics. */
export function provinceOf(region: string | null | undefined): string | null {
  if (!region) return null;
  return region.split(/\s+/)[0] || null;
}
