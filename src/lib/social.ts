/**
 * 소셜 아카이브 공통 타입.
 * 공개 조회 응답(Public*, Profile*)은 서버 함수가 공개 설정을 검사한 뒤 허용된 값만 채웁니다.
 * 값이 null이면 '공개하지 않음'이며 0과 다릅니다. 화면에서는 null 항목을 숨깁니다.
 */
import type { Category } from './types';
import type { PlanData } from './floorplan/types';

export const AVATAR_KEYS = ['mascot', 'resting', 'duck', 'bucket', 'towel', 'linen'] as const;
export type AvatarKey = (typeof AVATAR_KEYS)[number];
export const AVATAR_LABEL: Record<AvatarKey, string> = {
  mascot: '한탕이',
  resting: '쉬는 한탕이',
  duck: '오리',
  bucket: '목욕 바가지',
  towel: '수건',
  linen: '목욕 가운',
};

export const USERNAME_RE = /^[a-z0-9_]{3,20}$/;
export const BIO_MAX = 80;
export const REVIEW_MAX = 150;

export interface MyProfile {
  id: string;
  display_name: string;
  username: string | null;
  avatar_key: AvatarKey;
  bio: string | null;
  moderation_status: 'active' | 'hidden';
}

export type ProfilePatch = Partial<Pick<MyProfile, 'display_name' | 'username' | 'avatar_key' | 'bio'>>;

export interface PrivacySettings {
  is_public: boolean;
  is_searchable: boolean;
  show_visited_places: boolean;
  show_total_visit_count: boolean;
  show_place_visit_count: boolean;
  show_ratings: boolean;
  show_reviews: boolean;
  show_public_floorplans: boolean;
  share_activity: boolean;
  /** 목욕탕 방문 통계 집계 참여(공개 프로필과 별개, 새 계정 기본 동의) */
  share_visit_stats: boolean;
  /** 동의 이전에 기록한 방문도 집계에 포함 */
  visit_stats_include_past: boolean;
  /** 평점 공개(새 평가 기본값이자 내 모든 평가에 적용, 새 계정 기본 동의) */
  review_rating_public: boolean;
  /** 한줄평 공개(새 평가 기본값이자 내 모든 평가에 적용, 새 계정 기본 동의) */
  review_text_public: boolean;
}

/** 새 계정 기본값: 모두 공개·방문 통계 집계 동의(서버 profile_privacy_settings 기본값과 같음). 한탕 소식 공유는 미구현이라 꺼짐. */
export const DEFAULT_PRIVACY: PrivacySettings = {
  is_public: true,
  is_searchable: true,
  show_visited_places: true,
  show_total_visit_count: true,
  show_place_visit_count: true,
  show_ratings: true,
  show_reviews: true,
  show_public_floorplans: true,
  share_activity: false,
  share_visit_stats: true,
  visit_stats_include_past: true,
  review_rating_public: true,
  review_text_public: true,
};

/** 내 장소별 평가(소유자만 조회). rating은 개인 장소 평점을 서버가 그대로 복사한 값입니다. */
export interface MyReview {
  id: string;
  sauna_id: string;
  rating: number | null;
  content: string | null;
  is_rating_public: boolean;
  is_review_public: boolean;
  status: 'published' | 'hidden';
  visit_verified: boolean;
  created_at: string;
  updated_at: string;
  sauna?: { id: string; name: string; category: Category } | null;
}

export interface ReviewInput {
  content: string | null;
  is_rating_public: boolean;
  is_review_public: boolean;
}

export type ReviewSort = 'latest' | 'rating_high' | 'rating_low';

export interface PublicReview {
  id: string;
  rating: number | null;
  content: string | null;
  created_at: string;
  updated_at: string;
  author_name: string;
  author_avatar: AvatarKey;
  /** 공개 프로필을 허용한 작성자만 값이 있습니다(없으면 프로필 링크 없음). */
  author_username: string | null;
  author_collected: number | null;
  is_mine: boolean;
}

export interface Paged<T> {
  items: T[];
  total: number;
}

export interface PublicProfile {
  id: string;
  username: string;
  display_name: string;
  avatar_key: AvatarKey;
  bio: string | null;
  is_public: boolean;
  is_me: boolean;
  moderation_status: 'active' | 'hidden';
  show_visited_places: boolean;
  show_place_visit_count: boolean;
  show_ratings: boolean;
  show_reviews: boolean;
  show_public_floorplans: boolean;
  total_visits: number | null;
  collected_count: number | null;
  review_count: number | null;
  plan_count: number | null;
}

export interface ProfilePlace {
  sauna_id: string;
  name: string;
  category: Category;
  region: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  visit_count: number | null;
  rating: number | null;
}

export interface ProfileReview {
  id: string;
  sauna_id: string;
  sauna_name: string;
  category: Category;
  region: string | null;
  rating: number | null;
  content: string;
  created_at: string;
  updated_at: string;
}

export interface ProfilePlan {
  id: string;
  sauna_id: string;
  sauna_name: string;
  category: Category;
  title: string;
  floor: string;
  zone: string;
  public_canvas_data: PlanData;
  published_at: string;
  created_at: string;
  like_count: number;
}

export interface ProfileSearchRow {
  id: string;
  username: string;
  display_name: string;
  avatar_key: AvatarKey;
  bio: string | null;
  collected_count: number | null;
  review_count: number | null;
}

export type SaunaOrder = 'name' | 'recent' | 'rating' | 'reviews';

// ── 탕방(발견) ────────────────────────────────────────────────────────────
/** 방문 기반 지표는 집계 동의자 기준·최소 인원 이상일 때만 값이 있습니다. */
export type DiscoverMetric = 'visitors' | 'visits' | 'revisit' | 'rating' | 'ratings' | 'reviews';
export type DiscoverPeriod = '7d' | '30d' | 'all';
export const VISIT_METRICS: DiscoverMetric[] = ['visitors', 'visits', 'revisit'];
/** 서버 discovery_settings 기본값과 같은 값(로컬 모드에서 사용). 서버 값은 관리자만 더 엄격하게 조정합니다. */
export const DISCOVERY_MIN = { visitors: 5, ratings: 3 } as const;

export interface DiscoverSauna {
  sauna_id: string;
  name: string;
  category: Category;
  region: string | null;
  address: string | null;
  created_at: string;
  recent_visitors: number | null;
  visit_count: number | null;
  revisit_rate: number | null;
  avg_rating: number | null;
  rating_count: number;
  review_count: number;
}
export interface DiscoverSaunaQuery {
  metric: DiscoverMetric;
  period: DiscoverPeriod;
  region?: string | null;
  category?: Category | null;
  offset?: number;
  limit?: number;
}

export interface DiscoverReview extends PublicReview {
  sauna_id: string;
  sauna_name: string;
  sauna_category: Category;
  sauna_region: string | null;
  sauna_address: string | null;
}
export interface PublicReviewQuery {
  saunaId?: string | null;
  region?: string | null;
  category?: Category | null;
  sort: ReviewSort;
  offset?: number;
  limit?: number;
}
