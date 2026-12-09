/**
 * 사용 분석 이벤트 수집기.
 * - 방문자 ID: 브라우저 localStorage의 무작위 UUID(계정과 연결하지 않음)
 * - 세션 ID: sessionStorage, 30분 동안 활동이 없으면 새 세션
 * - 이벤트는 모아서 보내고, 화면을 떠날 때 남은 것을 보냅니다. 실패해도 화면 동작에는 영향이 없습니다.
 * 무엇을 기록하지 않는지는 docs/ANALYTICS.md 참고.
 */
import type { AnalyticsEventInput, Device, EventName, EventProps, Referrer } from './types';

const VISITOR_KEY = 'sauna-atlas:aid';
const SESSION_KEY = 'sauna-atlas:asid';
const SESSION_IDLE_MS = 30 * 60 * 1000;
const FLUSH_DELAY_MS = 3000;
const MAX_BATCH = 20;

export type Sender = (batch: AnalyticsEventInput[], opts: { keepalive: boolean }) => Promise<void>;

const uuid = () =>
  typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));

let memVisitor: string | null = null;
let memSession: { id: string; last: number; referrer: Referrer } | null = null;

function visitorId(): string {
  try {
    let id = localStorage.getItem(VISITOR_KEY);
    if (!id) {
      id = uuid();
      localStorage.setItem(VISITOR_KEY, id);
    }
    return id;
  } catch {
    return (memVisitor ??= uuid());
  }
}

/** 유입 경로: 외부 사이트 주소는 남기지 않고 분류만 합니다. */
export function classifyReferrer(referrer: string, ownHost: string, userAgent: string): Referrer {
  let host = '';
  try {
    host = referrer ? new URL(referrer).hostname.toLowerCase() : '';
  } catch {
    host = '';
  }
  if (host && host === ownHost.toLowerCase()) return 'internal';
  if (/instagram\.com$/.test(host) || (!host && /Instagram/i.test(userAgent))) return 'instagram';
  if (/(kakao\.com|kakaocdn\.net|daum\.net)$/.test(host) || (!host && /KAKAOTALK/i.test(userAgent))) return 'kakao';
  if (/naver\.(com|net)$/.test(host) || (!host && /NAVER\(inapp/i.test(userAgent))) return 'naver';
  if (/(^|\.)google\.[a-z.]+$/.test(host)) return 'google';
  return host ? 'other' : 'direct';
}

function session(nowMs: number): { id: string; referrer: Referrer } {
  const fresh = () => ({ id: uuid(), last: nowMs, referrer: classifyReferrer(document.referrer, location.hostname, navigator.userAgent) });
  let s: { id: string; last: number; referrer: Referrer } | null = null;
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    s = raw ? JSON.parse(raw) : null;
  } catch {
    s = memSession;
  }
  if (!s || typeof s.id !== 'string' || nowMs - Number(s.last) > SESSION_IDLE_MS) s = fresh();
  s.last = nowMs;
  memSession = s;
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
  } catch {
    /* 메모리 세션 사용 */
  }
  return s;
}

function device(): Device {
  try {
    return window.matchMedia('(min-width: 1024px)').matches ? 'desktop' : 'mobile';
  } catch {
    return 'unknown';
  }
}

/** 허용된 키의 코드 값만 남깁니다(서버도 같은 규칙으로 다시 검사). */
export function cleanProps(props: EventProps | undefined): EventProps {
  const out: EventProps = {};
  if (!props) return out;
  for (const [k, v] of Object.entries(props)) {
    if (!['target', 'filter', 'kind', 'from', 'has_results', 'needs_confirmation'].includes(k)) continue;
    if (typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) out[k as keyof EventProps] = v;
    else if (typeof v === 'string' && /^[a-z0-9_]{1,40}$/.test(v)) out[k as keyof EventProps] = v;
  }
  return out;
}

let sender: Sender | null = null;
let queue: AnalyticsEventInput[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let currentRoute: string | null = null;

function flush(keepalive = false) {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!sender || queue.length === 0) return;
  const batch = queue.splice(0, queue.length);
  sender(batch, { keepalive }).catch(() => {
    /* 분석 실패는 무시합니다 */
  });
}

export function initAnalytics(send: Sender) {
  if (typeof window === 'undefined' || sender) return;
  sender = send;
  const onHide = () => flush(true);
  window.addEventListener('pagehide', onHide);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && onHide());
  flush();
}

export function track(name: EventName, props?: EventProps, route: string | null = currentRoute) {
  if (typeof window === 'undefined') return;
  try {
    const s = session(Date.now());
    queue.push({ visitor_id: visitorId(), session_id: s.id, name, route, props: cleanProps(props), device: device(), referrer: s.referrer });
    if (queue.length >= MAX_BATCH) flush();
    else if (!timer) timer = setTimeout(() => flush(), FLUSH_DELAY_MS);
  } catch {
    /* 분석 실패는 무시합니다 */
  }
}

export function trackPage(route: string) {
  currentRoute = route;
  track('page_view', undefined, route);
}

/** 테스트용: 대기 중인 이벤트를 바로 보냅니다. */
export function flushAnalytics() {
  flush();
}
