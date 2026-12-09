/**
 * Browser-only backend ("로컬 체험 모드").
 *
 * Used when Supabase is not configured, so the app can be tried — and end-to-end tested —
 * without any external service. It mirrors the server rules (sanitized public snapshots,
 * idempotent import, wishlist completion, duplicate checks) but data lives only in this
 * browser's localStorage and is never shared with other users. The UI labels this mode clearly.
 */
import { insideKorea, normalizeAddress, normalizeName, provinceOf, regionFromAddress } from '../domain/normalize';
import { todayLocal } from '../domain/dates';
import { normalizePlan, sanitizeForPublic } from '../floorplan/migrate';
import { emptyPlan } from '../floorplan/types';
import type {
  FloorPlan,
  ImportResult,
  Publication,
  Report,
  Sauna,
  SaunaCandidate,
  SaunaDirectoryRow,
  Suggestion,
  UserPlace,
  Visit,
  Wishlist,
} from '../types';
import { DEFAULT_PRIVACY, DISCOVERY_MIN, REVIEW_MAX, type DiscoverMetric, type DiscoverReview, type DiscoverSauna, type DiscoverSaunaQuery, type PublicReviewQuery, type PublicReview, type AvatarKey, type MyProfile, type MyReview, type PrivacySettings, type ProfilePatch, type ProfilePlace, type ProfilePlan, type ProfileReview, type PublicProfile, type ReviewInput, type ReviewSort, USERNAME_RE } from '../social';
import { UNKNOWN_INFO, bathPriceOf, is24h, mergeMenus, mergePrices, openAt, priceBandOf, validatePayload, type PlaceInfo, type PlaceInfoPayload, type PlaceRevision, type PlaceSnapshot, type SaveResult, type StatusKey } from '../placeInfo';
import { computeReport, type StoredEvent } from '../analytics/report';
import { ROUTE_LABEL } from '../analytics/route';
import { EVENT_NAMES, type AnalyticsEventInput, type FeedbackCategory, type FeedbackRow, type FeedbackStatus } from '../analytics/types';
import { ApiError, type AtlasApi, type CandidateAddress, type MyData, type SaunaImpact, type SessionUser } from './types';
import { compareFloors, type SharedPlan, type SharedPlanRevision, type UploadSharedResult } from '../sharedPlans';
import type { PlanData } from '../floorplan/types';

const KEY = 'sauna-atlas:local:v1';
const FAIL_KEY = 'sauna-atlas:local:fail-writes'; // test hook: simulate failing writes
/** 로컬 체험 모드의 분석 이벤트(이 브라우저에만 저장, 최근 5000건) */
export const LOCAL_ANALYTICS_KEY = 'sauna-atlas:local:analytics';
const LOCAL_USER: SessionUser = { id: '00000000-0000-4000-8000-000000000001', email: null };

interface Like {
  id: string;
  publication_id: string;
  user_id: string;
  created_at: string;
}
interface Batch {
  id: string;
  user_id: string;
  source_hash: string;
  created_at: string;
}

interface LocalReview {
  id: string;
  sauna_id: string;
  user_id: string;
  content: string | null;
  is_rating_public: boolean;
  is_review_public: boolean;
  status: 'published' | 'hidden';
  created_at: string;
  updated_at: string;
}

interface Db {
  profile: { id: string; display_name: string; username?: string | null; avatar_key?: AvatarKey; bio?: string | null; moderation_status?: 'active' | 'hidden' };
  privacy: PrivacySettings;
  /** 방문 통계 집계 동의 시각(서버의 visit_stats_since와 같은 규칙) */
  statsSince?: string | null;
  saunas: Sauna[];
  places: Omit<UserPlace, 'sauna'>[];
  visits: Visit[];
  wishlists: Wishlist[];
  plans: FloorPlan[];
  publications: Omit<Publication, 'author' | 'sauna'>[];
  likes: Like[];
  reviews: LocalReview[];
  reports: Report[];
  suggestions: Suggestion[];
  batches: Batch[];
  /** 장소별 운영시간·요금·메뉴(서버의 sauna_hours·sauna_prices·sauna_menus) */
  info?: Record<string, PlaceInfo>;
  /** 장소 정보 변경 기록(서버 place_info_revisions) */
  revisions?: (PlaceRevision & { sauna_id: string })[];
  /** 개발자에게 하고 싶은 말(서버 developer_feedback) */
  feedback?: (Omit<FeedbackRow, 'display_name'>)[];
  /** 공동 도면(서버 sauna_floor_plans)과 그 기록 */
  sharedPlans?: Omit<SharedPlan, 'created_by_name' | 'updated_by_name'>[];
  sharedRevisions?: (Omit<SharedPlanRevision, 'editor_name' | 'editor_username'> & { plan_id: string; before_canvas: PlanData | null; after_canvas: PlanData })[];
}

/** 서버 place_info_snapshot의 columns와 같은 열 */
const SNAPSHOT_COLUMNS = ['women_only', 'is_private', 'outdoor_bath', 'fire_kiln', 'restaurant', 'snack_bar', 'lounge', 'sleeping_room', 'parking', 'body_scrub', 'massage', 'instagram_url', 'reservation_policy', 'information_notes', 'information_source', 'hours_notes', 'closure_rules', 'phone', 'website', 'opening_hours', 'admission_fee', 'operating_status', 'last_verified_at', 'name', 'address', 'parcel_address', 'detail_address', 'region', 'latitude', 'longitude', 'location_status', 'location_source'] as const;

const now = () => new Date().toISOString();
const uuid = () =>
  typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));

function emptyDb(): Db {
  return {
    profile: { id: LOCAL_USER.id, display_name: '로컬 사용자' },
    privacy: { ...DEFAULT_PRIVACY },
    statsSince: now(),
    saunas: [],
    places: [],
    visits: [],
    wishlists: [],
    plans: [],
    publications: [],
    likes: [],
    reviews: [],
    reports: [],
    suggestions: [],
    batches: [],
  };
}

function clone<T>(v: T): T {
  return v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T);
}

function distanceM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  return 111320 * Math.sqrt((aLat - bLat) ** 2 + ((aLng - bLng) * Math.cos((aLat * Math.PI) / 180)) ** 2);
}

/** DB 제약(saunas_latlng_pair, saunas_location_in_korea)과 같은 검사. */
function checkLocation(lat: number | null | undefined, lng: number | null | undefined) {
  if ((lat == null) !== (lng == null)) throw new ApiError('입력값을 확인해 주세요.', 'validation');
  if (lat != null && !insideKorea(lat, lng)) throw new ApiError('좌표가 대한민국 범위를 벗어났습니다. 지도에서 위치를 다시 확인해 주세요.', 'validation');
}

export class LocalApi implements AtlasApi {
  readonly mode = 'local' as const;
  private listeners = new Set<(u: SessionUser | null) => void>();

  private read(): Db {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return emptyDb();
      const db = { ...emptyDb(), ...(JSON.parse(raw) as Partial<Db>) };
      // 이전 버전에서 저장한 장소는 새 정보 열이 없으므로 미확인으로 채웁니다(서버 마이그레이션 기본값과 같음).
      db.saunas = db.saunas.map((x) => ({ ...UNKNOWN_INFO, ...x }));
      // 공동 도면 도입 전 데이터: 사우나·층별 최근 공개본을 공동 도면 1판으로(서버 마이그레이션 5절과 같은 규칙)
      if (!db.sharedPlans) {
        db.sharedPlans = [];
        db.sharedRevisions = [];
        const latest = new Map<string, Db['publications'][number]>();
        for (const p of db.publications.filter((x) => x.status === 'published' && x.public_canvas_data.objects.length > 0)) {
          const k = `${p.sauna_id}|${p.floor.trim()}`;
          if (!latest.has(k) || latest.get(k)!.published_at < p.published_at) latest.set(k, p);
        }
        for (const p of latest.values()) {
          const sp = { id: uuid(), sauna_id: p.sauna_id, floor: p.floor.trim(), title: p.title.slice(0, 80), canvas_data: p.public_canvas_data, version: 1, created_at: p.published_at, updated_at: p.published_at };
          db.sharedPlans.push(sp);
          db.sharedRevisions.push({ id: uuid(), plan_id: sp.id, version: 1, kind: 'import', editor_id: p.author_id, editor_is_admin: false, object_count: sp.canvas_data.objects.length, before_title: null, before_canvas: null, after_title: sp.title, after_canvas: sp.canvas_data, reverts_revision_id: null, reverted_at: null, created_at: p.published_at });
          const own = db.plans.find((x) => x.id === p.floor_plan_id);
          if (own && !own.shared_plan_id) Object.assign(own, { shared_plan_id: sp.id, shared_base_version: 1 });
        }
        try {
          localStorage.setItem(KEY, JSON.stringify(db));
        } catch {
          /* 저장 공간 부족: 다음 쓰기에서 다시 시도 */
        }
      }
      return db;
    } catch {
      return emptyDb();
    }
  }

  private async write<T>(fn: (db: Db) => T): Promise<T> {
    await Promise.resolve();
    if (localStorage.getItem(FAIL_KEY) === '1') throw new ApiError('네트워크에 연결할 수 없습니다.', 'network');
    const db = this.read();
    const result = fn(db);
    try {
      localStorage.setItem(KEY, JSON.stringify(db));
    } catch {
      throw new ApiError('브라우저 저장 공간이 부족합니다.', 'unknown');
    }
    return clone(result);
  }

  private async query<T>(fn: (db: Db) => T): Promise<T> {
    await Promise.resolve();
    return clone(fn(this.read()));
  }

  // ── auth (local mode = one implicit user) ─────────────────────────────────
  async getUser() {
    return LOCAL_USER;
  }
  async getAccessToken() {
    return null;
  }
  onAuthChange(cb: (u: SessionUser | null) => void) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }
  async signUp(): Promise<{ needsConfirmation: boolean }> {
    throw new ApiError('로컬 체험 모드에서는 회원가입이 필요하지 않습니다.', 'validation');
  }
  async signIn() {
    throw new ApiError('로컬 체험 모드에서는 로그인이 필요하지 않습니다.', 'validation');
  }
  async signOut() {}
  private me(db: Db): MyProfile {
    const p = db.profile;
    return { id: p.id, display_name: p.display_name, username: p.username ?? null, avatar_key: p.avatar_key ?? 'mascot', bio: p.bio ?? null, moderation_status: p.moderation_status ?? 'active' };
  }
  async getMyProfile() {
    return this.query((db) => this.me(db));
  }
  async updateDisplayName(name: string) {
    await this.updateMyProfile({ display_name: name });
  }
  async updateMyProfile(patch: ProfilePatch) {
    await this.write((db) => {
      if (patch.display_name !== undefined) {
        const n = patch.display_name.trim().slice(0, 30);
        if (!n) throw new ApiError('입력값을 확인해 주세요.', 'validation');
        db.profile.display_name = n;
      }
      if (patch.username !== undefined) {
        if (patch.username !== null && !USERNAME_RE.test(patch.username)) throw new ApiError('아이디는 영문 소문자·숫자·밑줄(_) 3~20자로 정해 주세요.', 'validation');
        db.profile.username = patch.username;
      }
      if (patch.avatar_key !== undefined) db.profile.avatar_key = patch.avatar_key;
      if (patch.bio !== undefined) {
        if (patch.bio && patch.bio.length > 80) throw new ApiError('자기소개는 80자 이내로 작성해 주세요.', 'validation');
        db.profile.bio = patch.bio?.trim() || null;
      }
    });
  }
  async getPrivacy() {
    return this.query((db) => ({ ...DEFAULT_PRIVACY, ...db.privacy }));
  }
  async updatePrivacy(patch: Partial<PrivacySettings>) {
    await this.write((db) => {
      const prev = { ...DEFAULT_PRIVACY, ...db.privacy };
      const next = { ...prev, ...patch };
      // 서버 트리거와 같은 규칙: 동의 시각은 저장소가 기록, 철회하면 시각과 '이전 기록 포함'을 지움
      if (next.share_visit_stats && !prev.share_visit_stats) db.statsSince = now();
      if (!next.share_visit_stats) {
        db.statsSince = null;
        next.visit_stats_include_past = false;
      }
      // 서버 트리거(apply_review_public_settings)와 같은 규칙: 바꾼 공개 설정을 내 모든 평가에 적용, 켤 때는 방문이 확인된 평가만
      for (const [key, col] of [['review_rating_public', 'is_rating_public'], ['review_text_public', 'is_review_public']] as const) {
        if (next[key] === prev[key]) continue;
        for (const r of db.reviews) if (!next[key] || this.hasVisit(db, r.sauna_id)) r[col] = next[key];
      }
      db.privacy = next;
    });
  }
  async deleteAccount() {
    localStorage.removeItem(KEY);
  }

  // ── directory ─────────────────────────────────────────────────────────────
  private directoryRow(db: Db, s: Sauna): SaunaDirectoryRow {
    const pubs = db.publications.filter((p) => p.sauna_id === s.id && p.status === 'published');
    const visible = db.reviews.filter((r) => r.sauna_id === s.id && r.status === 'published' && this.hasVisit(db, s.id));
    const rated = visible.map(() => this.placeRating(db, s.id)).filter((x): x is number => x != null);
    const info = db.info?.[s.id] ?? { hours: [], prices: [], menus: [] };
    const rep = info.prices.find((p) => p.is_representative && (p.amount != null || p.min_amount != null)) ?? null;
    const bath = bathPriceOf(rep);
    return {
      ...UNKNOWN_INFO,
      ...s,
      rep_price_name: rep?.name ?? null,
      rep_price_amount: rep?.amount ?? null,
      rep_price_min: rep?.min_amount ?? null,
      rep_price_max: rep?.max_amount ?? null,
      rep_price_unit: rep?.unit ?? null,
      rep_price_usage_time: rep?.usage_time ?? null,
      bath_price: bath,
      price_band: priceBandOf(bath),
      open_now: openAt(s.operating_status, s.closure_rules ?? [], info.hours),
      is_24h: is24h(info.hours),
      public_plan_count: pubs.length,
      review_count: rated.length,
      avg_rating: rated.length ? Math.round((rated.reduce((a, r) => a + r, 0) / rated.length) * 10) / 10 : null,
      public_review_count: visible.filter((r) => r.is_review_public && r.content).length,
    };
  }

  async listSaunas(q: Parameters<AtlasApi['listSaunas']>[0]) {
    return this.query((db) => {
      const text = q.query?.trim().toLowerCase();
      const norm = normalizeName(text);
      return db.saunas
        .filter((s) => q.includeHidden || s.visibility === 'public')
        .filter((s) => !q.category || s.category === q.category)
        .filter((s) => [...(q.features ?? []), ...(q.amenities ?? [])].every((k) => (s[k] ?? 'unknown') === 'yes'))
        .filter((s) => !q.reservation || s.reservation_policy === 'required')
        .filter((s) => !text || s.normalized_name.includes(norm) || (s.address ?? '').toLowerCase().includes(text) || (s.parcel_address ?? '').toLowerCase().includes(text) || (s.region ?? '').includes(text))
        .map((s) => this.directoryRow(db, s))
        .filter((s) => !q.priceBands?.length || (s.price_band != null && q.priceBands.includes(s.price_band)))
        .filter((s) => (!q.openNow || s.open_now === true) && (!q.is24h || s.is_24h))
        .sort((a, b) =>
          q.order === 'price_asc' || q.order === 'price_desc'
            ? (a.bath_price == null ? 1 : 0) - (b.bath_price == null ? 1 : 0) || (q.order === 'price_asc' ? 1 : -1) * ((a.bath_price ?? 0) - (b.bath_price ?? 0)) || a.name.localeCompare(b.name, 'ko')
            : q.order === 'recent'
            ? b.created_at.localeCompare(a.created_at)
            : q.order === 'rating'
              ? (b.avg_rating ?? -1) - (a.avg_rating ?? -1) || b.review_count - a.review_count || a.name.localeCompare(b.name, 'ko')
              : q.order === 'reviews'
                ? b.review_count - a.review_count || (b.public_review_count ?? 0) - (a.public_review_count ?? 0) || a.name.localeCompare(b.name, 'ko')
                : a.name.localeCompare(b.name, 'ko'),
        )
        .slice(0, q.limit ?? 500);
    });
  }

  async getSauna(id: string) {
    return this.query((db) => {
      const s = db.saunas.find((x) => x.id === id);
      return s ? this.directoryRow(db, s) : null;
    });
  }

  async findSaunaCandidates(name: string, lat?: number | null, lng?: number | null, externalId?: string | null, address?: CandidateAddress): Promise<SaunaCandidate[]> {
    return this.query((db) => {
      const n = normalizeName(name);
      const wanted = [address?.road, address?.parcel].map(normalizeAddress).filter(Boolean);
      const out: SaunaCandidate[] = [];
      for (const s of db.saunas.filter((x) => x.visibility === 'public')) {
        const dist = lat != null && lng != null && s.latitude != null && s.longitude != null ? distanceM(lat, lng, s.latitude, s.longitude) : null;
        let reason: SaunaCandidate['match_reason'] | null = null;
        const have = [s.address, s.parcel_address].map(normalizeAddress).filter(Boolean);
        if (externalId && s.external_place_id === externalId) reason = 'external_id';
        else if (wanted.some((w) => have.includes(w))) reason = 'same_address';
        else if (s.normalized_name === n) reason = 'same_name';
        else if (dist != null && dist < 150) reason = 'nearby';
        else if (n.length >= 2 && (s.normalized_name.includes(n) || n.includes(s.normalized_name))) reason = 'similar_name';
        if (reason)
          out.push({
            id: s.id,
            name: s.name,
            address: s.address,
            category: s.category,
            latitude: s.latitude,
            longitude: s.longitude,
            external_place_id: s.external_place_id,
            operating_status: s.operating_status,
            distance_m: dist,
            match_reason: reason,
          });
      }
      const rank = (c: SaunaCandidate) => (c.match_reason === 'external_id' ? 0 : c.match_reason === 'same_address' ? 1 : 2);
      return out.sort((a, b) => rank(a) - rank(b) || (a.distance_m ?? 1e9) - (b.distance_m ?? 1e9)).slice(0, 20);
    });
  }

  async createSauna(input: Parameters<AtlasApi['createSauna']>[0]) {
    return this.write((db) => {
      if (input.external_place_id && db.saunas.some((s) => s.external_place_id === input.external_place_id)) {
        throw new ApiError('이미 등록된 항목입니다.', 'conflict');
      }
      checkLocation(input.latitude, input.longitude);
      const hasLoc = input.latitude != null && input.longitude != null;
      const s: Sauna = {
        ...UNKNOWN_INFO,
        id: uuid(),
        name: input.name.trim(),
        normalized_name: normalizeName(input.name),
        category: input.category,
        address: input.address ?? null,
        region: input.region ?? regionFromAddress(input.address),
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        external_place_id: input.external_place_id ?? null,
        external_place_url: input.external_place_url ?? null,
        phone: input.phone ?? null,
        website: input.website ?? null,
        opening_hours: input.opening_hours ?? null,
        admission_fee: input.admission_fee ?? null,
        location_status: hasLoc ? 'confirmed' : 'unverified',
        operating_status: 'operating',
        moved_to_sauna_id: null,
        visibility: 'public',
        last_verified_at: input.last_verified_at ?? null,
        parcel_address: input.parcel_address ?? null,
        detail_address: input.detail_address ?? null,
        location_source: hasLoc ? (input.location_source ?? null) : null,
        location_verified_at: hasLoc ? now() : null,
        created_by: LOCAL_USER.id,
        created_at: now(),
        updated_at: now(),
      };
      db.saunas.push(s);
      return s;
    });
  }

  async getPlaceInfo(saunaId: string): Promise<PlaceInfo> {
    return this.query((db) => db.info?.[saunaId] ?? { hours: [], prices: [], menus: [] });
  }

  private snapshot(db: Db, saunaId: string): PlaceSnapshot {
    const s = db.saunas.find((x) => x.id === saunaId) as unknown as Record<string, unknown>;
    const info = db.info?.[saunaId] ?? { hours: [], prices: [], menus: [] };
    return clone({ columns: Object.fromEntries(SNAPSHOT_COLUMNS.map((k) => [k, s[k] ?? null])), hours: info.hours, prices: info.prices, menus: info.menus });
  }

  private restore(db: Db, saunaId: string, snap: PlaceSnapshot) {
    const s = db.saunas.find((x) => x.id === saunaId)!;
    Object.assign(s, clone(snap.columns), { updated_at: now() });
    s.normalized_name = normalizeName(s.name);
    (db.info ??= {})[saunaId] = clone({ hours: snap.hours, prices: snap.prices, menus: snap.menus });
  }

  private record(db: Db, saunaId: string, before: PlaceSnapshot, extra: Partial<PlaceRevision> = {}): string | null {
    const after = this.snapshot(db, saunaId);
    const sections = (['columns', 'hours', 'prices', 'menus'] as const).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    if (!sections.length && extra.kind !== 'revert') return null;
    const id = uuid();
    (db.revisions ??= []).unshift({ id, sauna_id: saunaId, kind: 'edit', created_at: now(), editor_id: LOCAL_USER.id, editor_name: db.profile.display_name, editor_username: db.profile.username ?? null, editor_is_admin: true, sections: [...sections], before, after, reverts_revision_id: null, reverted_at: null, ...extra });
    return id;
  }

  async listPlaceRevisions(saunaId: string): Promise<PlaceRevision[]> {
    return this.query((db) => (db.revisions ?? []).filter((r) => r.sauna_id === saunaId));
  }

  async revertPlaceRevision(revisionId: string) {
    return this.write((db) => {
      const rev = db.revisions?.find((r) => r.id === revisionId);
      if (!rev) throw new ApiError('변경 기록을 찾을 수 없습니다.', 'not_found');
      const later = db.revisions!.filter((r) => r.sauna_id === rev.sauna_id && r.created_at > rev.created_at).length;
      const before = this.snapshot(db, rev.sauna_id);
      this.restore(db, rev.sauna_id, rev.before);
      const id = this.record(db, rev.sauna_id, before, { kind: 'revert', reverts_revision_id: rev.id })!;
      rev.reverted_at = now();
      return { revision_id: id, later_changes_undone: later };
    });
  }

  /** 서버 save_place_info와 같은 규칙(구역·키 단위 부분 업데이트, merge/replace, 대표 요금 1개, 저장 전후 기록). */
  async savePlaceInfo(saunaId: string, p: PlaceInfoPayload): Promise<SaveResult> {
    return this.write((db) => {
      const s = db.saunas.find((x) => x.id === saunaId);
      if (!s) throw new ApiError('장소를 찾을 수 없습니다.', 'not_found');
      const before = this.snapshot(db, saunaId);
      const errors = validatePayload(p);
      if (errors.length) throw new ApiError(errors[0], 'validation');
      const info = (db.info ??= {})[saunaId] ?? { hours: [], prices: [], menus: [] };
      if (p.basic) {
        const { latitude, longitude, ...rest } = p.basic;
        if ('latitude' in p.basic) {
          checkLocation(latitude, longitude);
          Object.assign(s, { latitude: latitude ?? null, longitude: longitude ?? null, location_status: latitude != null ? 'confirmed' : 'unverified', location_source: latitude != null ? (p.basic.location_source ?? 'map_pick') : null, location_verified_at: latitude != null ? now() : null });
        }
        for (const [k, v] of Object.entries(rest)) (s as unknown as Record<string, unknown>)[k] = typeof v === 'string' ? v.trim() || null : v ?? null;
        if (p.basic.name) s.normalized_name = normalizeName(p.basic.name);
        s.reservation_policy ??= 'unknown';
        s.closure_rules ??= [];
      }
      if (p.status) for (const [k, v] of Object.entries(p.status)) if (v) s[k as StatusKey] = v;
      let hours = 0;
      if (p.hours) {
        const scopes = new Set(p.hours.scopes);
        const rows = p.hours.rows.filter((r) => scopes.has(r.scope));
        info.hours = [...info.hours.filter((h) => !scopes.has(h.scope)), ...rows.map((r) => ({ ...r, id: uuid() }))];
        hours = rows.length;
      }
      const res: SaveResult = { prices: { inserted: 0, updated: 0, deleted: 0 }, menus: { inserted: 0, updated: 0, deleted: 0 }, hours };
      try {
        if (p.prices) {
          const r = mergePrices(info.prices, p.prices.items, p.prices.mode, uuid);
          info.prices = r.list;
          res.prices = { inserted: r.inserted, updated: r.updated, deleted: r.deleted };
        }
        if (p.menus) {
          const r = mergeMenus(info.menus, p.menus.items, p.menus.mode, uuid);
          info.menus = r.list;
          res.menus = { inserted: r.inserted, updated: r.updated, deleted: r.deleted };
        }
      } catch (e) {
        throw new ApiError((e as Error).message, 'validation');
      }
      db.info[saunaId] = info;
      s.updated_at = now();
      return { ...res, revision_id: this.record(db, saunaId, before) };
    });
  }

  async updateSauna(id: string, patch: Parameters<AtlasApi['updateSauna']>[1]) {
    await this.write((db) => {
      const s = db.saunas.find((x) => x.id === id);
      if (!s) throw new ApiError('사우나를 찾을 수 없습니다.', 'not_found');
      const prev = { lat: s.latitude, lng: s.longitude };
      if ('latitude' in patch || 'longitude' in patch) checkLocation(patch.latitude ?? s.latitude, patch.longitude ?? s.longitude);
      Object.assign(s, patch, { updated_at: now() });
      s.normalized_name = normalizeName(s.name);
      if (s.latitude != null) s.location_status = 'confirmed';
      if (s.latitude == null) Object.assign(s, { location_source: null, location_verified_at: null });
      else if (prev.lat !== s.latitude || prev.lng !== s.longitude || !s.location_verified_at) s.location_verified_at = now();
    });
  }

  // ── publications ──────────────────────────────────────────────────────────
  private withAuthor(db: Db, p: Db['publications'][number]): Publication {
    const s = db.saunas.find((x) => x.id === p.sauna_id);
    return {
      ...p,
      public_canvas_data: normalizePlan(p.public_canvas_data),
      author: { display_name: db.profile.display_name },
      sauna: s ? { id: s.id, name: s.name, address: s.address, category: s.category } : null,
    };
  }

  async listPublications(saunaId: string, sort: 'latest' | 'helpful' | 'verified') {
    return this.query((db) =>
      db.publications
        .filter((p) => p.sauna_id === saunaId && p.status === 'published')
        .sort((a, b) =>
          sort === 'helpful'
            ? b.like_count - a.like_count || b.published_at.localeCompare(a.published_at)
            : sort === 'verified'
              ? (b.last_verified_at ?? '').localeCompare(a.last_verified_at ?? '') || b.published_at.localeCompare(a.published_at)
              : b.published_at.localeCompare(a.published_at),
        )
        .map((p) => this.withAuthor(db, p)),
    );
  }

  // ── 공동 도면 ────────────────────────────────────────────────────────────
  private sharedOut(db: Db, p: NonNullable<Db['sharedPlans']>[number]): SharedPlan {
    return { ...clone(p), created_by_name: db.profile.display_name, updated_by_name: db.profile.display_name };
  }

  async listSharedPlans(saunaId: string) {
    return this.query((db) => (db.sharedPlans ?? []).filter((p) => p.sauna_id === saunaId).map((p) => this.sharedOut(db, p)).sort((a, b) => compareFloors(a.floor, b.floor)));
  }

  async listRecentSharedPlans(limit: number) {
    return this.query((db) =>
      (db.sharedPlans ?? [])
        .slice()
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at))
        .slice(0, limit)
        .map((p) => {
          const s = db.saunas.find((x) => x.id === p.sauna_id);
          return { ...this.sharedOut(db, p), sauna: s ? { id: s.id, name: s.name, category: s.category } : null };
        }),
    );
  }

  async checkoutSharedPlan(sharedPlanId: string, refresh = false) {
    return this.write((db) => {
      const sp = (db.sharedPlans ?? []).find((p) => p.id === sharedPlanId);
      if (!sp) throw new ApiError('도면을 찾을 수 없습니다.', 'not_found');
      const linked = db.plans.filter((p) => p.shared_plan_id === sp.id).sort((a, b) => b.updated_at.localeCompare(a.updated_at))[0];
      if (linked) {
        if (refresh) Object.assign(linked, { title: sp.title, floor: sp.floor, canvas_data: clone(sp.canvas_data), shared_base_version: sp.version, updated_at: now() });
        return linked.id;
      }
      const place = this.ensurePlaceSync(db, sp.sauna_id);
      const plan: FloorPlan = {
        id: uuid(),
        user_id: LOCAL_USER.id,
        user_place_id: place.id,
        sauna_id: sp.sauna_id,
        title: sp.title,
        floor: sp.floor,
        zone: '',
        sort_order: db.plans.filter((p) => p.user_place_id === place.id).length,
        canvas_data: clone(sp.canvas_data),
        description: null,
        source_publication_id: null,
        source_author_name: null,
        shared_plan_id: sp.id,
        shared_base_version: sp.version,
        created_at: now(),
        updated_at: now(),
      };
      db.plans.push(plan);
      return plan.id;
    });
  }

  async uploadSharedPlan(planId: string, force = false) {
    return this.write((db): UploadSharedResult => {
      const plan = db.plans.find((p) => p.id === planId);
      if (!plan) throw new ApiError('도면을 찾을 수 없습니다.', 'not_found');
      const place = db.places.find((p) => p.id === plan.user_place_id);
      if (!place?.sauna_id) throw new ApiError('장소 위치를 먼저 확정해야 공동 도면에 올릴 수 있습니다.', 'validation');
      const canvas = sanitizeForPublic(normalizePlan(plan.canvas_data));
      if (!canvas.objects.length) throw new ApiError('시설을 하나 이상 배치한 뒤 올려 주세요.', 'validation');
      const floor = plan.floor.trim();
      const title = plan.title.trim().slice(0, 80);
      db.sharedPlans ??= [];
      db.sharedRevisions ??= [];
      const cur = db.sharedPlans.find((p) => p.sauna_id === place.sauna_id && p.floor === floor);
      const rev = (kind: SharedPlanRevision['kind'], version: number, target: string, before: { title: string; canvas: PlanData } | null) => {
        const id = uuid();
        db.sharedRevisions!.push({ id, plan_id: target, version, kind, editor_id: LOCAL_USER.id, editor_is_admin: true, object_count: canvas.objects.length, before_title: before?.title ?? null, before_canvas: before ? clone(before.canvas) : null, after_title: title, after_canvas: clone(canvas), reverts_revision_id: null, reverted_at: null, created_at: now() });
        return id;
      };
      if (!cur) {
        const sp = { id: uuid(), sauna_id: place.sauna_id, floor, title, canvas_data: canvas, version: 1, created_at: now(), updated_at: now() };
        db.sharedPlans.push(sp);
        const revision_id = rev('create', 1, sp.id, null);
        Object.assign(plan, { shared_plan_id: sp.id, shared_base_version: 1 });
        return { shared_plan_id: sp.id, version: 1, revision_id, created: true };
      }
      if (!force && (plan.shared_plan_id !== cur.id || plan.shared_base_version !== cur.version))
        throw new ApiError(`그 사이 다른 사람이 이 층 도면을 먼저 수정했습니다(현재 ${cur.version}판).`, 'conflict');
      if (cur.title === title && JSON.stringify(cur.canvas_data) === JSON.stringify(canvas)) {
        Object.assign(plan, { shared_plan_id: cur.id, shared_base_version: cur.version });
        return { shared_plan_id: cur.id, version: cur.version, revision_id: null, created: false };
      }
      const version = cur.version + 1;
      const revision_id = rev('edit', version, cur.id, { title: cur.title, canvas: cur.canvas_data });
      Object.assign(cur, { title, canvas_data: canvas, version, updated_at: now() });
      Object.assign(plan, { shared_plan_id: cur.id, shared_base_version: version });
      return { shared_plan_id: cur.id, version, revision_id, created: false };
    });
  }

  async listSharedPlanRevisions(sharedPlanId: string) {
    return this.query((db) =>
      (db.sharedRevisions ?? [])
        .filter((r) => r.plan_id === sharedPlanId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.version - a.version)
        .map(({ plan_id: _p, before_canvas: _b, after_canvas: _a, ...r }) => ({ ...r, editor_name: db.profile.display_name, editor_username: db.profile.username ?? null })),
    );
  }

  async revertSharedPlanRevision(revisionId: string) {
    return this.write((db) => {
      const r = (db.sharedRevisions ?? []).find((x) => x.id === revisionId);
      if (!r) throw new ApiError('기록을 찾을 수 없습니다.', 'not_found');
      if (!r.before_canvas) throw new ApiError('처음 올린 기록은 되돌릴 이전 상태가 없습니다.', 'validation');
      const cur = db.sharedPlans!.find((p) => p.id === r.plan_id)!;
      const later = db.sharedRevisions!.filter((x) => x.plan_id === cur.id && x.version > r.version && x.kind !== 'revert').length;
      const version = cur.version + 1;
      const id = uuid();
      db.sharedRevisions!.push({ id, plan_id: cur.id, version, kind: 'revert', editor_id: LOCAL_USER.id, editor_is_admin: true, object_count: r.before_canvas.objects.length, before_title: cur.title, before_canvas: clone(cur.canvas_data), after_title: r.before_title ?? '', after_canvas: clone(r.before_canvas), reverts_revision_id: r.id, reverted_at: null, created_at: now() });
      Object.assign(cur, { title: r.before_title ?? '', canvas_data: clone(r.before_canvas), version, updated_at: now() });
      r.reverted_at = now();
      return { revision_id: id, version, later_changes_undone: later };
    });
  }

  async listRecentPublications(limit: number) {
    return this.query((db) =>
      db.publications
        .filter((p) => p.status === 'published')
        .sort((a, b) => b.published_at.localeCompare(a.published_at))
        .slice(0, limit)
        .map((p) => this.withAuthor(db, p)),
    );
  }

  async getPublication(id: string) {
    return this.query((db) => {
      const p = db.publications.find((x) => x.id === id && (x.status === 'published' || x.author_id === LOCAL_USER.id));
      return p ? this.withAuthor(db, p) : null;
    });
  }

  async myLikedPublicationIds(ids: string[]) {
    const likes = await this.query((db) => db.likes.filter((l) => ids.includes(l.publication_id)).map((l) => l.publication_id));
    return new Set(likes);
  }

  async setLike(publicationId: string, liked: boolean) {
    await this.write((db) => {
      const pub = db.publications.find((p) => p.id === publicationId && p.status === 'published');
      if (!pub) throw new ApiError('공개 평면도를 찾을 수 없습니다.', 'not_found');
      const existing = db.likes.find((l) => l.publication_id === publicationId);
      if (liked && !existing) {
        db.likes.push({ id: uuid(), publication_id: publicationId, user_id: LOCAL_USER.id, created_at: now() });
        pub.like_count++;
      } else if (!liked && existing) {
        db.likes = db.likes.filter((l) => l !== existing);
        pub.like_count = Math.max(0, pub.like_count - 1);
      }
    });
  }

  async clonePublication(id: string) {
    return this.write((db) => {
      const pub = db.publications.find((p) => p.id === id && (p.status === 'published' || p.author_id === LOCAL_USER.id));
      if (!pub) throw new ApiError('공개 평면도를 찾을 수 없습니다.', 'not_found');
      const place = this.ensurePlaceSync(db, pub.sauna_id);
      const plan: FloorPlan = {
        id: uuid(),
        user_id: LOCAL_USER.id,
        user_place_id: place.id,
        sauna_id: pub.sauna_id,
        title: pub.title,
        floor: pub.floor,
        zone: pub.zone,
        sort_order: 0,
        canvas_data: clone(pub.public_canvas_data),
        description: pub.public_description,
        source_publication_id: pub.id,
        source_author_name: db.profile.display_name,
        created_at: now(),
        updated_at: now(),
      };
      db.plans.push(plan);
      return plan.id;
    });
  }

  // ── reviews / reports ─────────────────────────────────────────────────────
  private hasVisit(db: Db, saunaId: string): boolean {
    const today = todayLocal();
    return db.visits.some((v) => v.visit_date <= today && db.places.find((p) => p.id === v.user_place_id)?.sauna_id === saunaId);
  }
  private placeRating(db: Db, saunaId: string): number | null {
    return db.places.find((p) => p.sauna_id === saunaId)?.rating ?? null;
  }
  private reviewView(db: Db, r: LocalReview): MyReview {
    const sauna = db.saunas.find((s) => s.id === r.sauna_id);
    return { ...r, rating: this.placeRating(db, r.sauna_id), visit_verified: this.hasVisit(db, r.sauna_id), sauna: sauna ? { id: sauna.id, name: sauna.name, category: sauna.category } : null };
  }
  private normalizeReviews(db: Db) {
    // 이전 로컬 데이터(평점 필드가 있던 공개 평가)는 사용자가 직접 공개한 것이므로 공개 상태를 유지
    db.reviews = db.reviews.map((r) => ({ ...r, is_rating_public: r.is_rating_public ?? true, is_review_public: r.is_review_public ?? Boolean(r.content) }));
  }
  private profileVisible(db: Db, username: string, preview: boolean): boolean {
    const me = this.me(db);
    if (!me.username || me.username !== username.trim().toLowerCase()) return false;
    return preview || (db.privacy?.is_public === true && me.moderation_status === 'active');
  }
  private publicReviewOf(db: Db, r: LocalReview) {
    return r.status === 'published' && this.hasVisit(db, r.sauna_id);
  }
  private hiddenPlace(db: Db, saunaId: string) {
    return db.places.some((p) => p.sauna_id === saunaId && p.hidden_from_profile);
  }

  /** 공개 평가 목록(전체·목욕탕별 공용). 서버 public_reviews와 같은 규칙. */
  private publicReviewRows(db: Db, q: { saunaId?: string | null; region?: string | null; category?: string | null; sort: ReviewSort; textOnly: boolean }): DiscoverReview[] {
    this.normalizeReviews(db);
    const me = this.me(db);
    const pv = { ...DEFAULT_PRIVACY, ...db.privacy };
    const linkable = pv.is_public && me.moderation_status === 'active';
    return db.reviews
      .filter((r) => (!q.saunaId || r.sauna_id === q.saunaId) && this.publicReviewOf(db, r))
      .map((r) => ({ r, s: db.saunas.find((x) => x.id === r.sauna_id && x.visibility === 'public') }))
      .filter(({ s }) => s && (!q.category || s.category === q.category) && (!q.region || provinceOf(s.region ?? regionFromAddress(s.address)) === q.region))
      .map(({ r, s }) => ({
        id: r.id, rating: r.is_rating_public ? this.placeRating(db, r.sauna_id) : null, content: r.is_review_public ? r.content : null,
        created_at: r.created_at, updated_at: r.updated_at,
        author_name: me.display_name, author_avatar: me.avatar_key, author_username: linkable ? me.username : null,
        author_collected: linkable && pv.show_visited_places ? this.collectedCount(db) : null, is_mine: true,
        sauna_id: s!.id, sauna_name: s!.name, sauna_category: s!.category, sauna_region: s!.region, sauna_address: s!.address,
      }))
      .filter((r) => (q.textOnly ? r.content != null : r.rating != null || r.content != null))
      .sort((a, b) =>
        q.sort === 'rating_high'
          ? (b.rating ?? -1) - (a.rating ?? -1) || b.updated_at.localeCompare(a.updated_at)
          : q.sort === 'rating_low'
            ? (a.rating ?? 99) - (b.rating ?? 99) || b.updated_at.localeCompare(a.updated_at)
            : b.updated_at.localeCompare(a.updated_at),
      );
  }

  async listSaunaReviews(saunaId: string, sort: ReviewSort, offset: number, limit = 5) {
    return this.query((db) => {
      const rows: PublicReview[] = this.publicReviewRows(db, { saunaId, sort, textOnly: false });
      return { items: rows.slice(offset, offset + limit), total: rows.length };
    });
  }

  async listPublicReviews(q: PublicReviewQuery) {
    return this.query((db) => {
      const rows = this.publicReviewRows(db, { ...q, textOnly: true });
      const offset = q.offset ?? 0;
      return { items: rows.slice(offset, offset + Math.min(q.limit ?? 10, 50)), total: rows.length };
    });
  }

  /** 집계 가능한 방문(서버 discover_saunas의 ev와 같은 조건). 로컬은 사용자 1명이라 방문 기반 값은 최소 인원을 넘지 못합니다. */
  private statsVisits(db: Db) {
    const pv = { ...DEFAULT_PRIVACY, ...db.privacy };
    if (!pv.share_visit_stats) return [];
    const today = todayLocal();
    return db.visits
      .filter((v) => v.visit_date <= today && (pv.visit_stats_include_past || (db.statsSince != null && v.created_at >= db.statsSince)))
      .map((v) => ({ v, p: db.places.find((x) => x.id === v.user_place_id) }))
      .filter(({ p }) => p?.sauna_id && !p.hidden_from_profile)
      .map(({ v, p }) => ({ user: LOCAL_USER.id, sauna: p!.sauna_id!, date: v.visit_date }));
  }

  private discoverRows(db: Db, q: DiscoverSaunaQuery): DiscoverSauna[] {
    const today = todayLocal();
    const from = q.period === 'all' ? null : shiftDate(today, q.period === '7d' ? -6 : -29);
    const ev = this.statsVisits(db);
    return db.saunas
      .filter((s) => s.visibility === 'public' && s.operating_status !== 'closed' && s.operating_status !== 'relocated')
      .filter((s) => (!q.category || s.category === q.category) && (!q.region || provinceOf(s.region ?? regionFromAddress(s.address)) === q.region))
      .map((s) => {
        const mine = ev.filter((e) => e.sauna === s.id);
        const users = new Map<string, { n: number; np: number }>();
        for (const e of mine) {
          const u = users.get(e.user) ?? { n: 0, np: 0 };
          u.n++;
          if (!from || e.date >= from) u.np++;
          users.set(e.user, u);
        }
        const periodUsers = [...users.values()].filter((u) => u.np > 0);
        const ok = periodUsers.length >= DISCOVERY_MIN.visitors;
        const d = this.directoryRow(db, s);
        return {
          sauna_id: s.id, name: s.name, category: s.category, region: s.region, address: s.address, created_at: s.created_at,
          recent_visitors: ok ? periodUsers.length : null,
          visit_count: ok ? periodUsers.reduce((a, u) => a + u.np, 0) : null,
          revisit_rate: users.size >= DISCOVERY_MIN.visitors ? Math.round((100 * [...users.values()].filter((u) => u.n >= 2).length) / users.size) : null,
          avg_rating: d.review_count > 0 ? d.avg_rating : null, rating_count: d.review_count, review_count: d.public_review_count ?? 0,
        };
      })
      .map((r) => ({ r, score: discoverScore(r, q.metric) }))
      .filter((x) => x.score != null)
      .sort((a, b) => b.score! - a.score! || b.r.rating_count - a.r.rating_count || a.r.sauna_id.localeCompare(b.r.sauna_id))
      .map((x) => x.r);
  }

  async discoverSaunas(q: DiscoverSaunaQuery) {
    return this.query((db) => {
      const rows = this.discoverRows(db, q);
      const offset = q.offset ?? 0;
      return { items: rows.slice(offset, offset + Math.min(q.limit ?? 20, 50)), total: rows.length };
    });
  }

  async discoverMetrics() {
    return this.query((db) => {
      const ms: DiscoverMetric[] = ['visitors', 'visits', 'revisit', 'rating', 'ratings', 'reviews'];
      return Object.fromEntries(ms.map((m) => [m, this.discoverRows(db, { metric: m, period: m === 'visitors' || m === 'visits' ? '30d' : 'all' }).length > 0])) as Record<DiscoverMetric, boolean>;
    });
  }


  async getMyReview(saunaId: string) {
    return this.query((db) => {
      this.normalizeReviews(db);
      const r = db.reviews.find((x) => x.sauna_id === saunaId && x.user_id === LOCAL_USER.id);
      return r ? this.reviewView(db, r) : null;
    });
  }

  async listMyReviews() {
    return this.query((db) => {
      this.normalizeReviews(db);
      return db.reviews.map((r) => this.reviewView(db, r)).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    });
  }

  async saveMyReview(saunaId: string, input: ReviewInput) {
    return this.write((db) => {
      this.normalizeReviews(db);
      const content = input.content?.trim() || null;
      const r = db.reviews.find((x) => x.sauna_id === saunaId && x.user_id === LOCAL_USER.id);
      const verified = this.hasVisit(db, saunaId);
      if (r && r.content !== content && content && content.length > REVIEW_MAX) throw new ApiError('한줄평은 150자 이내로 작성해 주세요.', 'validation');
      if (!r && content && content.length > REVIEW_MAX) throw new ApiError('한줄평은 150자 이내로 작성해 주세요.', 'validation');
      const turningPublic = !r || r.content !== content || (input.is_rating_public && !r.is_rating_public) || (input.is_review_public && !r.is_review_public);
      if (!verified && turningPublic) throw new ApiError('방문 완료 기록이 있는 목욕탕만 평가할 수 있습니다. 먼저 한탕 완료를 기록해 주세요.', 'validation');
      if (r) {
        Object.assign(r, { content, is_rating_public: input.is_rating_public, is_review_public: input.is_review_public, updated_at: now() });
        return this.reviewView(db, r);
      }
      const row: LocalReview = { id: uuid(), sauna_id: saunaId, user_id: LOCAL_USER.id, content, is_rating_public: input.is_rating_public, is_review_public: input.is_review_public, status: 'published', created_at: now(), updated_at: now() };
      db.reviews.push(row);
      return this.reviewView(db, row);
    });
  }

  async deleteReview(id: string) {
    await this.write((db) => {
      db.reviews = db.reviews.filter((r) => r.id !== id);
    });
  }

  // ── public profile (로컬 모드: 이 브라우저의 한 사용자만 존재) ─────────────────
  private collectedCount(db: Db): number {
    const today = todayLocal();
    return new Set(
      db.places
        .filter((p) => p.sauna_id && !p.hidden_from_profile && db.saunas.some((s) => s.id === p.sauna_id && s.visibility === 'public') && db.visits.some((v) => v.user_place_id === p.id && v.visit_date <= today))
        .map((p) => p.sauna_id),
    ).size;
  }
  private visibleProfileReviews(db: Db) {
    this.normalizeReviews(db);
    return db.reviews.filter((r) => this.publicReviewOf(db, r) && r.is_review_public && r.content && !this.hiddenPlace(db, r.sauna_id) && db.saunas.some((s) => s.id === r.sauna_id && s.visibility === 'public'));
  }

  async getPublicProfile(username: string, preview = false): Promise<PublicProfile | null> {
    return this.query((db) => {
      if (!this.profileVisible(db, username, preview)) return null;
      const me = this.me(db);
      const pv = { ...DEFAULT_PRIVACY, ...db.privacy };
      const today = todayLocal();
      return {
        id: me.id, username: me.username!, display_name: me.display_name, avatar_key: me.avatar_key, bio: me.bio, is_public: pv.is_public, is_me: true,
        moderation_status: me.moderation_status, show_visited_places: pv.show_visited_places, show_place_visit_count: pv.show_place_visit_count,
        show_ratings: pv.show_ratings, show_reviews: pv.show_reviews, show_public_floorplans: pv.show_public_floorplans,
        total_visits: pv.show_total_visit_count ? db.visits.filter((v) => v.visit_date <= today && !db.places.find((p) => p.id === v.user_place_id)?.hidden_from_profile).length : null,
        collected_count: pv.show_visited_places ? this.collectedCount(db) : null,
        review_count: pv.show_reviews ? this.visibleProfileReviews(db).length : null,
        plan_count: pv.show_public_floorplans ? db.publications.filter((p) => p.status === 'published' && !this.hiddenPlace(db, p.sauna_id)).length : null,
      };
    });
  }

  async listProfilePlaces(username: string, preview = false): Promise<ProfilePlace[]> {
    return this.query((db) => {
      const pv = { ...DEFAULT_PRIVACY, ...db.privacy };
      if (!this.profileVisible(db, username, preview) || !pv.show_visited_places) return [];
      this.normalizeReviews(db);
      const today = todayLocal();
      return db.places
        .filter((p) => p.sauna_id && !p.hidden_from_profile)
        .map((p) => ({ p, s: db.saunas.find((x) => x.id === p.sauna_id && x.visibility === 'public'), n: db.visits.filter((v) => v.user_place_id === p.id && v.visit_date <= today).length }))
        .filter((x) => x.s && x.n > 0)
        .map(({ p, s, n }) => {
          const r = db.reviews.find((x) => x.sauna_id === s!.id);
          return {
            sauna_id: s!.id, name: s!.name, category: s!.category, region: s!.region, address: s!.address, latitude: s!.latitude, longitude: s!.longitude,
            visit_count: pv.show_place_visit_count ? n : null,
            rating: pv.show_ratings && r && r.status === 'published' && r.is_rating_public ? (p.rating ?? null) : null,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    });
  }

  async listProfileReviews(username: string, offset: number, preview = false) {
    return this.query((db) => {
      const pv = { ...DEFAULT_PRIVACY, ...db.privacy };
      if (!this.profileVisible(db, username, preview) || !pv.show_reviews) return { items: [] as ProfileReview[], total: 0 };
      const rows: ProfileReview[] = this.visibleProfileReviews(db)
        .map((r) => {
          const s = db.saunas.find((x) => x.id === r.sauna_id)!;
          return { id: r.id, sauna_id: s.id, sauna_name: s.name, category: s.category, region: s.region, rating: pv.show_ratings && r.is_rating_public ? this.placeRating(db, s.id) : null, content: r.content!, created_at: r.created_at, updated_at: r.updated_at };
        })
        .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      return { items: rows.slice(offset, offset + 20), total: rows.length };
    });
  }

  async listProfilePlans(username: string, preview = false): Promise<ProfilePlan[]> {
    return this.query((db) => {
      const pv = { ...DEFAULT_PRIVACY, ...db.privacy };
      if (!this.profileVisible(db, username, preview) || !pv.show_public_floorplans) return [];
      return db.publications
        .filter((p) => p.status === 'published' && !this.hiddenPlace(db, p.sauna_id))
        .map((p) => {
          const s = db.saunas.find((x) => x.id === p.sauna_id && x.visibility === 'public');
          return s ? { id: p.id, sauna_id: s.id, sauna_name: s.name, category: s.category, title: p.title, floor: p.floor, zone: p.zone, public_canvas_data: normalizePlan(p.public_canvas_data), published_at: p.published_at, created_at: p.created_at, like_count: p.like_count } : null;
        })
        .filter((x): x is ProfilePlan => x != null)
        .sort((a, b) => b.published_at.localeCompare(a.published_at));
    });
  }

  async searchProfiles(query: string, offset: number) {
    return this.query((db) => {
      const t = query.trim().toLowerCase();
      const me = this.me(db);
      const pv = { ...DEFAULT_PRIVACY, ...db.privacy };
      const match = t.length >= 2 && me.username && pv.is_public && pv.is_searchable && me.moderation_status === 'active' && (me.username.startsWith(t) || me.display_name.toLowerCase().includes(t));
      const items = match && offset === 0
        ? [{ id: me.id, username: me.username!, display_name: me.display_name, avatar_key: me.avatar_key, bio: me.bio, collected_count: pv.show_visited_places ? this.collectedCount(db) : null, review_count: pv.show_reviews ? this.visibleProfileReviews(db).length : null }]
        : [];
      return { items, total: match ? 1 : 0 };
    });
  }

  async report(target: Report['target_type'], targetId: string, reason: Report['reason'], detail: string | null) {
    await this.write((db) => {
      if (db.reports.some((r) => r.target_type === target && r.target_id === targetId && r.status === 'open')) {
        throw new ApiError('이미 신고한 항목입니다. 검토 후 처리됩니다.', 'conflict');
      }
      db.reports.push({ id: uuid(), reporter_id: LOCAL_USER.id, target_type: target, target_id: targetId, reason, detail, status: 'open', resolution: null, created_at: now(), resolved_at: null });
    });
  }

  async suggest(saunaId: string, changes: Suggestion['changes'], note: string | null) {
    await this.write((db) => {
      db.suggestions.push({ id: uuid(), sauna_id: saunaId, user_id: LOCAL_USER.id, changes, note, status: 'open', created_at: now() });
    });
  }

  // ── personal ──────────────────────────────────────────────────────────────
  private placeWithSauna(db: Db, p: Db['places'][number]): UserPlace {
    return { ...p, sauna: p.sauna_id ? (db.saunas.find((s) => s.id === p.sauna_id) ?? null) : null };
  }

  async getMyData(): Promise<MyData> {
    return this.query((db) => ({
      places: db.places.map((p) => this.placeWithSauna(db, p)),
      visits: db.visits.slice().sort((a, b) => b.visit_date.localeCompare(a.visit_date)),
      wishlists: db.wishlists,
      plans: db.plans.map((p) => ({ ...p, canvas_data: normalizePlan(p.canvas_data) })),
    }));
  }

  private newPlace(db: Db, input: { sauna_id?: string | null; custom_name?: string | null; custom_category?: UserPlace['custom_category'] }) {
    if (!input.sauna_id && !input.custom_name?.trim()) throw new ApiError('장소 이름이 필요합니다.', 'validation');
    if (input.sauna_id && db.places.some((p) => p.sauna_id === input.sauna_id)) throw new ApiError('이미 등록된 항목입니다.', 'conflict');
    const p: Db['places'][number] = {
      id: uuid(),
      user_id: LOCAL_USER.id,
      sauna_id: input.sauna_id ?? null,
      custom_name: input.custom_name?.trim() || null,
      custom_category: input.custom_category ?? null,
      custom_region: null,
      is_favorite: false,
      personal_note: null,
      created_at: now(),
      updated_at: now(),
    };
    db.places.push(p);
    return p;
  }

  private ensurePlaceSync(db: Db, saunaId: string) {
    return db.places.find((p) => p.sauna_id === saunaId) ?? this.newPlace(db, { sauna_id: saunaId });
  }

  async createPlace(input: Parameters<AtlasApi['createPlace']>[0]) {
    return this.write((db) => this.placeWithSauna(db, this.newPlace(db, input)));
  }

  async ensurePlaceForSauna(saunaId: string) {
    return this.write((db) => this.placeWithSauna(db, this.ensurePlaceSync(db, saunaId)));
  }

  async updatePlace(id: string, patch: Record<string, unknown>) {
    await this.write((db) => {
      const p = db.places.find((x) => x.id === id);
      if (!p) throw new ApiError('장소를 찾을 수 없습니다.', 'not_found');
      Object.assign(p, patch, { updated_at: now() });
    });
  }

  async deletePlace(id: string) {
    await this.write((db) => {
      db.places = db.places.filter((p) => p.id !== id);
      db.visits = db.visits.filter((v) => v.user_place_id !== id);
      db.wishlists = db.wishlists.filter((w) => w.user_place_id !== id);
      const planIds = new Set(db.plans.filter((p) => p.user_place_id === id).map((p) => p.id));
      db.plans = db.plans.filter((p) => !planIds.has(p.id));
      db.publications.forEach((p) => {
        if (p.floor_plan_id && planIds.has(p.floor_plan_id)) p.floor_plan_id = null;
      });
    });
  }

  async linkPlaceToSauna(placeId: string, saunaId: string) {
    return this.write((db) => {
      const src = db.places.find((p) => p.id === placeId);
      if (!src) throw new ApiError('장소를 찾을 수 없습니다.', 'not_found');
      const target = db.places.find((p) => p.sauna_id === saunaId && p.id !== placeId);
      if (!target) {
        src.sauna_id = saunaId;
        for (const t of [db.visits, db.wishlists, db.plans]) t.forEach((r) => r.user_place_id === placeId && (r.sauna_id = saunaId));
        return placeId;
      }
      const targetHasPlan = db.wishlists.some((w) => w.user_place_id === target.id && w.status === 'planned');
      db.wishlists.forEach((w) => {
        if (w.user_place_id === placeId) {
          if (w.status === 'planned' && targetHasPlan) w.status = 'cancelled';
          w.user_place_id = target.id;
          w.sauna_id = saunaId;
        }
      });
      for (const t of [db.visits, db.plans]) t.forEach((r) => r.user_place_id === placeId && Object.assign(r, { user_place_id: target.id, sauna_id: saunaId }));
      target.is_favorite = target.is_favorite || src.is_favorite;
      target.personal_note = target.personal_note ?? src.personal_note;
      db.places = db.places.filter((p) => p.id !== placeId);
      return target.id;
    });
  }

  private checkVisitDate(date: string) {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (date > todayLocal(tomorrow)) throw new ApiError('미래 날짜는 한탕 계획으로 등록해 주세요.', 'validation');
  }

  async createVisit(input: Parameters<AtlasApi['createVisit']>[0]) {
    return this.write((db) => {
      const place = db.places.find((p) => p.id === input.user_place_id);
      if (!place) throw new ApiError('장소를 찾을 수 없습니다.', 'not_found');
      this.checkVisitDate(input.visit_date);
      const v: Visit = {
        id: uuid(),
        user_id: LOCAL_USER.id,
        user_place_id: place.id,
        sauna_id: place.sauna_id,
        visit_date: input.visit_date,
        visit_time: input.visit_time ?? null,
        status: 'completed',
        rating: input.rating ?? null,
        amount: input.amount ?? null,
        companion: input.companion ?? null,
        memo: input.memo ?? null,
        import_reference: null,
        created_at: now(),
        updated_at: now(),
      };
      db.visits.push(v);
      return v;
    });
  }

  async updateVisit(id: string, patch: Record<string, unknown>) {
    await this.write((db) => {
      const v = db.visits.find((x) => x.id === id);
      if (!v) throw new ApiError('방문 기록을 찾을 수 없습니다.', 'not_found');
      if (typeof patch.visit_date === 'string') this.checkVisitDate(patch.visit_date);
      Object.assign(v, patch, { updated_at: now() });
      const place = db.places.find((p) => p.id === v.user_place_id);
      v.sauna_id = place?.sauna_id ?? null;
    });
  }

  async deleteVisit(id: string) {
    await this.write((db) => {
      db.visits = db.visits.filter((v) => v.id !== id);
      db.wishlists.forEach((w) => w.completed_visit_id === id && (w.completed_visit_id = null));
    });
  }

  async createWishlist(input: Parameters<AtlasApi['createWishlist']>[0]) {
    return this.write((db) => {
      const place = db.places.find((p) => p.id === input.user_place_id);
      if (!place) throw new ApiError('장소를 찾을 수 없습니다.', 'not_found');
      if (db.wishlists.some((w) => w.user_place_id === place.id && w.status === 'planned')) throw new ApiError('이미 한탕 계획에 있는 장소입니다.', 'conflict');
      const w: Wishlist = {
        id: uuid(),
        user_id: LOCAL_USER.id,
        user_place_id: place.id,
        sauna_id: place.sauna_id,
        planned_date: input.planned_date ?? null,
        priority: input.priority ?? 2,
        purpose: input.purpose ?? null,
        memo: input.memo ?? null,
        status: 'planned',
        completed_visit_id: null,
        import_reference: null,
        created_at: now(),
        updated_at: now(),
      };
      db.wishlists.push(w);
      return w;
    });
  }

  async updateWishlist(id: string, patch: Record<string, unknown>) {
    await this.write((db) => {
      const w = db.wishlists.find((x) => x.id === id);
      if (!w) throw new ApiError('한탕 계획을 찾을 수 없습니다.', 'not_found');
      if (patch.status === 'planned' && db.wishlists.some((x) => x.id !== id && x.user_place_id === w.user_place_id && x.status === 'planned')) {
        throw new ApiError('이미 한탕 계획에 있는 장소입니다.', 'conflict');
      }
      Object.assign(w, patch, { updated_at: now() });
    });
  }

  async deleteWishlist(id: string) {
    await this.write((db) => {
      db.wishlists = db.wishlists.filter((w) => w.id !== id);
    });
  }

  async completeWishlist(id: string, visitDate: string) {
    return this.write((db) => {
      const w = db.wishlists.find((x) => x.id === id);
      if (!w) throw new ApiError('한탕 계획을 찾을 수 없습니다.', 'not_found');
      if (w.status === 'completed' && w.completed_visit_id) return w.completed_visit_id;
      if (w.status !== 'planned') throw new ApiError('진행 중인 한탕 계획이 아닙니다.', 'validation');
      this.checkVisitDate(visitDate);
      const place = db.places.find((p) => p.id === w.user_place_id)!;
      const v: Visit = {
        id: uuid(),
        user_id: LOCAL_USER.id,
        user_place_id: w.user_place_id,
        sauna_id: place.sauna_id,
        visit_date: visitDate,
        visit_time: null,
        status: 'completed',
        rating: null,
        amount: null,
        companion: null,
        memo: null,
        import_reference: null,
        created_at: now(),
        updated_at: now(),
      };
      db.visits.push(v);
      w.status = 'completed';
      w.completed_visit_id = v.id;
      w.updated_at = now();
      return v.id;
    });
  }

  async getPlan(id: string) {
    return this.query((db) => {
      const p = db.plans.find((x) => x.id === id);
      return p ? { ...p, canvas_data: normalizePlan(p.canvas_data) } : null;
    });
  }

  async createPlan(input: Parameters<AtlasApi['createPlan']>[0]) {
    return this.write((db) => {
      const place = db.places.find((p) => p.id === input.user_place_id);
      if (!place) throw new ApiError('장소를 찾을 수 없습니다.', 'not_found');
      const plan: FloorPlan = {
        id: uuid(),
        user_id: LOCAL_USER.id,
        user_place_id: place.id,
        sauna_id: place.sauna_id,
        title: input.title ?? '',
        floor: input.floor || '1F',
        zone: input.zone ?? '',
        sort_order: input.sort_order ?? 0,
        canvas_data: input.canvas_data ?? emptyPlan(),
        description: input.description ?? null,
        source_publication_id: null,
        source_author_name: null,
        created_at: now(),
        updated_at: now(),
      };
      db.plans.push(plan);
      return plan;
    });
  }

  async updatePlan(id: string, patch: Record<string, unknown>) {
    return this.write((db) => {
      const p = db.plans.find((x) => x.id === id);
      if (!p) throw new ApiError('평면도를 찾을 수 없거나 권한이 없습니다.', 'not_found');
      Object.assign(p, patch, { updated_at: now() });
      return { updated_at: p.updated_at };
    });
  }

  async deletePlan(id: string) {
    await this.write((db) => {
      db.plans = db.plans.filter((p) => p.id !== id);
      db.publications.forEach((p) => p.floor_plan_id === id && (p.floor_plan_id = null));
    });
  }

  async myPublications() {
    return this.query((db) => db.publications.filter((p) => p.author_id === LOCAL_USER.id).map((p) => this.withAuthor(db, p)));
  }

  async publishPlan(planId: string, title: string, description: string | null, lastVerifiedAt: string | null) {
    return this.write((db) => {
      const plan = db.plans.find((p) => p.id === planId);
      if (!plan) throw new ApiError('평면도를 찾을 수 없습니다.', 'not_found');
      const place = db.places.find((p) => p.id === plan.user_place_id);
      if (!place?.sauna_id) throw new ApiError('장소 위치를 먼저 확정해야 공개할 수 있습니다.', 'validation');
      const snapshot = sanitizeForPublic(normalizePlan(plan.canvas_data));
      const existing = db.publications.find((p) => p.floor_plan_id === planId);
      if (existing) {
        if (existing.status === 'hidden') throw new ApiError('관리자가 비공개 처리한 평면도는 다시 공개할 수 없습니다.', 'forbidden');
        Object.assign(existing, {
          sauna_id: place.sauna_id,
          title: title.trim() || plan.title,
          floor: plan.floor,
          zone: plan.zone,
          public_canvas_data: snapshot,
          public_description: description?.trim() || null,
          last_verified_at: lastVerifiedAt,
          source_publication_id: plan.source_publication_id,
          source_author_name: plan.source_author_name,
          status: 'published',
          published_at: now(),
          version: existing.version + 1,
          updated_at: now(),
        });
        return existing.id;
      }
      const pub: Db['publications'][number] = {
        id: uuid(),
        floor_plan_id: planId,
        sauna_id: place.sauna_id,
        author_id: LOCAL_USER.id,
        title: title.trim() || plan.title,
        floor: plan.floor,
        zone: plan.zone,
        public_canvas_data: snapshot,
        public_description: description?.trim() || null,
        source_publication_id: plan.source_publication_id,
        source_author_name: plan.source_author_name,
        published_at: now(),
        last_verified_at: lastVerifiedAt,
        status: 'published',
        version: 1,
        like_count: 0,
        created_at: now(),
        updated_at: now(),
      };
      db.publications.push(pub);
      return pub.id;
    });
  }

  async unpublish(publicationId: string) {
    await this.write((db) => {
      const p = db.publications.find((x) => x.id === publicationId && x.status === 'published');
      if (!p) throw new ApiError('공개 평면도를 찾을 수 없습니다.', 'not_found');
      p.status = 'unpublished';
      p.updated_at = now();
    });
  }

  async importRecords(sourceHash: string, places: Parameters<AtlasApi['importRecords']>[1]): Promise<ImportResult> {
    return this.write((db) => {
      const existingBatch = db.batches.find((b) => b.source_hash === sourceHash);
      if (existingBatch) return { status: 'already_imported' as const, batch_id: existingBatch.id };
      // validate everything first (atomicity)
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      const limit = todayLocal(tomorrow);
      for (const p of places) for (const v of p.visits) if (v.date > limit) throw new ApiError('미래 날짜는 한탕 계획으로 등록해 주세요.', 'validation');

      let visits = 0;
      let planned = 0;
      let newPlaces = 0;
      let skipped = 0;
      const refs = new Set([...db.visits, ...db.wishlists].map((r) => r.import_reference).filter(Boolean));
      for (const p of places) {
        let place = p.user_place_id ? db.places.find((x) => x.id === p.user_place_id) : undefined;
        if (!place) {
          const key = normalizeName(p.name);
          place = db.places.find((x) => normalizeName(x.custom_name) === key || (x.sauna_id && db.saunas.find((s) => s.id === x.sauna_id)?.normalized_name === key));
        }
        if (!place) {
          place = this.newPlace(db, { custom_name: p.name, custom_category: p.category ?? null });
          newPlaces++;
        }
        for (const v of p.visits) {
          if (refs.has(v.ref)) {
            skipped++;
            continue;
          }
          refs.add(v.ref);
          db.visits.push({
            id: uuid(),
            user_id: LOCAL_USER.id,
            user_place_id: place.id,
            sauna_id: place.sauna_id,
            visit_date: v.date,
            visit_time: null,
            status: 'completed',
            rating: v.rating ?? null,
            amount: v.amount ?? null,
            companion: null,
            memo: v.memo ?? null,
            import_reference: v.ref,
            created_at: now(),
            updated_at: now(),
          });
          visits++;
        }
        for (const w of p.planned) {
          if (refs.has(w.ref) || db.wishlists.some((x) => x.user_place_id === place!.id && x.status === 'planned')) {
            skipped++;
            continue;
          }
          refs.add(w.ref);
          db.wishlists.push({
            id: uuid(),
            user_id: LOCAL_USER.id,
            user_place_id: place.id,
            sauna_id: place.sauna_id,
            planned_date: w.date,
            priority: 2,
            purpose: null,
            memo: null,
            status: 'planned',
            completed_visit_id: null,
            import_reference: w.ref,
            created_at: now(),
            updated_at: now(),
          });
          planned++;
        }
      }
      const batch = { id: uuid(), user_id: LOCAL_USER.id, source_hash: sourceHash, created_at: now() };
      db.batches.push(batch);
      return { status: 'imported' as const, batch_id: batch.id, visits, planned, places: newPlaces, skipped };
    });
  }

  // ── admin (local user acts as moderator of local data) ────────────────────
  async isAdmin() {
    return true;
  }
  async listReports(status: 'open' | 'all') {
    return this.query((db) => db.reports.filter((r) => status === 'all' || r.status === 'open').sort((a, b) => b.created_at.localeCompare(a.created_at)));
  }
  async resolveReport(id: string, action: 'hide_target' | 'restore_target' | 'dismiss', note?: string) {
    await this.write((db) => {
      const r = db.reports.find((x) => x.id === id);
      if (!r) throw new ApiError('신고를 찾을 수 없습니다.', 'not_found');
      const setStatus = (hidden: boolean) => {
        if (r.target_type === 'publication') {
          const p = db.publications.find((x) => x.id === r.target_id);
          if (p) p.status = hidden ? 'hidden' : 'unpublished';
        } else if (r.target_type === 'review') {
          const rv = db.reviews.find((x) => x.id === r.target_id);
          if (rv) rv.status = hidden ? 'hidden' : 'published';
        } else if (r.target_type === 'profile') {
          if (r.target_id === db.profile.id) db.profile.moderation_status = hidden ? 'hidden' : 'active';
        } else {
          const s = db.saunas.find((x) => x.id === r.target_id);
          if (s) s.visibility = hidden ? 'hidden' : 'public';
        }
      };
      if (action === 'hide_target') {
        setStatus(true);
        db.reports.forEach((x) => {
          if (x.target_id === r.target_id && x.status === 'open') Object.assign(x, { status: 'resolved', resolution: note ?? 'hidden', resolved_at: now() });
        });
      } else if (action === 'restore_target') {
        setStatus(false);
        Object.assign(r, { resolution: note ?? 'restored', resolved_at: now() });
      } else Object.assign(r, { status: 'dismissed', resolution: note ?? null, resolved_at: now() });
    });
  }
  async listSuggestions() {
    return this.query((db) =>
      db.suggestions
        .filter((s) => s.status === 'open')
        .map((s) => {
          const sauna = db.saunas.find((x) => x.id === s.sauna_id);
          return { ...s, sauna: sauna ? { id: sauna.id, name: sauna.name } : null };
        }),
    );
  }
  async adminReportTarget(type: 'profile' | 'review', id: string) {
    return this.query((db): Record<string, unknown> | null => {
      if (type === 'profile') {
        const me = this.me(db);
        return id === me.id ? { display_name: me.display_name, username: me.username, bio: me.bio, status: me.moderation_status } : null;
      }
      const r = db.reviews.find((x) => x.id === id);
      const s = r && db.saunas.find((x) => x.id === r.sauna_id);
      return r ? { content: r.content, rating: this.placeRating(db, r.sauna_id), status: r.status, sauna_id: r.sauna_id, sauna_name: s?.name ?? '', author: db.profile.display_name } : null;
    });
  }
  async resolveSuggestion(id: string, accept: boolean) {
    await this.write((db) => {
      const s = db.suggestions.find((x) => x.id === id && x.status === 'open');
      if (!s) throw new ApiError('제안을 찾을 수 없습니다.', 'not_found');
      if (accept) {
        const sauna = db.saunas.find((x) => x.id === s.sauna_id);
        if (sauna) {
          Object.assign(sauna, s.changes);
          sauna.normalized_name = normalizeName(sauna.name);
          if (s.changes.opening_hours || s.changes.admission_fee) sauna.last_verified_at = todayLocal();
        }
      }
      s.status = accept ? 'accepted' : 'rejected';
    });
  }

  // ── 관리자: 장소 숨기기·삭제(서버 admin_* 함수와 같은 규칙) ───────────────
  private impactOf(db: Db, id: string): SaunaImpact {
    const n = <T,>(xs: T[] | undefined, f: (x: T) => boolean) => (xs ?? []).filter(f).length;
    const sharedIds = new Set((db.sharedPlans ?? []).filter((p) => p.sauna_id === id).map((p) => p.id));
    return {
      reviews: n(db.reviews, (r) => r.sauna_id === id),
      publications: n(db.publications, (p) => p.sauna_id === id),
      shared_plans: sharedIds.size,
      shared_revisions: n(db.sharedRevisions, (r) => sharedIds.has(r.plan_id)),
      info_revisions: n(db.revisions, (r) => r.sauna_id === id),
      suggestions: n(db.suggestions, (x) => x.sauna_id === id),
      users: db.places.some((p) => p.sauna_id === id) ? 1 : 0,
      visits: n(db.visits, (v) => v.sauna_id === id),
      wishlists: n(db.wishlists, (w) => w.sauna_id === id),
      floor_plans: n(db.plans, (p) => p.sauna_id === id),
      moved_from: n(db.saunas, (x) => x.moved_to_sauna_id === id),
    };
  }
  private preserveNames(db: Db, s: Sauna) {
    for (const p of db.places)
      if (p.sauna_id === s.id && !p.custom_name) Object.assign(p, { custom_name: s.name.slice(0, 80), custom_category: p.custom_category ?? s.category, custom_region: p.custom_region ?? s.region?.slice(0, 40) ?? null });
  }
  private saunaOr404(db: Db, id: string) {
    const s = db.saunas.find((x) => x.id === id);
    if (!s) throw new ApiError('장소를 찾을 수 없습니다.', 'not_found');
    return s;
  }
  async adminSaunaImpact(saunaId: string) {
    return this.query((db) => (this.saunaOr404(db, saunaId), this.impactOf(db, saunaId)));
  }
  async adminSetSaunaVisibility(saunaId: string, visibility: 'public' | 'hidden') {
    await this.write((db) => {
      const s = this.saunaOr404(db, saunaId);
      if (visibility === 'hidden') this.preserveNames(db, s);
      s.visibility = visibility;
    });
  }
  async adminDeleteSauna(saunaId: string, confirmName: string) {
    return this.write((db) => {
      const s = this.saunaOr404(db, saunaId);
      if (confirmName.trim() !== s.name.trim()) throw new ApiError('확인용 장소 이름이 맞지 않습니다.', 'validation');
      const impact = this.impactOf(db, saunaId);
      this.preserveNames(db, s);
      const sharedIds = new Set((db.sharedPlans ?? []).filter((p) => p.sauna_id === saunaId).map((p) => p.id));
      const pubIds = new Set(db.publications.filter((p) => p.sauna_id === saunaId).map((p) => p.id));
      db.reviews = db.reviews.filter((r) => r.sauna_id !== saunaId);
      db.publications = db.publications.filter((p) => p.sauna_id !== saunaId);
      db.likes = db.likes.filter((l) => !pubIds.has(l.publication_id));
      db.suggestions = db.suggestions.filter((x) => x.sauna_id !== saunaId);
      if (db.sharedPlans) db.sharedPlans = db.sharedPlans.filter((p) => p.sauna_id !== saunaId);
      if (db.sharedRevisions) db.sharedRevisions = db.sharedRevisions.filter((r) => !sharedIds.has(r.plan_id));
      if (db.revisions) db.revisions = db.revisions.filter((r) => r.sauna_id !== saunaId);
      if (db.info) delete db.info[saunaId];
      for (const p of db.places) if (p.sauna_id === saunaId) p.sauna_id = null;
      for (const x of [...db.visits, ...db.wishlists, ...db.plans]) if (x.sauna_id === saunaId) x.sauna_id = null;
      for (const x of db.saunas) if (x.moved_to_sauna_id === saunaId) x.moved_to_sauna_id = null;
      db.saunas = db.saunas.filter((x) => x.id !== saunaId);
      return impact;
    });
  }

  // ── 사용 분석·개발자에게 하고 싶은 말 ────────────────────────────────────
  private readEvents(): StoredEvent[] {
    try {
      return JSON.parse(localStorage.getItem(LOCAL_ANALYTICS_KEY) ?? '[]') as StoredEvent[];
    } catch {
      return [];
    }
  }
  async trackEvents(batch: AnalyticsEventInput[]) {
    const at = now();
    // 서버와 같은 허용 목록 검사(이름·화면 패턴). 속성은 수집기가 이미 걸러 보냅니다.
    const ok = batch.filter((e) => (EVENT_NAMES as readonly string[]).includes(e.name) && (e.route === null || Object.hasOwn(ROUTE_LABEL, e.route)));
    const list = [...this.readEvents(), ...ok.map((e) => ({ ...e, occurred_at: at, authed: true }))].slice(-5000);
    try {
      localStorage.setItem(LOCAL_ANALYTICS_KEY, JSON.stringify(list));
    } catch {
      /* 저장 공간 부족: 분석만 건너뜁니다 */
    }
  }
  async analyticsReport(from: string, to: string) {
    return computeReport(this.readEvents(), from, to);
  }
  async sendFeedback(category: FeedbackCategory, message: string) {
    const text = message.trim();
    if (text.length < 2 || text.length > 1000) throw new ApiError('입력값을 확인해 주세요.', 'validation');
    await this.write((db) => {
      const list = (db.feedback ??= []);
      if (list.filter((f) => Date.parse(f.created_at) > Date.now() - 86_400_000).length >= 5) throw new ApiError('하루에 5건까지 보낼 수 있습니다. 내일 다시 보내 주세요.', 'validation');
      list.push({ id: uuid(), category, message: text, status: 'new', created_at: now() });
    });
  }
  async listFeedback(status: FeedbackStatus | null) {
    return this.query((db) =>
      (db.feedback ?? [])
        .filter((f) => !status || f.status === status)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((f): FeedbackRow => ({ ...f, display_name: db.profile.display_name })),
    );
  }
  async setFeedbackStatus(id: string, status: FeedbackStatus) {
    await this.write((db) => {
      const f = (db.feedback ?? []).find((x) => x.id === id);
      if (!f) throw new ApiError('글을 찾을 수 없습니다.', 'not_found');
      f.status = status;
    });
  }
}

function shiftDate(iso: string, days: number) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
function discoverScore(r: DiscoverSauna, m: DiscoverMetric): number | null {
  switch (m) {
    case 'visitors': return r.recent_visitors;
    case 'visits': return r.visit_count;
    case 'revisit': return r.revisit_rate;
    case 'rating': return r.rating_count >= DISCOVERY_MIN.ratings ? r.avg_rating : null;
    case 'ratings': return r.rating_count || null;
    default: return r.review_count || null;
  }
}
