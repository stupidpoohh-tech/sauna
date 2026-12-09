import { useSyncExternalStore } from 'react';

/** CSS 미디어 쿼리 일치 여부(창 크기 변경에 따라 갱신). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
