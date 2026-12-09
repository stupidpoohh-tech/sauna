import { createClient, type PostgrestError, type SupabaseClient } from '@supabase/supabase-js';
import { config } from '../config';
import { normalizePlan } from '../floorplan/migrate';
import type { FloorPlan, Publication, Report, Sauna, SaunaDirectoryRow, Suggestion, UserPlace, Visit, Wishlist } from '../types';
import { DEFAULT_PRIVACY, type DiscoverMetric, type DiscoverReview, type DiscoverSauna, type DiscoverSaunaQuery, type PublicReviewQuery, type MyProfile, type MyReview, type PrivacySettings, type ProfilePatch, type ProfilePlace, type ProfilePlan, type ProfileReview, type ProfileSearchRow, type PublicProfile, type PublicReview, type ReviewInput, type ReviewSort } from '../social';
import { ApiError, type AtlasApi, type CandidateAddress, type MyData, type SaunaImpact, type SessionUser } from './types';

import type { AnalyticsEventInput, AnalyticsReport, FeedbackCategory, FeedbackRow, FeedbackStatus } from '../analytics/types';
import { compareFloors, type RecentSharedPlan, type SharedPlan, type SharedPlanRevision, type UploadSharedResult } from '../sharedPlans';
import type { HoursRow, MenuRow, PlaceInfoPayload, PlaceRevision, PriceRow, SaveResult } from '../placeInfo';

function toApiError(e: PostgrestError | { message: string; code?: string; status?: number } | null): ApiError {
  const base = mapApiError(e);
  if (!e || base.detail) return base;
  const code = (e as PostgrestError).code ?? '';
  const detail = [code, e.message].filter(Boolean).join(' · ').slice(0, 200);
  return new ApiError(base.message, base.code, detail || undefined);
}

function mapApiError(e: PostgrestError | { message: string; code?: string; status?: number } | null): ApiError {
  if (!e) return new ApiError('알 수 없는 오류가 발생했습니다.');
  const msg = e.message ?? '';
  const code = (e as PostgrestError).code ?? '';
  if (/fetch|network|Failed to fetch|NetworkError/i.test(msg)) return new ApiError('네트워크에 연결할 수 없습니다.', 'network');
  if (code === 'PGRST301' || /JWT|jwt expired|not authenticated/i.test(msg)) return new ApiError('로그인이 만료되었습니다. 다시 로그인해 주세요.', 'auth');
  // 장소 정보 RPC·트리거는 한국어 안내문을 그대로 돌려줍니다.
  if ((code === '42501' || code === '22023' || code === 'P0002' || code === '54000' || code === '40001') && /[가-힣]/.test(msg)) return new ApiError(msg, code === '42501' ? 'forbidden' : code === 'P0002' ? 'not_found' : code === '40001' ? 'conflict' : 'validation');
  if (code === '42501' || /permission denied|row-level security/i.test(msg)) return new ApiError('이 작업을 수행할 권한이 없습니다.', 'forbidden');
  if (/completed visit required/.test(msg)) return new ApiError('방문 완료 기록이 있는 목욕탕만 평가할 수 있습니다. 먼저 한탕 완료를 기록해 주세요.', 'validation');
  if (/profiles_username_key/.test(msg)) return new ApiError('이미 사용 중인 아이디입니다.', 'conflict');
  if (code === '23505') return new ApiError('이미 등록된 항목입니다.', 'conflict');
  if (code === '23514' || code === '22023' || code === '22P02') {
    if (/future visit/.test(msg)) return new ApiError('미래 날짜는 한탕 계획으로 등록해 주세요.', 'validation');
    if (/saunas_location_in_korea/.test(msg)) return new ApiError('좌표가 대한민국 범위를 벗어났습니다. 지도에서 위치를 다시 확인해 주세요.', 'validation');
    if (/review too long/.test(msg)) return new ApiError('한줄평은 150자 이내로 작성해 주세요.', 'validation');
    if (/profiles_username_format/.test(msg)) return new ApiError('아이디는 영문 소문자·숫자·밑줄(_) 3~20자로 정해 주세요.', 'validation');
    if (/profiles_bio_len/.test(msg)) return new ApiError('자기소개는 80자 이내로 작성해 주세요.', 'validation');
    if (/location must be confirmed/.test(msg)) return new ApiError('장소 위치를 먼저 확정해야 공개할 수 있습니다.', 'validation');
    return new ApiError('입력값을 확인해 주세요.', 'validation');
  }
  if (/hidden by moderator/.test(msg)) return new ApiError('관리자가 비공개 처리한 평면도는 다시 공개할 수 없습니다.', 'forbidden');
  return new ApiError(msg || '요청을 처리하지 못했습니다.');
}

function must<T>(res: { data: T | null; error: PostgrestError | null }): T {
  if (res.error) throw toApiError(res.error);
  return res.data as T;
}

const PLACE_SELECT = '*, sauna:saunas(*)';
// 공동 도면: 올린 사람·마지막 수정한 사람의 표시 이름만 함께 읽습니다(profiles 공개 열).
const SHARED_SELECT = 'id, sauna_id, floor, title, canvas_data, version, created_at, updated_at, creator:profiles!sauna_floor_plans_created_by_fkey(display_name), editor:profiles!sauna_floor_plans_updated_by_fkey(display_name)';
type SharedRow = Omit<SharedPlan, 'created_by_name' | 'updated_by_name'> & { creator: { display_name: string } | null; editor: { display_name: string } | null };
function fixShared({ creator, editor, ...r }: SharedRow): SharedPlan {
  return { ...r, canvas_data: normalizePlan(r.canvas_data), created_by_name: creator?.display_name ?? null, updated_by_name: editor?.display_name ?? null };
}
const PUB_SELECT = '*, author:profiles(display_name), sauna:saunas(id, name, address, category)';

function fixPlan(p: FloorPlan): FloorPlan {
  return { ...p, canvas_data: normalizePlan(p.canvas_data) };
}
function fixPub(p: Publication): Publication {
  return { ...p, public_canvas_data: normalizePlan(p.public_canvas_data) };
}

export class SupabaseApi implements AtlasApi {
  readonly mode = 'supabase' as const;
  private sb: SupabaseClient;
  private cachedUser: SessionUser | null = null;
  /** 분석 전송용(화면을 떠날 때 기다리지 않고 바로 보내야 하므로 동기 값으로 보관) */
  private accessToken: string | null = null;

  constructor() {
    this.sb = createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
    });
  }

  get illustrationClient() { return this.sb; }

  private async uid(): Promise<string> {
    const u = this.cachedUser ?? (await this.getUser());
    if (!u) throw new ApiError('로그인이 필요합니다.', 'auth');
    return u.id;
  }

  // ── auth ────────────────────────────────────────────────────────────────
  async getAccessToken(): Promise<string | null> {
    const { data } = await this.sb.auth.getSession();
    return data.session?.access_token ?? null;
  }

  async getUser(): Promise<SessionUser | null> {
    const { data } = await this.sb.auth.getSession();
    const u = data.session?.user;
    this.accessToken = data.session?.access_token ?? null;
    this.cachedUser = u ? { id: u.id, email: u.email ?? null } : null;
    return this.cachedUser;
  }

  onAuthChange(cb: (user: SessionUser | null) => void) {
    const { data } = this.sb.auth.onAuthStateChange((_evt, session) => {
      const u = session?.user;
      this.accessToken = session?.access_token ?? null;
      this.cachedUser = u ? { id: u.id, email: u.email ?? null } : null;
      cb(this.cachedUser);
    });
    return () => data.subscription.unsubscribe();
  }

  async signUp(email: string, password: string, displayName: string) {
    const { data, error } = await this.sb.auth.signUp({
      email,
      password,
      options: { data: { display_name: displayName }, emailRedirectTo: `${window.location.origin}/auth/login` },
    });
    if (error) throw new ApiError(authMessage(error.message), 'auth');
    return { needsConfirmation: !data.session };
  }

  async signIn(email: string, password: string) {
    const { error } = await this.sb.auth.signInWithPassword({ email, password });
    if (error) throw new ApiError(authMessage(error.message), 'auth');
  }

  async signOut() {
    await this.sb.auth.signOut();
    this.cachedUser = null;
    this.accessToken = null;
  }

  async getMyProfile() {
    await this.uid();
    const rows = must(await this.sb.rpc('get_my_profile')) as MyProfile[];
    return rows[0] ?? null;
  }

  async updateDisplayName(name: string) {
    await this.updateMyProfile({ display_name: name });
  }

  async updateMyProfile(patch: ProfilePatch) {
    const id = await this.uid();
    must(await this.sb.from('profiles').update(patch).eq('id', id));
  }

  async getPrivacy(): Promise<PrivacySettings> {
    const id = await this.uid();
    const row = must(await this.sb.from('profile_privacy_settings').select('*').eq('user_id', id).maybeSingle()) as PrivacySettings | null;
    const out = { ...DEFAULT_PRIVACY };
    for (const k of Object.keys(out) as (keyof PrivacySettings)[]) if (row && typeof row[k] === 'boolean') out[k] = row[k];
    return out;
  }

  async updatePrivacy(patch: Partial<PrivacySettings>) {
    const id = await this.uid();
    // upsert는 user_id까지 UPDATE하려 해 열 권한에 막히므로 갱신 후 없으면 생성합니다.
    const rows = must(await this.sb.from('profile_privacy_settings').update(patch).eq('user_id', id).select('user_id')) as unknown[];
    if (rows.length) return;
    const { error } = await this.sb.from('profile_privacy_settings').insert({ user_id: id, ...patch });
    if (error?.code === '23505') {
      must(await this.sb.from('profile_privacy_settings').update(patch).eq('user_id', id));
      return;
    }
    if (error) throw toApiError(error);
  }

  async deleteAccount() {
    must(await this.sb.rpc('delete_my_account'));
    await this.sb.auth.signOut();
  }

  // ── directory ───────────────────────────────────────────────────────────
  async listSaunas(q: Parameters<AtlasApi['listSaunas']>[0]) {
    let req = this.sb.from('sauna_directory').select('*');
    if (!q.includeHidden) req = req.eq('visibility', 'public');
    if (q.category) req = req.eq('category', q.category);
    // 시설·편의는 '있음'만(AND), 가격대는 OR(같은 뷰의 price_band), 영업 조건은 서버 계산 열
    for (const k of [...(q.features ?? []), ...(q.amenities ?? [])]) req = req.eq(k, 'yes');
    if (q.priceBands?.length) req = req.in('price_band', q.priceBands);
    if (q.openNow) req = req.eq('open_now', true);
    if (q.is24h) req = req.eq('is_24h', true);
    if (q.reservation) req = req.eq('reservation_policy', 'required');
    const text = q.query?.trim();
    if (text) {
      const norm = text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
      const safe = text.replace(/[%*,()\\.:"]/g, ' ').trim();
      req = req.or(`normalized_name.ilike.*${norm || safe}*,address.ilike.*${safe}*,parcel_address.ilike.*${safe}*,region.ilike.*${safe}*`);
    }
    if (q.order === 'recent') req = req.order('created_at', { ascending: false });
    else if (q.order === 'price_asc' || q.order === 'price_desc') req = req.order('bath_price', { ascending: q.order === 'price_asc', nullsFirst: false });
    else if (q.order === 'rating') req = req.order('avg_rating', { ascending: false, nullsFirst: false }).order('review_count', { ascending: false });
    else if (q.order === 'reviews') req = req.order('review_count', { ascending: false }).order('public_review_count', { ascending: false });
    return must(await req.order('name').limit(q.limit ?? 500)) as SaunaDirectoryRow[];
  }

  async getSauna(id: string) {
    return must(await this.sb.from('sauna_directory').select('*').eq('id', id).maybeSingle()) as SaunaDirectoryRow | null;
  }

  async findSaunaCandidates(name: string, lat?: number | null, lng?: number | null, externalId?: string | null, address?: CandidateAddress) {
    return must(
      await this.sb.rpc('find_sauna_candidates', {
        p_name: name,
        p_lat: lat ?? null,
        p_lng: lng ?? null,
        p_external_place_id: externalId ?? null,
        p_address: address?.road ?? null,
        p_parcel_address: address?.parcel ?? null,
      }),
    );
  }

  async createSauna(input: Parameters<AtlasApi['createSauna']>[0]) {
    const created_by = await this.uid();
    return must(
      await this.sb
        .from('saunas')
        .insert({ ...input, created_by, location_status: input.latitude != null ? 'confirmed' : 'unverified', location_source: input.latitude != null ? (input.location_source ?? null) : null })
        .select('*')
        .single(),
    ) as Sauna;
  }

  async updateSauna(id: string, patch: Parameters<AtlasApi['updateSauna']>[1]) {
    const rows = must(await this.sb.from('saunas').update(patch).eq('id', id).select('id'));
    if (!rows.length) throw new ApiError('이 사우나 정보를 직접 수정할 권한이 없습니다. 수정 제안을 이용해 주세요.', 'forbidden');
  }

  async getPlaceInfo(saunaId: string) {
    const [hours, prices, menus] = await Promise.all([
      this.sb.from('sauna_hours').select('id, scope, weekday, seq, status, opens_at, closes_at, last_admission, notes').eq('sauna_id', saunaId).order('scope').order('weekday').order('seq'),
      this.sb.from('sauna_prices').select('id, name, amount, min_amount, max_amount, unit, condition, usage_time, is_representative, notes, verified_at, sort_order').eq('sauna_id', saunaId).order('sort_order'),
      this.sb.from('sauna_menus').select('id, category, name, amount, min_amount, max_amount, unit_label, vendor_type, sale_hours, availability, notes, verified_at, sort_order').eq('sauna_id', saunaId).order('sort_order'),
    ]);
    const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);
    return {
      hours: (must(hours) as HoursRow[]).map((h) => ({ ...h, opens_at: hhmm(h.opens_at), closes_at: hhmm(h.closes_at), last_admission: hhmm(h.last_admission) })),
      prices: must(prices) as PriceRow[],
      menus: must(menus) as MenuRow[],
    };
  }

  async savePlaceInfo(saunaId: string, payload: PlaceInfoPayload) {
    return must(await this.sb.rpc('save_place_info', { p_sauna: saunaId, p_payload: payload })) as SaveResult;
  }

  async listPlaceRevisions(saunaId: string) {
    return (must(await this.sb.rpc('place_revisions', { p_sauna: saunaId, p_limit: 100, p_offset: 0 })) ?? []) as PlaceRevision[];
  }

  async revertPlaceRevision(revisionId: string) {
    return must(await this.sb.rpc('revert_place_revision', { p_revision: revisionId })) as { revision_id: string; later_changes_undone: number };
  }

  // ── 공동 도면 ────────────────────────────────────────────────────────────
  async listSharedPlans(saunaId: string) {
    const rows = must(await this.sb.from('sauna_floor_plans').select(SHARED_SELECT).eq('sauna_id', saunaId).limit(50)) as unknown as SharedRow[];
    return rows.map(fixShared).sort((a, b) => compareFloors(a.floor, b.floor));
  }

  async listRecentSharedPlans(limit: number) {
    const rows = must(
      await this.sb.from('sauna_floor_plans').select(`${SHARED_SELECT}, sauna:saunas(id, name, category)`).order('updated_at', { ascending: false }).limit(limit),
    ) as unknown as (SharedRow & { sauna: RecentSharedPlan['sauna'] })[];
    return rows.map((r) => ({ ...fixShared(r), sauna: r.sauna ?? null }));
  }

  async checkoutSharedPlan(sharedPlanId: string, refresh = false) {
    return must(await this.sb.rpc('checkout_shared_plan', { p_shared: sharedPlanId, p_refresh: refresh })) as string;
  }

  async uploadSharedPlan(planId: string, force = false) {
    return must(await this.sb.rpc('upload_shared_plan', { p_plan: planId, p_force: force })) as UploadSharedResult;
  }

  async listSharedPlanRevisions(sharedPlanId: string) {
    return must(await this.sb.rpc('shared_plan_revisions', { p_shared: sharedPlanId })) as SharedPlanRevision[];
  }

  async revertSharedPlanRevision(revisionId: string) {
    return must(await this.sb.rpc('revert_shared_plan_revision', { p_revision: revisionId })) as { revision_id: string; version: number; later_changes_undone: number };
  }

  // ── publications ────────────────────────────────────────────────────────
  async listPublications(saunaId: string, sort: 'latest' | 'helpful' | 'verified') {
    let req = this.sb.from('floor_plan_publications').select(PUB_SELECT).eq('sauna_id', saunaId).eq('status', 'published');
    if (sort === 'helpful') req = req.order('like_count', { ascending: false }).order('published_at', { ascending: false });
    else if (sort === 'verified') req = req.order('last_verified_at', { ascending: false, nullsFirst: false }).order('published_at', { ascending: false });
    else req = req.order('published_at', { ascending: false });
    return (must(await req.limit(100)) as Publication[]).map(fixPub);
  }

  async listRecentPublications(limit: number) {
    return (
      must(
        await this.sb.from('floor_plan_publications').select(PUB_SELECT).eq('status', 'published').order('published_at', { ascending: false }).limit(limit),
      ) as Publication[]
    ).map(fixPub);
  }

  async getPublication(id: string) {
    const p = must(await this.sb.from('floor_plan_publications').select(PUB_SELECT).eq('id', id).maybeSingle()) as Publication | null;
    return p ? fixPub(p) : null;
  }

  async myLikedPublicationIds(ids: string[]) {
    if (!this.cachedUser || ids.length === 0) return new Set<string>();
    const rows = must(await this.sb.from('floor_plan_likes').select('publication_id').in('publication_id', ids)) as { publication_id: string }[];
    return new Set(rows.map((r) => r.publication_id));
  }

  async setLike(publicationId: string, liked: boolean) {
    const uid = await this.uid();
    if (liked) {
      const { error } = await this.sb.from('floor_plan_likes').insert({ publication_id: publicationId, user_id: uid });
      if (error && error.code !== '23505') throw toApiError(error);
    } else {
      must(await this.sb.from('floor_plan_likes').delete().eq('publication_id', publicationId).eq('user_id', uid));
    }
  }

  async clonePublication(id: string) {
    return must(await this.sb.rpc('clone_publication', { p_publication_id: id })) as string;
  }

  // ── reviews / reports ───────────────────────────────────────────────────
  async listSaunaReviews(saunaId: string, sort: ReviewSort, offset: number, limit = 5) {
    const rows = must(await this.sb.rpc('sauna_reviews', { p_sauna: saunaId, p_sort: sort, p_limit: limit, p_offset: offset })) as (PublicReview & { total_count: number })[];
    return { items: rows, total: Number(rows[0]?.total_count ?? 0) };
  }

  async discoverSaunas(q: DiscoverSaunaQuery) {
    const rows = must(
      await this.sb.rpc('discover_saunas', { p_metric: q.metric, p_period: q.period, p_region: q.region ?? null, p_category: q.category ?? null, p_limit: q.limit ?? 20, p_offset: q.offset ?? 0 }),
    ) as (DiscoverSauna & { total_count: number })[];
    return { items: rows, total: Number(rows[0]?.total_count ?? 0) };
  }

  async discoverMetrics() {
    const rows = must(await this.sb.rpc('discover_metrics')) as { metric: DiscoverMetric; available: boolean }[];
    return Object.fromEntries(rows.map((r) => [r.metric, r.available])) as Record<DiscoverMetric, boolean>;
  }

  async listPublicReviews(q: PublicReviewQuery) {
    const rows = must(
      await this.sb.rpc('public_reviews', { p_sauna: q.saunaId ?? null, p_region: q.region ?? null, p_category: q.category ?? null, p_sort: q.sort, p_text_only: true, p_limit: q.limit ?? 10, p_offset: q.offset ?? 0 }),
    ) as (DiscoverReview & { total_count: number })[];
    return { items: rows, total: Number(rows[0]?.total_count ?? 0) };
  }

  async getMyReview(saunaId: string) {
    const uid = await this.uid();
    return must(await this.sb.from('reviews').select('*').eq('sauna_id', saunaId).eq('user_id', uid).maybeSingle()) as MyReview | null;
  }

  async listMyReviews() {
    const uid = await this.uid();
    return must(await this.sb.from('reviews').select('*, sauna:saunas(id, name, category)').eq('user_id', uid).order('updated_at', { ascending: false })) as MyReview[];
  }

  async saveMyReview(saunaId: string, input: ReviewInput) {
    const uid = await this.uid();
    const body = { content: input.content?.trim() || null, is_rating_public: input.is_rating_public, is_review_public: input.is_review_public };
    const existing = await this.getMyReview(saunaId);
    if (existing) return must(await this.sb.from('reviews').update(body).eq('id', existing.id).select('*').single()) as MyReview;
    const { data, error } = await this.sb.from('reviews').insert({ sauna_id: saunaId, user_id: uid, ...body }).select('*').single();
    if (error?.code === '23505') return must(await this.sb.from('reviews').update(body).eq('sauna_id', saunaId).eq('user_id', uid).select('*').single()) as MyReview;
    if (error) throw toApiError(error);
    return data as MyReview;
  }

  async deleteReview(id: string) {
    must(await this.sb.from('reviews').delete().eq('id', id));
  }

  // ── public profiles ─────────────────────────────────────────────────────
  async getPublicProfile(username: string, preview = false) {
    const rows = must(await this.sb.rpc('public_profile', { p_username: username, p_preview: preview })) as PublicProfile[];
    return rows[0] ?? null;
  }

  async listProfilePlaces(username: string, preview = false) {
    return must(await this.sb.rpc('public_profile_places', { p_username: username, p_preview: preview })) as ProfilePlace[];
  }

  async listProfileReviews(username: string, offset: number, preview = false) {
    const rows = must(await this.sb.rpc('public_profile_reviews', { p_username: username, p_preview: preview, p_limit: 20, p_offset: offset })) as (ProfileReview & { total_count: number })[];
    return { items: rows, total: Number(rows[0]?.total_count ?? 0) };
  }

  async listProfilePlans(username: string, preview = false) {
    const rows = must(await this.sb.rpc('public_profile_plans', { p_username: username, p_preview: preview })) as ProfilePlan[];
    return rows.map((p) => ({ ...p, public_canvas_data: normalizePlan(p.public_canvas_data) }));
  }

  async searchProfiles(query: string, offset: number) {
    const rows = must(await this.sb.rpc('search_profiles', { p_query: query, p_limit: 20, p_offset: offset })) as (ProfileSearchRow & { total_count: number })[];
    return { items: rows, total: Number(rows[0]?.total_count ?? 0) };
  }

  async report(target: string, targetId: string, reason: string, detail: string | null) {
    const uid = await this.uid();
    const { error } = await this.sb.from('reports').insert({ reporter_id: uid, target_type: target, target_id: targetId, reason, detail });
    if (error?.code === '23505') throw new ApiError('이미 신고한 항목입니다. 검토 후 처리됩니다.', 'conflict');
    if (error) throw toApiError(error);
  }

  async suggest(saunaId: string, changes: Record<string, string>, note: string | null) {
    const uid = await this.uid();
    must(await this.sb.from('sauna_suggestions').insert({ sauna_id: saunaId, user_id: uid, changes, note }));
  }

  // ── personal ────────────────────────────────────────────────────────────
  async getMyData(): Promise<MyData> {
    await this.uid();
    const [places, visits, wishlists, plans] = await Promise.all([
      this.sb.from('user_places').select(PLACE_SELECT).order('created_at'),
      this.sb.from('visits').select('*').order('visit_date', { ascending: false }),
      this.sb.from('wishlists').select('*').order('created_at'),
      this.sb.from('floor_plans').select('*').order('sort_order').order('created_at'),
    ]);
    return {
      places: must(places) as UserPlace[],
      visits: must(visits) as Visit[],
      wishlists: must(wishlists) as Wishlist[],
      plans: (must(plans) as FloorPlan[]).map(fixPlan),
    };
  }

  async createPlace(input: Parameters<AtlasApi['createPlace']>[0]) {
    const user_id = await this.uid();
    return must(await this.sb.from('user_places').insert({ ...input, user_id }).select(PLACE_SELECT).single()) as UserPlace;
  }

  async ensurePlaceForSauna(saunaId: string) {
    const uid = await this.uid();
    const found = must(await this.sb.from('user_places').select(PLACE_SELECT).eq('user_id', uid).eq('sauna_id', saunaId).maybeSingle()) as UserPlace | null;
    if (found) return found;
    try {
      return await this.createPlace({ sauna_id: saunaId });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'conflict') {
        return must(await this.sb.from('user_places').select(PLACE_SELECT).eq('user_id', uid).eq('sauna_id', saunaId).single()) as UserPlace;
      }
      throw e;
    }
  }

  async updatePlace(id: string, patch: Record<string, unknown>) {
    must(await this.sb.from('user_places').update(patch).eq('id', id));
  }

  async deletePlace(id: string) {
    must(await this.sb.from('user_places').delete().eq('id', id));
  }

  async linkPlaceToSauna(placeId: string, saunaId: string) {
    return must(await this.sb.rpc('link_place_to_sauna', { p_user_place_id: placeId, p_sauna_id: saunaId })) as string;
  }

  async createVisit(input: Parameters<AtlasApi['createVisit']>[0]) {
    const user_id = await this.uid();
    return must(await this.sb.from('visits').insert({ ...input, user_id }).select('*').single()) as Visit;
  }

  async updateVisit(id: string, patch: Record<string, unknown>) {
    must(await this.sb.from('visits').update(patch).eq('id', id));
  }

  async deleteVisit(id: string) {
    must(await this.sb.from('visits').delete().eq('id', id));
  }

  async createWishlist(input: Parameters<AtlasApi['createWishlist']>[0]) {
    const user_id = await this.uid();
    const { data, error } = await this.sb.from('wishlists').insert({ ...input, user_id }).select('*').single();
    if (error?.code === '23505') throw new ApiError('이미 한탕 계획에 있는 장소입니다.', 'conflict');
    if (error) throw toApiError(error);
    return data as Wishlist;
  }

  async updateWishlist(id: string, patch: Record<string, unknown>) {
    must(await this.sb.from('wishlists').update(patch).eq('id', id));
  }

  async deleteWishlist(id: string) {
    must(await this.sb.from('wishlists').delete().eq('id', id));
  }

  async completeWishlist(id: string, visitDate: string) {
    return must(await this.sb.rpc('complete_wishlist', { p_wishlist_id: id, p_visit_date: visitDate })) as string;
  }

  async getPlan(id: string) {
    const p = must(await this.sb.from('floor_plans').select('*').eq('id', id).maybeSingle()) as FloorPlan | null;
    return p ? fixPlan(p) : null;
  }

  async createPlan(input: Parameters<AtlasApi['createPlan']>[0]) {
    const user_id = await this.uid();
    return fixPlan(must(await this.sb.from('floor_plans').insert({ ...input, user_id }).select('*').single()) as FloorPlan);
  }

  async updatePlan(id: string, patch: Record<string, unknown>) {
    const rows = must(await this.sb.from('floor_plans').update(patch).eq('id', id).select('updated_at')) as { updated_at: string }[];
    if (!rows.length) throw new ApiError('평면도를 찾을 수 없거나 권한이 없습니다.', 'not_found');
    return rows[0];
  }

  async deletePlan(id: string) {
    must(await this.sb.from('floor_plans').delete().eq('id', id));
  }

  async myPublications() {
    const uid = await this.uid();
    return (must(await this.sb.from('floor_plan_publications').select(PUB_SELECT).eq('author_id', uid)) as Publication[]).map(fixPub);
  }

  async publishPlan(planId: string, title: string, description: string | null, lastVerifiedAt: string | null) {
    return must(
      await this.sb.rpc('publish_floor_plan', {
        p_plan_id: planId,
        p_title: title,
        p_description: description,
        p_last_verified_at: lastVerifiedAt,
      }),
    ) as string;
  }

  async unpublish(publicationId: string) {
    must(await this.sb.rpc('unpublish_publication', { p_publication_id: publicationId }));
  }

  async importRecords(sourceHash: string, places: Parameters<AtlasApi['importRecords']>[1]) {
    return must(await this.sb.rpc('import_records', { p_source_hash: sourceHash, p_places: places })) as Awaited<ReturnType<AtlasApi['importRecords']>>;
  }

  // ── admin ───────────────────────────────────────────────────────────────
  async isAdmin() {
    if (!(await this.getUser())) return false;
    return Boolean(must(await this.sb.rpc('is_admin')));
  }

  async listReports(status: 'open' | 'all') {
    let req = this.sb.from('reports').select('*').order('created_at', { ascending: false }).limit(200);
    if (status === 'open') req = req.eq('status', 'open');
    return must(await req) as Report[];
  }

  async resolveReport(id: string, action: string, note?: string) {
    must(await this.sb.rpc('resolve_report', { p_report_id: id, p_action: action, p_note: note ?? null }));
  }

  async listSuggestions() {
    return must(
      await this.sb.from('sauna_suggestions').select('*, sauna:saunas(id, name)').eq('status', 'open').order('created_at', { ascending: false }),
    ) as Suggestion[];
  }

  async adminReportTarget(type: 'profile' | 'review', id: string) {
    return must(await this.sb.rpc('admin_report_target', { p_type: type, p_id: id })) as Record<string, unknown> | null;
  }

  async resolveSuggestion(id: string, accept: boolean) {
    must(await this.sb.rpc('resolve_suggestion', { p_suggestion_id: id, p_accept: accept }));
  }
  // ── 관리자: 장소 숨기기·삭제 ─────────────────────────────────────────────
  async adminSaunaImpact(saunaId: string) {
    return must(await this.sb.rpc('admin_sauna_impact', { p_sauna_id: saunaId })) as SaunaImpact;
  }
  async adminSetSaunaVisibility(saunaId: string, visibility: 'public' | 'hidden') {
    must(await this.sb.rpc('admin_set_sauna_visibility', { p_sauna_id: saunaId, p_visibility: visibility }));
  }
  async adminDeleteSauna(saunaId: string, confirmName: string) {
    return must(await this.sb.rpc('admin_delete_sauna', { p_sauna_id: saunaId, p_confirm_name: confirmName })) as SaunaImpact;
  }

  // ── 사용 분석·개발자에게 하고 싶은 말 ────────────────────────────────────
  async trackEvents(batch: AnalyticsEventInput[], opts: { keepalive: boolean }) {
    const send = (token: string | null) =>
      fetch(`${config.supabaseUrl}/rest/v1/analytics_events`, {
        method: 'POST',
        keepalive: opts.keepalive,
        headers: {
          apikey: config.supabaseAnonKey,
          Authorization: `Bearer ${token ?? config.supabaseAnonKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=minimal',
        },
        body: JSON.stringify(batch),
      });
    const res = await send(this.accessToken);
    // 로그인 토큰이 만료된 경우 비로그인으로 한 번 더 보냅니다.
    if (res.status === 401 && this.accessToken && !opts.keepalive) await send(null);
  }

  async analyticsReport(from: string, to: string): Promise<AnalyticsReport> {
    return must(await this.sb.rpc('analytics_report', { p_from: from, p_to: to })) as AnalyticsReport;
  }

  async sendFeedback(category: FeedbackCategory, message: string) {
    await this.uid();
    must(await this.sb.from('developer_feedback').insert({ category, message }));
  }

  async listFeedback(status: FeedbackStatus | null): Promise<FeedbackRow[]> {
    return (must(await this.sb.rpc('list_developer_feedback', { p_status: status })) as FeedbackRow[]) ?? [];
  }

  async setFeedbackStatus(id: string, status: FeedbackStatus) {
    const rows = must(await this.sb.from('developer_feedback').update({ status }).eq('id', id).select('id')) as { id: string }[];
    if (!rows.length) throw new ApiError('이 작업을 수행할 권한이 없습니다.', 'forbidden');
  }

}

function authMessage(msg: string): string {
  if (/Invalid login credentials/i.test(msg)) return '이메일 또는 비밀번호가 올바르지 않습니다.';
  if (/Email not confirmed/i.test(msg)) return '이메일 인증을 완료한 뒤 로그인해 주세요.';
  if (/already registered|already been registered/i.test(msg)) return '이미 가입된 이메일입니다.';
  if (/Password should be/i.test(msg)) return '비밀번호는 6자 이상이어야 합니다.';
  if (/rate limit/i.test(msg)) return '요청이 많습니다. 잠시 후 다시 시도해 주세요.';
  if (/fetch/i.test(msg)) return '네트워크에 연결할 수 없습니다.';
  return msg;
}
