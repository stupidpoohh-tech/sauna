const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';
/**
 * 주소 검색·좌표 변환은 같은 출처의 서버 함수(/api/address/*, Cloudflare Pages Functions)가 처리합니다.
 * 승인키는 서버 환경 변수(JUSO_SEARCH_KEY, JUSO_COORD_KEY)에만 있고 번들에 들어가지 않습니다.
 * 다른 주소로 바꾸거나(`/api/address` 기본) `none`으로 끌 수 있습니다.
 */
const addressApiRaw = (import.meta.env.VITE_ADDRESS_API_BASE as string | undefined)?.trim() || '/api/address';
const localAllowed = (import.meta.env.VITE_ENABLE_LOCAL_MODE as string | undefined)?.trim() !== 'false';

export type BackendMode = 'supabase' | 'local' | 'unconfigured';

/** `?backend=local` forces the browser-only demo backend (used by tests and for trying the app). */
function forcedLocal(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const q = new URLSearchParams(window.location.search).get('backend');
    if (q === 'local') sessionStorage.setItem('sauna-atlas:backend', 'local');
    if (q === 'remote') sessionStorage.removeItem('sauna-atlas:backend');
    return sessionStorage.getItem('sauna-atlas:backend') === 'local';
  } catch {
    return false;
  }
}

const supabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const config = {
  supabaseUrl,
  supabaseAnonKey,
  supabaseConfigured,
  addressApiBase: addressApiRaw === 'none' ? '' : addressApiRaw.replace(/\/+$/, ''),
  mode: ((): BackendMode => {
    if (localAllowed && forcedLocal()) return 'local';
    if (supabaseConfigured) return 'supabase';
    return localAllowed ? 'local' : 'unconfigured';
  })(),
};
