import { createClient, type PostgrestError, type SupabaseClient } from '@supabase/supabase-js';
import { config } from '../config';
import { normalizePlan } from '../floorplan/migrate';
import type { FloorPlan, Publication, Report, Review, Sauna, SaunaDirectoryRow, Suggestion, UserPlace, Visit, Wishlist } from '../types';
import { ApiError, type AtlasApi, type CandidateAddress, type MyData, type SessionUser } from './types';

function toApiError(e: PostgrestError | { message: string; code?: string; status?: number } | null): ApiError {
  if (!e) return new ApiError('알 수 없는 오류가 발생했습니다.');
  const msg = e.message ?? '';
  const code = (e as PostgrestError).code ?? '';
  if (/fetch|network|Failed to fetch|NetworkError/i.test(msg)) return new ApiError('네트워크에 연결할 수 없습니다.', 'network');
  if (code === 'PGRST301' || /JWT|jwt expired|not authenticated/i.test(msg)) return new ApiError('로그인이 만료되었습니다. 다시 로그인해 주세요.', 'auth');
  if (code === '42501' || /permission denied|row-level security/i.test(msg)) return new ApiError('이 작업을 수행할 권한이 없습니다.', 'forbidden');
  if (code === '23505') return new ApiError('이미 등록된 항목입니다.', 'conflict');
  if (code === '23514' || code === '22023' || code === '22P02') {
    if (/future visit/.test(msg)) return new ApiError('미래 날짜는 방문 예정으로 등록해 주세요.', 'validation');
    if (/saunas_location_in_korea/.test(msg)) return new ApiError('좌표가 대한민국 범위를 벗어났습니다. 지도에서 위치를 다시 확인해 주세요.', 'validation');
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
    this.cachedUser = u ? { id: u.id, email: u.email ?? null } : null;
    return this.cachedUser;
  }

  onAuthChange(cb: (user: SessionUser | null) => void) {
    const { data } = this.sb.auth.onAuthStateChange((_evt, session) => {
      const u = session?.user;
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
  }

  async getMyProfile() {
    const id = await this.uid();
    return must(await this.sb.from('profiles').select('id, display_name').eq('id', id).maybeSingle());
  }

  async updateDisplayName(name: string) {
    const id = await this.uid();
    must(await this.sb.from('profiles').update({ display_name: name }).eq('id', id));
  }

  async deleteAccount() {
    must(await this.sb.rpc('delete_my_account'));
    await this.sb.auth.signOut();
  }

  // ── directory ───────────────────────────────────────────────────────────
  async listSaunas(q: { query?: string; category?: string | null; limit?: number; order?: "recent" }) {
    let req = this.sb.from('sauna_directory').select('*').eq('visibility', 'public');
    if (q.category) req = req.eq('category', q.category);
    const text = q.query?.trim();
    if (text) {
      const norm = text.toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
      const safe = text.replace(/[%*,()\\.:"]/g, ' ').trim();
      req = req.or(`normalized_name.ilike.*${norm || safe}*,address.ilike.*${safe}*,parcel_address.ilike.*${safe}*,region.ilike.*${safe}*`);
    }
    return must(await req.order(q.order==='recent'?'created_at':'name',{ascending:q.order!=='recent'}).limit(q.limit ?? 500)) as SaunaDirectoryRow[];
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
  async listReviews(saunaId: string) {
    return must(
      await this.sb.from('reviews').select('*, author:profiles(display_name)').eq('sauna_id', saunaId).eq('status', 'published').order('created_at', { ascending: false }),
    ) as Review[];
  }

  async upsertReview(saunaId: string, rating: number, content: string | null) {
    const uid = await this.uid();
    const existing = must(await this.sb.from('reviews').select('id').eq('sauna_id', saunaId).eq('user_id', uid).maybeSingle()) as { id: string } | null;
    if (existing) must(await this.sb.from('reviews').update({ rating, content }).eq('id', existing.id));
    else must(await this.sb.from('reviews').insert({ sauna_id: saunaId, user_id: uid, rating, content }));
  }

  async deleteReview(id: string) {
    must(await this.sb.from('reviews').delete().eq('id', id));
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
    if (error?.code === '23505') throw new ApiError('이미 방문 예정에 있는 장소입니다.', 'conflict');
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

  async resolveSuggestion(id: string, accept: boolean) {
    must(await this.sb.rpc('resolve_suggestion', { p_suggestion_id: id, p_accept: accept }));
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
