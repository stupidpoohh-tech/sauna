import type {
  FloorPlan,
  ImportPayloadPlace,
  ImportResult,
  Publication,
  Report,
  ReportReason,
  ReportTarget,
  Sauna,
  SaunaCandidate,
  SaunaDirectoryRow,
  SaunaInput,
  Suggestion,
  SuggestionField,
  UserPlace,
  Visit,
  VisitInput,
  Wishlist,
  WishlistInput,
  Category,
} from '../types';
import type { PlanData } from '../floorplan/types';
import type { AnalyticsEventInput, AnalyticsReport, FeedbackCategory, FeedbackRow, FeedbackStatus } from '../analytics/types';
import type { RecentSharedPlan, SharedPlan, SharedPlanRevision, UploadSharedResult } from '../sharedPlans';
import type { AmenityKey, FeatureKey, PlaceInfo, PlaceInfoPayload, PlaceRevision, PriceBand, SaveResult } from '../placeInfo';
import type { DiscoverMetric, DiscoverReview, DiscoverSauna, DiscoverSaunaQuery, PublicReviewQuery, MyProfile, MyReview, Paged, PrivacySettings, ProfilePatch, ProfilePlace, ProfilePlan, ProfileReview, ProfileSearchRow, PublicProfile, PublicReview, ReviewInput, ReviewSort, SaunaOrder } from '../social';

export interface SessionUser {
  id: string;
  email: string | null;
}

export interface MyData {
  places: UserPlace[];
  visits: Visit[];
  wishlists: Wishlist[];
  plans: FloorPlan[];
}

export type SaunaListOrder = SaunaOrder | 'price_asc' | 'price_desc';
export interface SaunaQuery {
  order?: SaunaListOrder;
  query?: string;
  /** 대표 유형(이전 호환용). 전국한탕 필터에서는 쓰지 않습니다. */
  category?: Category | null;
  /** 핵심 시설 속성: 모두 '있음'인 장소(AND) */
  features?: FeatureKey[];
  /** 편의시설: 모두 '있음'인 장소(AND) */
  amenities?: AmenityKey[];
  /** 기본 목욕료 가격대(OR). 1인 대표 요금이 확인된 장소만 */
  priceBands?: PriceBand[];
  /** 등록된 운영시간상 현재 영업 중(판단 불가는 제외) */
  openNow?: boolean;
  is24h?: boolean;
  /** 예약제(예약 필수) */
  reservation?: boolean;
  limit?: number;
  /** 관리자 목록: 숨긴 장소도 포함(권한은 서버 RLS가 정함) */
  includeHidden?: boolean;
}

/** 중복 확인용 주소(도로명·지번) */
export interface CandidateAddress {
  road?: string | null;
  parcel?: string | null;
}

export type PublicationSort = 'latest' | 'helpful' | 'verified';

export interface PlanInput {
  user_place_id: string;
  title?: string;
  floor?: string;
  zone?: string;
  sort_order?: number;
  canvas_data?: PlanData;
  description?: string | null;
}

export type PlacePatch = Partial<Pick<UserPlace, 'custom_name' | 'custom_category' | 'custom_region' | 'is_favorite' | 'personal_note' | 'rating' | 'hidden_from_profile'>>;

export interface AtlasApi {
  readonly mode: 'supabase' | 'local';

  // auth
  getUser(): Promise<SessionUser | null>;
  /** 같은 출처 서버 함수(주소 API) 호출용 로그인 토큰. 로컬 모드는 null. */
  getAccessToken(): Promise<string | null>;
  onAuthChange(cb: (user: SessionUser | null) => void): () => void;
  signUp(email: string, password: string, displayName: string): Promise<{ needsConfirmation: boolean }>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  getMyProfile(): Promise<MyProfile | null>;
  updateDisplayName(name: string): Promise<void>;
  updateMyProfile(patch: ProfilePatch): Promise<void>;
  getPrivacy(): Promise<PrivacySettings>;
  updatePrivacy(patch: Partial<PrivacySettings>): Promise<void>;
  deleteAccount(): Promise<void>;

  // public directory
  listSaunas(q: SaunaQuery): Promise<SaunaDirectoryRow[]>;
  getSauna(id: string): Promise<SaunaDirectoryRow | null>;
  findSaunaCandidates(name: string, lat?: number | null, lng?: number | null, externalId?: string | null, address?: CandidateAddress): Promise<SaunaCandidate[]>;
  createSauna(input: SaunaInput): Promise<Sauna>;
  updateSauna(id: string, patch: Partial<SaunaInput> & { operating_status?: Sauna['operating_status'] }): Promise<void>;
  /** 공개 장소의 운영시간·요금·메뉴 */
  getPlaceInfo(saunaId: string): Promise<PlaceInfo>;
  /** 로그인 사용자: 장소 정보 저장(바로 반영, 저장 전후 상태를 변경 기록으로 남김). 이름·주소·위치·숨긴 장소는 관리자만. */
  savePlaceInfo(saunaId: string, payload: PlaceInfoPayload): Promise<SaveResult>;
  /** 관리자: 장소 정보 변경 기록(최신순) */
  listPlaceRevisions(saunaId: string): Promise<PlaceRevision[]>;
  /** 관리자: 선택한 변경 직전 상태로 되돌리기(이후 변경도 함께 되돌아감). 되돌리기도 기록됨 */
  revertPlaceRevision(revisionId: string): Promise<{ revision_id: string; later_changes_undone: number }>;

  // 공동 도면(사우나·층별 1개, 바로 반영 + 기록, 관리자 되돌리기)
  listSharedPlans(saunaId: string): Promise<SharedPlan[]>;
  listRecentSharedPlans(limit: number): Promise<RecentSharedPlan[]>;
  /** 공동 도면을 내 작업본으로 가져와 작업본 id를 돌려줍니다. refresh면 연결된 작업본을 최신본으로 덮어씁니다. */
  checkoutSharedPlan(sharedPlanId: string, refresh?: boolean): Promise<string>;
  /** 내 작업본을 그 층의 공동 도면으로 올립니다. 그 사이 다른 사람이 먼저 올렸으면 ApiError('conflict'); force면 덮어씁니다. */
  uploadSharedPlan(planId: string, force?: boolean): Promise<UploadSharedResult>;
  /** 관리자 */
  listSharedPlanRevisions(sharedPlanId: string): Promise<SharedPlanRevision[]>;
  revertSharedPlanRevision(revisionId: string): Promise<{ revision_id: string; version: number; later_changes_undone: number }>;

  // public plans (이전 공개 스냅숏 · 기존 링크 호환용)
  listPublications(saunaId: string, sort: PublicationSort): Promise<Publication[]>;
  listRecentPublications(limit: number): Promise<Publication[]>;
  getPublication(id: string): Promise<Publication | null>;
  myLikedPublicationIds(ids: string[]): Promise<Set<string>>;
  setLike(publicationId: string, liked: boolean): Promise<void>;
  clonePublication(id: string): Promise<string>;

  // reviews / reports / suggestions
  /** 공개 평가 목록(서버가 공개 설정·완료 방문·운영 상태를 검사). */
  listSaunaReviews(saunaId: string, sort: ReviewSort, offset: number, limit?: number): Promise<Paged<PublicReview>>;
  // 탕방: 장소 단위 공개 집계(방문 기반 값은 집계 동의자·최소 인원 조건을 서버가 적용)
  discoverSaunas(q: DiscoverSaunaQuery): Promise<Paged<DiscoverSauna>>;
  discoverMetrics(): Promise<Record<DiscoverMetric, boolean>>;
  listPublicReviews(q: PublicReviewQuery): Promise<Paged<DiscoverReview>>;
  getMyReview(saunaId: string): Promise<MyReview | null>;
  listMyReviews(): Promise<MyReview[]>;
  /** 장소별 평가 1건을 만들거나 고칩니다. 평점은 개인 장소 평점(updatePlace rating)을 따릅니다. */
  saveMyReview(saunaId: string, input: ReviewInput): Promise<MyReview>;
  deleteReview(id: string): Promise<void>;

  // public profiles
  getPublicProfile(username: string, preview?: boolean): Promise<PublicProfile | null>;
  listProfilePlaces(username: string, preview?: boolean): Promise<ProfilePlace[]>;
  listProfileReviews(username: string, offset: number, preview?: boolean): Promise<Paged<ProfileReview>>;
  listProfilePlans(username: string, preview?: boolean): Promise<ProfilePlan[]>;
  searchProfiles(query: string, offset: number): Promise<Paged<ProfileSearchRow>>;
  report(target: ReportTarget, targetId: string, reason: ReportReason, detail: string | null): Promise<void>;
  suggest(saunaId: string, changes: Partial<Record<SuggestionField, string>>, note: string | null): Promise<void>;

  // personal
  getMyData(): Promise<MyData>;
  createPlace(input: { sauna_id?: string | null; custom_name?: string | null; custom_category?: Category | null }): Promise<UserPlace>;
  ensurePlaceForSauna(saunaId: string): Promise<UserPlace>;
  updatePlace(id: string, patch: PlacePatch): Promise<void>;
  deletePlace(id: string): Promise<void>;
  linkPlaceToSauna(placeId: string, saunaId: string): Promise<string>;

  createVisit(input: VisitInput): Promise<Visit>;
  updateVisit(id: string, patch: Partial<VisitInput>): Promise<void>;
  deleteVisit(id: string): Promise<void>;

  createWishlist(input: WishlistInput): Promise<Wishlist>;
  updateWishlist(id: string, patch: Partial<WishlistInput> & { status?: Wishlist['status'] }): Promise<void>;
  deleteWishlist(id: string): Promise<void>;
  completeWishlist(id: string, visitDate: string): Promise<string>;

  getPlan(id: string): Promise<FloorPlan | null>;
  createPlan(input: PlanInput): Promise<FloorPlan>;
  updatePlan(id: string, patch: Partial<Omit<PlanInput, 'user_place_id'>>): Promise<{ updated_at: string }>;
  deletePlan(id: string): Promise<void>;

  myPublications(): Promise<Publication[]>;
  publishPlan(planId: string, title: string, description: string | null, lastVerifiedAt: string | null): Promise<string>;
  unpublish(publicationId: string): Promise<void>;

  importRecords(sourceHash: string, places: ImportPayloadPlace[]): Promise<ImportResult>;

  // admin
  isAdmin(): Promise<boolean>;
  listReports(status: 'open' | 'all'): Promise<Report[]>;
  resolveReport(id: string, action: 'hide_target' | 'restore_target' | 'dismiss', note?: string): Promise<void>;
  listSuggestions(): Promise<Suggestion[]>;
  adminReportTarget(type: 'profile' | 'review', id: string): Promise<Record<string, unknown> | null>;
  resolveSuggestion(id: string, accept: boolean): Promise<void>;

  // 관리자: 장소 숨기기·다시 공개·완전 삭제
  /** 삭제하면 함께 지워지는 것과 남는 것의 건수 */
  adminSaunaImpact(saunaId: string): Promise<SaunaImpact>;
  adminSetSaunaVisibility(saunaId: string, visibility: 'public' | 'hidden'): Promise<void>;
  /** 되돌릴 수 없음. confirmName은 장소 이름과 같아야 합니다. */
  adminDeleteSauna(saunaId: string, confirmName: string): Promise<SaunaImpact>;

  // 사용 분석·개발자에게 하고 싶은 말
  /** 분석 이벤트 묶음 전송. 실패해도 호출한 쪽에 영향을 주지 않도록 수집기가 오류를 삼킵니다. */
  trackEvents(batch: AnalyticsEventInput[], opts: { keepalive: boolean }): Promise<void>;
  /** 관리자: 기간 집계(한국 시간 날짜, 양 끝 포함) */
  analyticsReport(from: string, to: string): Promise<AnalyticsReport>;
  /** 로그인 사용자: 개발자에게 하고 싶은 말 보내기(하루 5건) */
  sendFeedback(category: FeedbackCategory, message: string): Promise<void>;
  /** 관리자: 받은 글 목록(최신순) */
  listFeedback(status: FeedbackStatus | null): Promise<FeedbackRow[]>;
  setFeedbackStatus(id: string, status: FeedbackStatus): Promise<void>;
}

export interface SaunaImpact {
  /** 함께 지워짐 */
  reviews: number;
  publications: number;
  shared_plans: number;
  shared_revisions: number;
  info_revisions: number;
  suggestions: number;
  /** 남고 장소 연결만 끊김 */
  users: number;
  visits: number;
  wishlists: number;
  floor_plans: number;
  moved_from: number;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code: 'auth' | 'forbidden' | 'not_found' | 'conflict' | 'validation' | 'network' | 'unknown' = 'unknown',
    /** 서버 원문(오류 코드·메시지). 화면에 작게 표시해 원인 확인에 씁니다. 비밀 값은 담기지 않습니다. */
    public readonly detail?: string,
  ) {
    super(message);
  }
}
