const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';
const kakaoJsKey = (import.meta.env.VITE_KAKAO_JS_KEY as string | undefined)?.trim() || '';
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
  kakaoJsKey,
  supabaseConfigured,
  kakaoConfigured: Boolean(kakaoJsKey),
  mode: ((): BackendMode => {
    if (localAllowed && forcedLocal()) return 'local';
    if (supabaseConfigured) return 'supabase';
    return localAllowed ? 'local' : 'unconfigured';
  })(),
};
