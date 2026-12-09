/**
 * 새 버전 배포 뒤 이전 화면이 지워진 파일(이전 배포의 /assets/*.js)을 불러오다 실패하는 경우를 처리합니다.
 * 처음 한 번은 새로고침으로 최신 index.html과 파일을 받게 하고, 짧은 시간 안에 반복되면 새로고침하지 않고 오류를 넘깁니다.
 */
const KEY = 'chunk-reload-at';
const WINDOW_MS = 30_000;

export const isChunkLoadError = (e: unknown) => {
  const msg = e instanceof Error ? `${e.name} ${e.message}` : String(e ?? '');
  return /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|ChunkLoadError|Unable to preload CSS|is not a valid JavaScript MIME type/i.test(msg);
};

/** 최근에 새로고침하지 않았다면 새로고침하고 true. 반복 실패면 false. */
export function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) ?? 0);
    if (Date.now() - last < WINDOW_MS) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    /* 저장소를 못 쓰면 한 번만 시도할 수 없으므로 새로고침하지 않습니다. */
    return false;
  }
  window.location.reload();
  return true;
}

/** React.lazy용: 파일을 못 받으면 한 번 새로고침합니다. */
export function importWithReload<T>(factory: () => Promise<T>): () => Promise<T> {
  return () =>
    factory().catch((e) => {
      if (isChunkLoadError(e) && reloadOnce()) return new Promise<T>(() => {});
      throw e;
    });
}
