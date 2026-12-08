/**
 * Browser-only backend ("로컬 체험 모드").
 *
 * Used when Supabase is not configured, so the app can be tried — and end-to-end tested —
 * without any external service. It mirrors the server rules (sanitized public snapshots,
 * idempotent import, wishlist completion, duplicate checks) but data lives only in this
 * browser's localStorage and is never shared with other users. The UI labels this mode clearly.
 */
import { insideKorea, normalizeAddress, normalizeName, regionFromAddress } from '../domain/normalize';
import { todayLocal } from '../domain/dates';
import { normalizePlan, sanitizeForPublic } from '../floorplan/migrate';
import { emptyPlan } from '../floorplan/types';
import type {
  FloorPlan,
  ImportResult,
  Publication,
  Report,
  Review,
  Sauna,
  SaunaCandidate,
  SaunaDirectoryRow,
  Suggestion,
  UserPlace,
  Visit,
  Wishlist,
} from '../types';
import { ApiError, type AtlasApi, type CandidateAddress, type MyData, type SessionUser } from './types';

const KEY = 'sauna-atlas:local:v1';
const FAIL_KEY = 'sauna-atlas:local:fail-writes'; // test hook: simulate failing writes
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

interface Db {
  profile: { id: string; display_name: string };
  saunas: Sauna[];
  places: Omit<UserPlace, 'sauna'>[];
  visits: Visit[];
  wishlists: Wishlist[];
  plans: FloorPlan[];
  publications: Omit<Publication, 'author' | 'sauna'>[];
  likes: Like[];
  reviews: Omit<Review, 'author'>[];
  reports: Report[];
  suggestions: Suggestion[];
  batches: Batch[];
}

const now = () => new Date().toISOString();
const uuid = () =>
  typeof crypto?.randomUUID === 'function'
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => Math.floor(Math.random() * 16).toString(16));

function emptyDb(): Db {
  return {
    profile: { id: LOCAL_USER.id, display_name: '로컬 사용자' },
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
      return { ...emptyDb(), ...(JSON.parse(raw) as Partial<Db>) };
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
  async getMyProfile() {
    return this.query((db) => db.profile);
  }
  async updateDisplayName(name: string) {
    await this.write((db) => {
      db.profile.display_name = name.trim().slice(0, 30) || db.profile.display_name;
    });
  }
  async deleteAccount() {
    localStorage.removeItem(KEY);
  }

  // ── directory ─────────────────────────────────────────────────────────────
  private directoryRow(db: Db, s: Sauna): SaunaDirectoryRow {
    const pubs = db.publications.filter((p) => p.sauna_id === s.id && p.status === 'published');
    const reviews = db.reviews.filter((r) => r.sauna_id === s.id && r.status === 'published');
    return {
      ...s,
      public_plan_count: pubs.length,
      review_count: reviews.length,
      avg_rating: reviews.length ? Math.round((reviews.reduce((a, r) => a + r.rating, 0) / reviews.length) * 100) / 100 : null,
    };
  }

  async listSaunas(q: { query?: string; category?: string | null; limit?: number; order?: "recent" }) {
    return this.query((db) => {
      const text = q.query?.trim().toLowerCase();
      const norm = normalizeName(text);
      return db.saunas
        .filter((s) => s.visibility === 'public')
        .filter((s) => !q.category || s.category === q.category)
        .filter((s) => !text || s.normalized_name.includes(norm) || (s.address ?? '').toLowerCase().includes(text) || (s.parcel_address ?? '').toLowerCase().includes(text) || (s.region ?? '').includes(text))
        .sort((a, b) => q.order==='recent'?b.created_at.localeCompare(a.created_at):a.name.localeCompare(b.name, 'ko'))
        .slice(0, q.limit ?? 500)
        .map((s) => this.directoryRow(db, s));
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
  async listReviews(saunaId: string) {
    return this.query((db) =>
      db.reviews
        .filter((r) => r.sauna_id === saunaId && r.status === 'published')
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((r) => ({ ...r, author: { display_name: db.profile.display_name } })),
    );
  }

  async upsertReview(saunaId: string, rating: number, content: string | null) {
    await this.write((db) => {
      const r = db.reviews.find((x) => x.sauna_id === saunaId && x.user_id === LOCAL_USER.id);
      if (r) Object.assign(r, { rating, content, updated_at: now() });
      else db.reviews.push({ id: uuid(), sauna_id: saunaId, user_id: LOCAL_USER.id, rating, content, status: 'published', created_at: now(), updated_at: now() });
    });
  }

  async deleteReview(id: string) {
    await this.write((db) => {
      db.reviews = db.reviews.filter((r) => r.id !== id);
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
    if (date > todayLocal(tomorrow)) throw new ApiError('미래 날짜는 방문 예정으로 등록해 주세요.', 'validation');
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
      if (db.wishlists.some((w) => w.user_place_id === place.id && w.status === 'planned')) throw new ApiError('이미 방문 예정에 있는 장소입니다.', 'conflict');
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
      if (!w) throw new ApiError('방문 예정을 찾을 수 없습니다.', 'not_found');
      if (patch.status === 'planned' && db.wishlists.some((x) => x.id !== id && x.user_place_id === w.user_place_id && x.status === 'planned')) {
        throw new ApiError('이미 방문 예정에 있는 장소입니다.', 'conflict');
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
      if (!w) throw new ApiError('방문 예정을 찾을 수 없습니다.', 'not_found');
      if (w.status === 'completed' && w.completed_visit_id) return w.completed_visit_id;
      if (w.status !== 'planned') throw new ApiError('진행 중인 방문 예정이 아닙니다.', 'validation');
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
      for (const p of places) for (const v of p.visits) if (v.date > limit) throw new ApiError('미래 날짜는 방문 예정으로 등록해 주세요.', 'validation');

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
}
