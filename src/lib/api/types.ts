import type {
  FloorPlan,
  ImportPayloadPlace,
  ImportResult,
  Profile,
  Publication,
  Report,
  ReportReason,
  ReportTarget,
  Review,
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

export interface SaunaQuery {
  order?: "recent";
  query?: string;
  category?: Category | null;
  limit?: number;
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

export type PlacePatch = Partial<Pick<UserPlace, 'custom_name' | 'custom_category' | 'custom_region' | 'is_favorite' | 'personal_note' | 'rating'>>;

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
  getMyProfile(): Promise<Profile | null>;
  updateDisplayName(name: string): Promise<void>;
  deleteAccount(): Promise<void>;

  // public directory
  listSaunas(q: SaunaQuery): Promise<SaunaDirectoryRow[]>;
  getSauna(id: string): Promise<SaunaDirectoryRow | null>;
  findSaunaCandidates(name: string, lat?: number | null, lng?: number | null, externalId?: string | null, address?: CandidateAddress): Promise<SaunaCandidate[]>;
  createSauna(input: SaunaInput): Promise<Sauna>;
  updateSauna(id: string, patch: Partial<SaunaInput> & { operating_status?: Sauna['operating_status'] }): Promise<void>;

  // public plans
  listPublications(saunaId: string, sort: PublicationSort): Promise<Publication[]>;
  listRecentPublications(limit: number): Promise<Publication[]>;
  getPublication(id: string): Promise<Publication | null>;
  myLikedPublicationIds(ids: string[]): Promise<Set<string>>;
  setLike(publicationId: string, liked: boolean): Promise<void>;
  clonePublication(id: string): Promise<string>;

  // reviews / reports / suggestions
  listReviews(saunaId: string): Promise<Review[]>;
  upsertReview(saunaId: string, rating: number, content: string | null): Promise<void>;
  deleteReview(id: string): Promise<void>;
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
  resolveSuggestion(id: string, accept: boolean): Promise<void>;
}

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly code: 'auth' | 'forbidden' | 'not_found' | 'conflict' | 'validation' | 'network' | 'unknown' = 'unknown',
  ) {
    super(message);
  }
}
