/** DB 허용 목록(public.analytics_event_names)과 같아야 합니다. */
export const EVENT_NAMES = [
  'page_view',
  'search', 'filter_apply', 'map_fullscreen',
  'visit_create', 'wishlist_add', 'review_save', 'place_info_save', 'sauna_register', 'import_complete',
  'plan_create', 'plan_publish', 'plan_clone', 'plan_like',
  'signup_complete', 'login', 'intro_confirm', 'feedback_submit', 'report_submit', 'suggestion_submit',
] as const;
export type EventName = (typeof EVENT_NAMES)[number];

/** DB 허용 키(public.analytics_props_ok). 값은 영문 소문자 코드·숫자·참거짓만. */
export type EventProps = Partial<Record<'target' | 'filter' | 'kind' | 'from' | 'has_results' | 'needs_confirmation', string | number | boolean>>;
export type Device = 'mobile' | 'desktop' | 'unknown';
export type Referrer = 'direct' | 'internal' | 'instagram' | 'kakao' | 'naver' | 'google' | 'other';

export interface AnalyticsEventInput {
  visitor_id: string;
  session_id: string;
  name: EventName;
  route: string | null;
  props: EventProps;
  device: Device;
  referrer: Referrer;
}

export const EVENT_LABEL: Record<EventName, string> = {
  page_view: '화면 보기',
  search: '검색',
  filter_apply: '필터 적용',
  map_fullscreen: '지도 전체화면',
  visit_create: '한탕 완료 기록',
  wishlist_add: '한탕 계획 추가',
  review_save: '평점·한줄평 저장',
  place_info_save: '장소 정보 수정',
  sauna_register: '목욕탕 등록',
  import_complete: '기록 가져오기',
  plan_create: '평면도 만들기',
  plan_publish: '도면 올리기·공개',
  plan_clone: '도면 가져오기·복제',
  plan_like: '평면도 좋아요',
  signup_complete: '회원가입 완료',
  login: '로그인',
  intro_confirm: '이용 안내 확인',
  feedback_submit: '개발자에게 한마디',
  report_submit: '신고',
  suggestion_submit: '정보 수정 제안',
};

export interface AnalyticsReport {
  from: string;
  to: string;
  overview: {
    visitors: number;
    new_visitors: number;
    sessions: number;
    page_views: number;
    bounce_sessions: number;
    returning_visitors: number;
    signups: number;
    member_visitors: number;
  };
  daily: { day: string; visitors: number; sessions: number; page_views: number; signups: number }[];
  pages: { route: string; views: number; visitors: number; exits: number }[];
  features: { name: EventName; count: number; visitors: number }[];
  funnels: {
    signup: { step: 'visit' | 'signup_page' | 'signup_complete'; visitors: number }[];
    record: { step: 'record_page' | 'visit_create'; visitors: number }[];
  };
  retention: { week: string; visitors: number; d1: number; d7: number; d30: number }[];
  referrers: { referrer: Referrer; sessions: number }[];
  devices: { device: Device; visitors: number }[];
}

export type FeedbackCategory = 'idea' | 'bug' | 'praise' | 'other';
export type FeedbackStatus = 'new' | 'read' | 'done';
export const FEEDBACK_CATEGORY_LABEL: Record<FeedbackCategory, string> = { idea: '기능 제안', bug: '오류 신고', praise: '응원', other: '기타' };
export const FEEDBACK_STATUS_LABEL: Record<FeedbackStatus, string> = { new: '새 글', read: '읽음', done: '처리 완료' };

export interface FeedbackRow {
  id: string;
  category: FeedbackCategory;
  message: string;
  status: FeedbackStatus;
  created_at: string;
  display_name: string | null;
}
