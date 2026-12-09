import type { PlanData } from './floorplan/types';
import type { PlaceDirectoryExtras, PlaceInfoColumns } from './placeInfo';

export const CATEGORIES = [
  'bathhouse',
  'sauna',
  'jjimjilbang',
  'hot_spring',
  'private_sauna',
  'hanjeungmak',
  'other',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABEL: Record<Category, string> = {
  bathhouse: '목욕탕',
  sauna: '사우나',
  jjimjilbang: '찜질방',
  hot_spring: '온천',
  private_sauna: '프라이빗 사우나',
  hanjeungmak: '한증막',
  other: '기타',
};

export type OperatingStatus = 'operating' | 'temporarily_closed' | 'closed' | 'relocated' | 'renamed' | 'unknown';
export const OPERATING_LABEL: Record<OperatingStatus, string> = {
  operating: '영업 중',
  temporarily_closed: '임시 휴업',
  closed: '폐업',
  relocated: '이전',
  renamed: '상호 변경',
  unknown: '확인 필요',
};

/** 공통 장소. category는 대표 유형(공용 에셋·대표 성격 표시용)이며 검색 필터는 PlaceInfoColumns의 상태를 씁니다. */
export interface Sauna extends PlaceInfoColumns {
  id: string;
  name: string;
  normalized_name: string;
  category: Category;
  address: string | null;
  region: string | null;
  latitude: number | null;
  longitude: number | null;
  external_place_id: string | null;
  external_place_url: string | null;
  phone: string | null;
  website: string | null;
  opening_hours: string | null;
  admission_fee: string | null;
  location_status: 'confirmed' | 'unverified';
  operating_status: OperatingStatus;
  moved_to_sauna_id: string | null;
  visibility: 'public' | 'hidden';
  last_verified_at: string | null;
  /** 지번주소 (address는 도로명주소 우선) */
  parcel_address: string | null;
  /** 상세 주소(층·호) */
  detail_address: string | null;
  location_source: LocationSource | null;
  /** 좌표 확정 시각(서버 기록) */
  location_verified_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type LocationSource = 'address_api' | 'map_pick' | 'legacy';

export interface SaunaDirectoryRow extends Sauna, PlaceDirectoryExtras {
  public_plan_count: number;
  review_count: number;
  avg_rating: number | null;
  /** 공개 한줄평 수 */
  public_review_count?: number;
}

export interface UserPlace {
  rating?: number | null;
  hidden_from_profile?: boolean;
  id: string;
  user_id: string;
  sauna_id: string | null;
  custom_name: string | null;
  custom_category: Category | null;
  custom_region: string | null;
  is_favorite: boolean;
  personal_note: string | null;
  created_at: string;
  updated_at: string;
  sauna?: Sauna | null;
}

export interface Visit {
  id: string;
  user_id: string;
  user_place_id: string;
  sauna_id: string | null;
  visit_date: string; // YYYY-MM-DD
  visit_time: string | null;
  status: 'completed';
  rating: number | null;
  amount: number | null;
  companion: 'alone' | 'together' | null;
  memo: string | null;
  import_reference: string | null;
  created_at: string;
  updated_at: string;
}

export type VisitInput = Pick<Visit, 'user_place_id' | 'visit_date'> &
  Partial<Pick<Visit, 'visit_time' | 'rating' | 'amount' | 'companion' | 'memo'>>;

export interface Wishlist {
  id: string;
  user_id: string;
  user_place_id: string;
  sauna_id: string | null;
  planned_date: string | null;
  priority: 1 | 2 | 3;
  purpose: string | null;
  memo: string | null;
  status: 'planned' | 'completed' | 'cancelled';
  completed_visit_id: string | null;
  import_reference: string | null;
  created_at: string;
  updated_at: string;
}

export type WishlistInput = Pick<Wishlist, 'user_place_id'> &
  Partial<Pick<Wishlist, 'planned_date' | 'priority' | 'purpose' | 'memo'>>;

export interface FloorPlan {
  id: string;
  user_id: string;
  user_place_id: string;
  sauna_id: string | null;
  title: string;
  floor: string;
  zone: string;
  sort_order: number;
  canvas_data: PlanData;
  description: string | null;
  source_publication_id: string | null;
  source_author_name: string | null;
  /** 이 작업본이 바탕으로 삼은 공동 도면과 그 판 번호(공동 도면에서 가져왔거나 올린 적이 있을 때) */
  shared_plan_id?: string | null;
  shared_base_version?: number | null;
  created_at: string;
  updated_at: string;
}

export interface Publication {
  id: string;
  floor_plan_id: string | null;
  sauna_id: string;
  author_id: string;
  title: string;
  floor: string;
  zone: string;
  public_canvas_data: PlanData;
  public_description: string | null;
  source_publication_id: string | null;
  source_author_name: string | null;
  published_at: string;
  last_verified_at: string | null;
  status: 'published' | 'unpublished' | 'hidden';
  version: number;
  like_count: number;
  created_at: string;
  updated_at: string;
  author?: { display_name: string } | null;
  sauna?: Pick<Sauna, 'id' | 'name' | 'address' | 'category'> | null;
}

export interface Review {
  id: string;
  sauna_id: string;
  user_id: string;
  rating: number;
  content: string | null;
  status: 'published' | 'hidden';
  created_at: string;
  updated_at: string;
  author?: { display_name: string } | null;
}

export type ReportTarget = 'publication' | 'review' | 'sauna' | 'profile';
export const REPORT_REASONS = {
  abuse: '욕설·비방',
  inaccurate: '허위·실제와 다른 정보',
  privacy: '개인정보 노출',
  security: '보안 관련 세부 정보 포함',
  inappropriate: '부적절한 콘텐츠',
  spam: '광고·홍보',
  closed: '폐업·이전',
  duplicate: '중복 등록',
  other: '기타',
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;

export interface Report {
  id: string;
  reporter_id: string;
  target_type: ReportTarget;
  target_id: string;
  reason: ReportReason;
  detail: string | null;
  status: 'open' | 'resolved' | 'dismissed';
  resolution: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface Suggestion {
  id: string;
  sauna_id: string;
  user_id: string;
  changes: Partial<Record<SuggestionField, string>>;
  note: string | null;
  status: 'open' | 'accepted' | 'rejected';
  created_at: string;
  sauna?: Pick<Sauna, 'id' | 'name'> | null;
}

export const SUGGESTION_FIELDS = {
  name: '이름',
  address: '주소',
  phone: '전화번호',
  website: '홈페이지',
  opening_hours: '영업시간',
  admission_fee: '입장료',
  operating_status: '영업 상태',
} as const;
export type SuggestionField = keyof typeof SUGGESTION_FIELDS;

export interface Profile {
  id: string;
  display_name: string;
}

export interface SaunaInput {
  name: string;
  category: Category;
  address?: string | null;
  region?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  external_place_id?: string | null;
  external_place_url?: string | null;
  phone?: string | null;
  website?: string | null;
  opening_hours?: string | null;
  admission_fee?: string | null;
  last_verified_at?: string | null;
  parcel_address?: string | null;
  detail_address?: string | null;
  location_source?: LocationSource | null;
}

export interface SaunaCandidate {
  id: string;
  name: string;
  address: string | null;
  category: Category;
  latitude: number | null;
  longitude: number | null;
  external_place_id: string | null;
  operating_status: OperatingStatus;
  distance_m: number | null;
  match_reason: 'external_id' | 'same_address' | 'same_name' | 'nearby' | 'similar_name';
}

export interface ImportPayloadPlace {
  name: string;
  user_place_id?: string | null;
  category?: Category | null;
  visits: { date: string; ref: string; rating?: number; amount?: number; memo?: string }[];
  planned: { date: string; ref: string }[];
}

export interface ImportResult {
  status: 'imported' | 'already_imported';
  batch_id: string;
  visits?: number;
  planned?: number;
  places?: number;
  skipped?: number;
}
