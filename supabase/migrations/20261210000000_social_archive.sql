-- ============================================================================
-- 소셜 아카이브 (Phase 1B): 장소별 평점·한줄평, 공개 프로필, 공개 설정, 한탕주의자 검색, 신고 확장
--
-- 원칙
--  * 새 테이블을 늘리지 않고 기존 구조를 확장합니다.
--      - 장소별 평가      : 기존 reviews 확장 (사용자×사우나 1건, unique(sauna_id, user_id) 유지)
--      - 개인 장소 평점    : 기존 user_places.rating 이 유일한 원본. reviews.rating 은 트리거로 맞춰 두는 복사본(공개 집계용)
--      - 장소별 공개 설정  : user_places.hidden_from_profile (사용자×사우나 행이 이미 존재)
--      - 한탕 계획/나도 한탕: 기존 wishlists 그대로 사용
--      - 공개 설정         : profile_privacy_settings (소유자 전용, 모두 비공개가 기본값)
--  * 개인 원본(visits, user_places, wishlists, floor_plans)의 RLS는 완화하지 않습니다.
--    타인에게 보이는 값은 아래 SECURITY DEFINER 함수가 공개 설정을 검사한 뒤 허용된 열만 돌려줍니다.
--  * 기존 개인 평점·방문 기록은 자동 공개하지 않습니다. 이전부터 공개 평가(reviews)로 직접 작성한 항목만
--    공개 상태를 유지하며, 완료 방문 기록이 없는 평가는 공개 집계·노출에서 제외됩니다(삭제하지 않음).
-- ============================================================================

begin;

create or replace function public.kst_today()
returns date language sql stable as $$ select (now() at time zone 'Asia/Seoul')::date $$;

-- ----------------------------------------------------------------------------
-- profiles: 공개 아이디·프로필 그림·자기소개·운영 상태
-- ----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists username text,
  add column if not exists avatar_key text not null default 'mascot',
  add column if not exists bio text,
  add column if not exists moderation_status text not null default 'active';

alter table public.profiles
  add constraint profiles_username_format check (username is null or username ~ '^[a-z0-9_]{3,20}$'),
  add constraint profiles_avatar_key check (avatar_key in ('mascot', 'resting', 'duck', 'bucket', 'towel', 'linen')),
  add constraint profiles_bio_len check (bio is null or char_length(bio) <= 80),
  add constraint profiles_moderation check (moderation_status in ('active', 'hidden'));
create unique index if not exists profiles_username_key on public.profiles (username) where username is not null;

-- 열 단위 공개: 닉네임·프로필 그림만 누구나 조회(평면도 작성자 표시 등 기존 기능 유지).
-- 아이디·자기소개·운영 상태는 공개 설정을 검사하는 함수로만 제공합니다.
revoke select on public.profiles from anon, authenticated;
grant select (id, display_name, avatar_key, created_at) on public.profiles to anon, authenticated;
revoke update on public.profiles from authenticated;
grant update (display_name, username, avatar_key, bio) on public.profiles to authenticated;

-- ----------------------------------------------------------------------------
-- profile_privacy_settings: 모든 항목 기본 비공개
-- ----------------------------------------------------------------------------
create table if not exists public.profile_privacy_settings (
  user_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  is_public boolean not null default false,
  is_searchable boolean not null default false,
  show_visited_places boolean not null default false,
  show_total_visit_count boolean not null default false,
  show_place_visit_count boolean not null default false,
  show_ratings boolean not null default false,
  show_reviews boolean not null default false,
  show_public_floorplans boolean not null default false,
  share_activity boolean not null default false,
  updated_at timestamptz not null default now()
);
create trigger profile_privacy_updated_at before update on public.profile_privacy_settings
  for each row execute function public.set_updated_at();
alter table public.profile_privacy_settings enable row level security;
create policy privacy_owner_select on public.profile_privacy_settings for select to authenticated using (user_id = auth.uid());
create policy privacy_owner_insert on public.profile_privacy_settings for insert to authenticated with check (user_id = auth.uid());
create policy privacy_owner_update on public.profile_privacy_settings for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.profile_privacy_settings from anon, authenticated;
grant select on public.profile_privacy_settings to authenticated;
grant insert (user_id, is_public, is_searchable, show_visited_places, show_total_visit_count, show_place_visit_count,
              show_ratings, show_reviews, show_public_floorplans, share_activity)
  on public.profile_privacy_settings to authenticated;
grant update (is_public, is_searchable, show_visited_places, show_total_visit_count, show_place_visit_count,
              show_ratings, show_reviews, show_public_floorplans, share_activity)
  on public.profile_privacy_settings to authenticated;

-- ----------------------------------------------------------------------------
-- user_places: 장소별 '공개 프로필에서 숨기기'
-- ----------------------------------------------------------------------------
alter table public.user_places add column if not exists hidden_from_profile boolean not null default false;

-- ----------------------------------------------------------------------------
-- reviews → 장소별 평가(평점 공개·한줄평 공개 독립, 완료 방문 검증)
-- ----------------------------------------------------------------------------
alter table public.reviews alter column rating drop not null;
alter table public.reviews
  add column if not exists is_rating_public boolean not null default false,
  add column if not exists is_review_public boolean not null default false,
  add column if not exists visit_verified boolean not null default false;

-- 기존 공개 평가는 사용자가 직접 공개로 작성한 것이므로 공개 상태를 유지합니다.
update public.reviews set is_rating_public = rating is not null,
                          is_review_public = coalesce(btrim(content), '') <> '';

-- 개인 장소 평점이 비어 있으면 기존 공개 평가의 평점으로 채웁니다(평점 원본을 하나로).
update public.user_places up set rating = r.rating
  from public.reviews r
 where r.user_id = up.user_id and r.sauna_id = up.sauna_id and up.rating is null and r.rating is not null;

create or replace function public.has_completed_visit(p_user uuid, p_sauna uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.visits v
     where v.user_id = p_user and v.sauna_id = p_sauna and v.visit_date <= public.kst_today()
  )
$$;
revoke all on function public.has_completed_visit(uuid, uuid) from public;

create or replace function public.reviews_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and (new.user_id is distinct from old.user_id or new.sauna_id is distinct from old.sauna_id) then
    raise exception 'review owner and place cannot change' using errcode = '42501';
  end if;
  new.content := nullif(btrim(coalesce(new.content, '')), '');
  if (tg_op = 'INSERT' or new.content is distinct from old.content) and char_length(new.content) > 150 then
    raise exception 'review too long' using errcode = '22023';
  end if;
  -- 평점은 개인 장소 평점(user_places.rating)을 그대로 따릅니다.
  new.rating := (select up.rating from public.user_places up where up.user_id = new.user_id and up.sauna_id = new.sauna_id);
  new.visit_verified := public.has_completed_visit(new.user_id, new.sauna_id);
  if not new.visit_verified and (
       tg_op = 'INSERT'
       or new.content is distinct from old.content
       or (new.is_rating_public and not old.is_rating_public)
       or (new.is_review_public and not old.is_review_public)) then
    raise exception 'completed visit required' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger reviews_before_write before insert or update on public.reviews
  for each row execute function public.reviews_before_write();

-- 기존 평가 행의 평점·방문 검증값을 새 규칙으로 계산(내용이 바뀌지 않으므로 길이 검사 대상 아님)
alter table public.reviews disable trigger reviews_before_write;
update public.reviews r set
  rating = (select up.rating from public.user_places up where up.user_id = r.user_id and up.sauna_id = r.sauna_id),
  visit_verified = public.has_completed_visit(r.user_id, r.sauna_id);
alter table public.reviews enable trigger reviews_before_write;

-- 개인 장소 평점 변경 → 평가 복사본 갱신
create or replace function public.sync_review_rating()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.sauna_id is not null and (new.rating is distinct from old.rating or new.sauna_id is distinct from old.sauna_id) then
    update public.reviews set rating = new.rating where user_id = new.user_id and sauna_id = new.sauna_id;
  end if;
  return new;
end $$;
create trigger user_places_sync_review_rating after update of rating, sauna_id on public.user_places
  for each row execute function public.sync_review_rating();

-- 방문 기록 변경 → 완료 방문 검증 갱신(마지막 방문이 지워지면 공개 집계에서 제외, 평가는 보존)
create or replace function public.sync_review_visit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE', 'DELETE') and old.sauna_id is not null then
    update public.reviews set visit_verified = public.has_completed_visit(old.user_id, old.sauna_id)
     where user_id = old.user_id and sauna_id = old.sauna_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') and new.sauna_id is not null then
    update public.reviews set visit_verified = public.has_completed_visit(new.user_id, new.sauna_id)
     where user_id = new.user_id and sauna_id = new.sauna_id;
  end if;
  return null;
end $$;
create trigger visits_sync_review after insert or update or delete on public.visits
  for each row execute function public.sync_review_visit();

-- 개인 원본처럼 소유자·관리자만 행을 직접 읽습니다. 공개 조회는 sauna_reviews() 등 함수로만.
drop policy if exists reviews_select on public.reviews;
create policy reviews_select on public.reviews for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
revoke all on public.reviews from anon, authenticated;
grant select on public.reviews to authenticated;
grant insert (sauna_id, user_id, content, is_rating_public, is_review_public) on public.reviews to authenticated;
grant update (content, is_rating_public, is_review_public) on public.reviews to authenticated;
grant delete on public.reviews to authenticated;

-- ----------------------------------------------------------------------------
-- 공개 평점 집계: 공개 동의 + 운영 허용 + 완료 방문 검증된 평가만, 사용자당 1건
-- ----------------------------------------------------------------------------
create or replace function public.sauna_review_stats(p_sauna uuid)
returns table (rating_count int, avg_rating double precision, review_text_count int)
language sql stable security definer set search_path = public as $$
  select count(*) filter (where r.is_rating_public and r.rating is not null)::int,
         round((avg(r.rating) filter (where r.is_rating_public and r.rating is not null))::numeric, 1)::float8,
         count(*) filter (where r.is_review_public and r.content is not null)::int
    from public.reviews r
   where r.sauna_id = p_sauna and r.status = 'published' and r.visit_verified
$$;
revoke all on function public.sauna_review_stats(uuid) from public;
grant execute on function public.sauna_review_stats(uuid) to anon, authenticated;

drop view if exists public.sauna_directory;
create view public.sauna_directory with (security_invoker = true) as
select s.*,
       coalesce(p.plan_count, 0)::int as public_plan_count,
       coalesce(r.rating_count, 0)::int as review_count,
       r.avg_rating,
       coalesce(r.review_text_count, 0)::int as public_review_count
  from public.saunas s
  left join lateral (
    select count(*) as plan_count from public.floor_plan_publications fp
     where fp.sauna_id = s.id and fp.status = 'published'
  ) p on true
  left join lateral public.sauna_review_stats(s.id) r on true;
revoke all on public.sauna_directory from anon, authenticated;
grant select on public.sauna_directory to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 공개 조회 함수 (SECURITY DEFINER: 공개 설정 검사 후 허용된 열만 반환)
-- ----------------------------------------------------------------------------
-- 내부용: 아이디로 조회 가능한 사용자. 본인 미리보기(p_preview)와 관리자는 비공개여도 조회 가능.
create or replace function public.profile_viewable(p_username text, p_preview boolean)
returns uuid language sql stable security definer set search_path = public as $$
  select p.id from public.profiles p
    left join public.profile_privacy_settings ps on ps.user_id = p.id
   where p.username = lower(btrim(p_username))
     and ((coalesce(ps.is_public, false) and p.moderation_status = 'active')
          or (p_preview and p.id = auth.uid())
          or public.is_admin())
$$;
revoke all on function public.profile_viewable(text, boolean) from public;

-- 내부용: 공개 도감 장소(완료 방문 + 공개 사우나 + 숨김 아님)
create or replace function public.profile_collected_count(p_user uuid)
returns int language sql stable security definer set search_path = public as $$
  select count(distinct up.sauna_id)::int
    from public.user_places up join public.saunas s on s.id = up.sauna_id and s.visibility = 'public'
   where up.user_id = p_user and not up.hidden_from_profile
     and exists (select 1 from public.visits v where v.user_place_id = up.id and v.visit_date <= public.kst_today())
$$;
revoke all on function public.profile_collected_count(uuid) from public;

create or replace function public.get_my_profile()
returns table (id uuid, display_name text, username text, avatar_key text, bio text, moderation_status text)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, p.username, p.avatar_key, p.bio, p.moderation_status
    from public.profiles p where p.id = auth.uid()
$$;
revoke all on function public.get_my_profile() from public;
grant execute on function public.get_my_profile() to authenticated;

create or replace function public.public_profile(p_username text, p_preview boolean default false)
returns table (
  id uuid, username text, display_name text, avatar_key text, bio text, is_public boolean, is_me boolean,
  moderation_status text,
  show_visited_places boolean, show_place_visit_count boolean, show_ratings boolean, show_reviews boolean, show_public_floorplans boolean,
  total_visits int, collected_count int, review_count int, plan_count int
) language sql stable security definer set search_path = public as $$
  with u as (select public.profile_viewable(p_username, p_preview) as uid)
  select p.id, p.username, p.display_name, p.avatar_key, p.bio,
         coalesce(ps.is_public, false), p.id = auth.uid(), p.moderation_status,
         coalesce(ps.show_visited_places, false), coalesce(ps.show_place_visit_count, false),
         coalesce(ps.show_ratings, false), coalesce(ps.show_reviews, false), coalesce(ps.show_public_floorplans, false),
         case when ps.show_total_visit_count then (
           select count(*)::int from public.visits v join public.user_places up on up.id = v.user_place_id
            where v.user_id = p.id and not up.hidden_from_profile and v.visit_date <= public.kst_today()) end,
         case when ps.show_visited_places then public.profile_collected_count(p.id) end,
         case when ps.show_reviews then (
           select count(*)::int from public.reviews r
            where r.user_id = p.id and r.status = 'published' and r.visit_verified and r.is_review_public and r.content is not null
              and not exists (select 1 from public.user_places up where up.user_id = p.id and up.sauna_id = r.sauna_id and up.hidden_from_profile)) end,
         case when ps.show_public_floorplans then (
           select count(*)::int from public.floor_plan_publications fp
            where fp.author_id = p.id and fp.status = 'published'
              and not exists (select 1 from public.user_places up where up.user_id = p.id and up.sauna_id = fp.sauna_id and up.hidden_from_profile)) end
    from u join public.profiles p on p.id = u.uid
    left join public.profile_privacy_settings ps on ps.user_id = p.id
$$;
revoke all on function public.public_profile(text, boolean) from public;
grant execute on function public.public_profile(text, boolean) to anon, authenticated;

-- 공개 도감·지도: 방문 날짜·순서는 반환하지 않습니다(이름순).
create or replace function public.public_profile_places(p_username text, p_preview boolean default false)
returns table (
  sauna_id uuid, name text, category text, region text, address text, latitude double precision, longitude double precision,
  visit_count int, rating smallint
) language sql stable security definer set search_path = public as $$
  select s.id, s.name, s.category, s.region, s.address, s.latitude, s.longitude,
         case when ps.show_place_visit_count then
           (select count(*)::int from public.visits v where v.user_place_id = up.id and v.visit_date <= public.kst_today()) end,
         case when ps.show_ratings then
           (select r.rating from public.reviews r where r.user_id = up.user_id and r.sauna_id = s.id
               and r.status = 'published' and r.visit_verified and r.is_rating_public) end
    from public.user_places up
    join public.profile_privacy_settings ps on ps.user_id = up.user_id and ps.show_visited_places
    join public.saunas s on s.id = up.sauna_id and s.visibility = 'public'
   where up.user_id = public.profile_viewable(p_username, p_preview)
     and not up.hidden_from_profile
     and exists (select 1 from public.visits v where v.user_place_id = up.id and v.visit_date <= public.kst_today())
   order by s.name
   limit 2000
$$;
revoke all on function public.public_profile_places(text, boolean) from public;
grant execute on function public.public_profile_places(text, boolean) to anon, authenticated;

create or replace function public.public_profile_reviews(p_username text, p_preview boolean default false, p_limit int default 20, p_offset int default 0)
returns table (
  id uuid, sauna_id uuid, sauna_name text, category text, region text, rating smallint, content text,
  created_at timestamptz, updated_at timestamptz, total_count bigint
) language sql stable security definer set search_path = public as $$
  select r.id, s.id, s.name, s.category, s.region,
         case when ps.show_ratings and r.is_rating_public then r.rating end,
         r.content, r.created_at, r.updated_at, count(*) over ()
    from public.reviews r
    join public.profile_privacy_settings ps on ps.user_id = r.user_id and ps.show_reviews
    join public.saunas s on s.id = r.sauna_id and s.visibility = 'public'
   where r.user_id = public.profile_viewable(p_username, p_preview)
     and r.status = 'published' and r.visit_verified and r.is_review_public and r.content is not null
     and not exists (select 1 from public.user_places up where up.user_id = r.user_id and up.sauna_id = r.sauna_id and up.hidden_from_profile)
   order by r.updated_at desc, r.id
   limit least(greatest(coalesce(p_limit, 20), 1), 50) offset greatest(coalesce(p_offset, 0), 0)
$$;
revoke all on function public.public_profile_reviews(text, boolean, int, int) from public;
grant execute on function public.public_profile_reviews(text, boolean, int, int) to anon, authenticated;

create or replace function public.public_profile_plans(p_username text, p_preview boolean default false)
returns table (
  id uuid, sauna_id uuid, sauna_name text, category text, title text, floor text, zone text,
  public_canvas_data jsonb, published_at timestamptz, created_at timestamptz, like_count int
) language sql stable security definer set search_path = public as $$
  select fp.id, s.id, s.name, s.category, fp.title, fp.floor, fp.zone, fp.public_canvas_data, fp.published_at, fp.created_at, fp.like_count
    from public.floor_plan_publications fp
    join public.profile_privacy_settings ps on ps.user_id = fp.author_id and ps.show_public_floorplans
    join public.saunas s on s.id = fp.sauna_id and s.visibility = 'public'
   where fp.author_id = public.profile_viewable(p_username, p_preview)
     and fp.status = 'published'
     and not exists (select 1 from public.user_places up where up.user_id = fp.author_id and up.sauna_id = fp.sauna_id and up.hidden_from_profile)
   order by fp.published_at desc
   limit 200
$$;
revoke all on function public.public_profile_plans(text, boolean) from public;
grant execute on function public.public_profile_plans(text, boolean) to anon, authenticated;

-- 한탕주의자 검색: 공개 + 검색 노출 동의 + 운영 허용 사용자만. 아이디(앞부분)·닉네임만 검색, 이메일 등은 대상이 아님.
create or replace function public.search_profiles(p_query text, p_limit int default 20, p_offset int default 0)
returns table (
  id uuid, username text, display_name text, avatar_key text, bio text, collected_count int, review_count int, total_count bigint
) language sql stable security definer set search_path = public as $$
  with q as (
    select lower(btrim(coalesce(p_query, ''))) as t,
           replace(replace(replace(lower(btrim(coalesce(p_query, ''))), '\', '\\'), '%', '\%'), '_', '\_') as esc
  )
  select p.id, p.username, p.display_name, p.avatar_key, p.bio,
         case when ps.show_visited_places then public.profile_collected_count(p.id) end,
         case when ps.show_reviews then (
           select count(*)::int from public.reviews r
            where r.user_id = p.id and r.status = 'published' and r.visit_verified and r.is_review_public and r.content is not null
              and not exists (select 1 from public.user_places up where up.user_id = p.id and up.sauna_id = r.sauna_id and up.hidden_from_profile)) end,
         count(*) over ()
    from q, public.profiles p
    join public.profile_privacy_settings ps on ps.user_id = p.id and ps.is_public and ps.is_searchable
   where char_length(q.t) between 2 and 30
     and p.moderation_status = 'active' and p.username is not null
     and (p.username like q.esc || '%' or lower(p.display_name) like '%' || q.esc || '%')
   order by (p.username = q.t) desc, (lower(p.display_name) = q.t) desc, p.display_name, p.id
   limit least(greatest(coalesce(p_limit, 20), 1), 20) offset greatest(coalesce(p_offset, 0), 0)
$$;
revoke all on function public.search_profiles(text, int, int) from public;
grant execute on function public.search_profiles(text, int, int) to anon, authenticated;

-- 목욕탕 상세의 공개 평가 목록
create or replace function public.sauna_reviews(p_sauna uuid, p_sort text default 'latest', p_limit int default 5, p_offset int default 0)
returns table (
  id uuid, rating smallint, content text, created_at timestamptz, updated_at timestamptz,
  author_name text, author_avatar text, author_username text, author_collected int, is_mine boolean, total_count bigint
) language sql stable security definer set search_path = public as $$
  select r.id,
         case when r.is_rating_public then r.rating end,
         case when r.is_review_public then r.content end,
         r.created_at, r.updated_at, p.display_name, p.avatar_key,
         case when ps.is_public and p.moderation_status = 'active' then p.username end,
         case when ps.is_public and ps.show_visited_places and p.moderation_status = 'active' then public.profile_collected_count(p.id) end,
         r.user_id = auth.uid(),
         count(*) over ()
    from public.reviews r
    join public.profiles p on p.id = r.user_id
    left join public.profile_privacy_settings ps on ps.user_id = r.user_id
   where r.sauna_id = p_sauna
     and exists (select 1 from public.saunas s where s.id = p_sauna and s.visibility = 'public')
     and r.status = 'published' and r.visit_verified
     and ((r.is_rating_public and r.rating is not null) or (r.is_review_public and r.content is not null))
   order by
     case when p_sort = 'rating_high' then (case when r.is_rating_public then r.rating end) end desc nulls last,
     case when p_sort = 'rating_low' then (case when r.is_rating_public then r.rating end) end asc nulls last,
     r.updated_at desc, r.id
   limit least(greatest(coalesce(p_limit, 5), 1), 50) offset greatest(coalesce(p_offset, 0), 0)
$$;
revoke all on function public.sauna_reviews(uuid, text, int, int) from public;
grant execute on function public.sauna_reviews(uuid, text, int, int) to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 신고 확장(공개 프로필, 욕설·비방) + 운영 조치 이력
-- ----------------------------------------------------------------------------
alter table public.reports drop constraint if exists reports_target_type_check;
alter table public.reports add constraint reports_target_type_check
  check (target_type in ('publication', 'review', 'sauna', 'profile'));
alter table public.reports drop constraint if exists reports_reason_check;
alter table public.reports add constraint reports_reason_check
  check (reason in ('abuse', 'inaccurate', 'privacy', 'security', 'inappropriate', 'spam', 'closed', 'duplicate', 'other'));

create table if not exists public.moderation_actions (
  id uuid primary key default gen_random_uuid(),
  report_id uuid references public.reports (id) on delete set null,
  target_type text not null,
  target_id uuid not null,
  action text not null check (action in ('hide_target', 'restore_target', 'dismiss')),
  note text check (char_length(note) <= 200),
  actor_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.moderation_actions enable row level security;
create policy moderation_actions_admin on public.moderation_actions for select to authenticated using (public.is_admin());
revoke all on public.moderation_actions from anon, authenticated;
grant select on public.moderation_actions to authenticated;

create or replace function public.resolve_report(p_report_id uuid, p_action text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_r public.reports%rowtype;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  select * into v_r from public.reports where id = p_report_id for update;
  if not found then raise exception 'report not found' using errcode = '22023'; end if;
  if p_action = 'hide_target' then
    if v_r.target_type = 'publication' then
      update public.floor_plan_publications set status = 'hidden' where id = v_r.target_id;
    elsif v_r.target_type = 'review' then
      update public.reviews set status = 'hidden' where id = v_r.target_id;
    elsif v_r.target_type = 'sauna' then
      update public.saunas set visibility = 'hidden' where id = v_r.target_id;
    elsif v_r.target_type = 'profile' then
      update public.profiles set moderation_status = 'hidden' where id = v_r.target_id;
    end if;
    update public.reports set status = 'resolved', resolution = coalesce(p_note, 'hidden'),
           resolved_at = now(), resolved_by = auth.uid()
     where target_type = v_r.target_type and target_id = v_r.target_id and status = 'open';
  elsif p_action = 'restore_target' then
    if v_r.target_type = 'publication' then
      update public.floor_plan_publications set status = 'unpublished' where id = v_r.target_id and status = 'hidden';
    elsif v_r.target_type = 'review' then
      update public.reviews set status = 'published' where id = v_r.target_id;
    elsif v_r.target_type = 'sauna' then
      update public.saunas set visibility = 'public' where id = v_r.target_id;
    elsif v_r.target_type = 'profile' then
      update public.profiles set moderation_status = 'active' where id = v_r.target_id;
    end if;
    update public.reports set resolution = coalesce(p_note, 'restored'), resolved_at = now(), resolved_by = auth.uid()
     where id = p_report_id;
  elsif p_action = 'dismiss' then
    update public.reports set status = 'dismissed', resolution = p_note, resolved_at = now(), resolved_by = auth.uid()
     where id = p_report_id;
  else
    raise exception 'unknown action' using errcode = '22023';
  end if;
  insert into public.moderation_actions (report_id, target_type, target_id, action, note, actor_id)
  values (v_r.id, v_r.target_type, v_r.target_id, p_action, left(p_note, 200), auth.uid());
end $$;
revoke all on function public.resolve_report(uuid, text, text) from public;
grant execute on function public.resolve_report(uuid, text, text) to authenticated;

-- 관리자: 신고 대상 확인용(프로필은 아이디·소개가 열 권한으로 막혀 있어 별도 함수)
create or replace function public.admin_report_target(p_type text, p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  if p_type = 'profile' then
    return (select jsonb_build_object('display_name', display_name, 'username', username, 'bio', bio, 'status', moderation_status)
              from public.profiles where id = p_id);
  elsif p_type = 'review' then
    return (select jsonb_build_object('content', r.content, 'rating', r.rating, 'status', r.status, 'sauna_id', r.sauna_id,
                                      'sauna_name', s.name, 'author', p.display_name)
              from public.reviews r join public.saunas s on s.id = r.sauna_id join public.profiles p on p.id = r.user_id
             where r.id = p_id);
  end if;
  return null;
end $$;
revoke all on function public.admin_report_target(text, uuid) from public;
grant execute on function public.admin_report_target(text, uuid) to authenticated;

revoke all on function public.kst_today() from public;
grant execute on function public.kst_today() to anon, authenticated;

commit;
