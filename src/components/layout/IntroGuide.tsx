import { useEffect, useRef, useState } from 'react';
import { track } from '@/lib/analytics/tracker';

/** "이 안내를 확인했습니다"를 체크하면 이 브라우저에 저장되어 다시 띄우지 않습니다. */
export const INTRO_SEEN_KEY = 'sauna-atlas:intro-seen:v1';
/** X·Esc·바깥 클릭으로 닫으면 이 탭에서만 다시 띄우지 않습니다(다음 접속 때 다시 표시). */
const INTRO_CLOSED_KEY = 'sauna-atlas:intro-closed';

function read(storage: () => Storage, key: string) {
  try {
    return storage().getItem(key) === '1';
  } catch {
    return false;
  }
}
function write(storage: () => Storage, key: string) {
  try {
    storage().setItem(key, '1');
  } catch {
    /* 저장소를 쓸 수 없는 환경(일부 인앱 브라우저 사생활 모드)에서는 이번 화면에서만 닫힙니다. */
  }
}

/**
 * 첫 접속 이용 안내. 안내 그림을 그대로 보여 주고, 그림 속 닫기(X)와 체크 상자 위치에
 * 실제 버튼·체크 상자를 겹쳐 둡니다. 위치 값은 그림(1206×1305) 기준 비율입니다.
 */
export function IntroGuide() {
  const [open, setOpen] = useState(() => !read(() => localStorage, INTRO_SEEN_KEY) && !read(() => sessionStorage, INTRO_CLOSED_KEY));
  const [checked, setChecked] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);

  const close = () => {
    write(() => sessionStorage, INTRO_CLOSED_KEY);
    setOpen(false);
  };

  const confirm = () => {
    setChecked(true);
    write(() => localStorage, INTRO_SEEN_KEY);
    track('intro_confirm');
    window.setTimeout(() => setOpen(false), 350);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    closeRef.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open) return null;
  return (
    <div className="intro-guide" role="dialog" aria-modal="true" aria-labelledby="intro-guide-title" data-testid="intro-guide">
      <div className="intro-guide-backdrop" onClick={close} aria-hidden />
      <div className="intro-guide-panel">
        <h2 id="intro-guide-title" className="sr-only">한탕주의보 이용 안내</h2>
        <img
          src="/brand/intro-guide.webp"
          width={1206}
          height={1305}
          alt="전국의 목욕탕과 사우나를 기록하고 수집하는 한탕주의자들의 아카이브입니다. 01 전국한탕: 전국의 목욕탕·사우나를 지도에서 탐색하고 발견해요. 02 한탕 일지: 다녀온 목욕탕을 기록하고 다음 한탕을 계획해요. 03 한탕 도감: 방문한 목욕탕을 수집하고 나만의 도감을 완성해요. 04 한탕 평점: 나만의 평점과 한줄평을 남기고 다른 한탕주의자의 후기도 구경해요. 05 탕 설계소: 목욕탕 내부 구조를 직접 그리고 공유할 수 있어요. 06 한탕결산: 나의 목욕 습관과 방문 통계를 한눈에 확인해요. 방문하신 목욕탕의 요금, 운영시간, 시설, 먹거리 등 정보를 업데이트해 주세요."
        />
        <button ref={closeRef} type="button" className="intro-guide-close" aria-label="안내 닫기" onClick={close} />
        <label className="intro-guide-check" data-checked={checked || undefined}>
          <input type="checkbox" className="intro-guide-input" checked={checked} onChange={(e) => e.target.checked && confirm()} />
          <span className="sr-only">이 안내를 확인했습니다. 다시 보지 않기</span>
          <span className="intro-guide-mark" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7" /></svg>
          </span>
        </label>
      </div>
    </div>
  );
}
