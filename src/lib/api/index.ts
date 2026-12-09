import { config } from '../config';
import { initAnalytics, track } from '../analytics/tracker';
import type { EventName, EventProps } from '../analytics/types';
import { LocalApi } from './localApi';
import { SupabaseApi } from './supabaseApi';
import type { AtlasApi } from './types';

export * from './types';

function createApi(): AtlasApi | null {
  if (config.mode === 'supabase') return new SupabaseApi();
  if (config.mode === 'local') return new LocalApi();
  return null;
}

/**
 * 기능 이용 이벤트: 요청이 성공한 뒤에만 기록합니다.
 * 속성은 여기서 고른 코드 값뿐이며, 메모·한줄평·금액·날짜·장소 ID 같은 입력값은 넘기지 않습니다.
 */
type Tracked = { [K in keyof AtlasApi]?: (args: never[], result: unknown) => [EventName, EventProps?] | null };
const TRACKED: Tracked = {
  createVisit: () => ['visit_create', { from: 'form' }],
  completeWishlist: () => ['visit_create', { from: 'plan' }],
  createWishlist: () => ['wishlist_add'],
  saveMyReview: () => ['review_save'],
  savePlaceInfo: () => ['place_info_save'],
  createSauna: () => ['sauna_register'],
  importRecords: (_a, r) => ((r as { status?: string })?.status === 'imported' ? ['import_complete'] : null),
  createPlan: () => ['plan_create'],
  publishPlan: () => ['plan_publish'],
  clonePublication: () => ['plan_clone'],
  // 공동 도면: 올리기(바뀐 내용이 있을 때만) · 가져오기
  uploadSharedPlan: (_a, r) => ((r as { revision_id?: string | null })?.revision_id ? ['plan_publish', { kind: (r as { created?: boolean }).created ? 'new' : 'update' }] : null),
  checkoutSharedPlan: (a) => ((a as unknown[])[1] ? null : ['plan_clone', { from: 'shared' }]),
  setLike: (a) => ((a as unknown[])[1] === true ? ['plan_like'] : null),
  signUp: (_a, r) => ['signup_complete', { needs_confirmation: Boolean((r as { needsConfirmation?: boolean })?.needsConfirmation) }],
  signIn: () => ['login'],
  report: (a) => ['report_submit', { target: String((a as unknown[])[0]) }],
  suggest: () => ['suggestion_submit'],
  sendFeedback: (a) => ['feedback_submit', { kind: String((a as unknown[])[0]) }],
};

function withTracking(target: AtlasApi): AtlasApi {
  const t = target as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  for (const [key, pick] of Object.entries(TRACKED)) {
    const orig = t[key].bind(target);
    t[key] = async (...args: unknown[]) => {
      const result = await orig(...args);
      try {
        const ev = (pick as (a: unknown[], r: unknown) => [EventName, EventProps?] | null)(args, result);
        if (ev) track(ev[0], ev[1]);
      } catch {
        /* 분석 실패는 무시합니다 */
      }
      return result;
    };
  }
  initAnalytics((batch, opts) => target.trackEvents(batch, opts));
  return target;
}

const instance = (() => {
  const a = createApi();
  return a ? withTracking(a) : null;
})();

/** The active backend. `null` only when Supabase is missing and local mode is disabled. */
export const apiOrNull = instance;

export const api: AtlasApi = instance ?? (new Proxy({}, {
  get() {
    throw new Error('Backend not configured');
  },
}) as AtlasApi);
