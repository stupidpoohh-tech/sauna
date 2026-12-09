-- ============================================================================
-- 탕방 (Phase 1.5): 장소 중심 발견 콘텐츠
--
-- 원칙
--  * 개인 원본(visits, user_places, reviews, profile_privacy_settings)의 RLS·권한은 바꾸지 않습니다.
--  * 방문 기반 통계는 '목욕탕 방문 통계 집계 참여'(share_visit_stats)에 명시적으로 동의한 사용자만 포함합니다.
--    기존·신규 사용자 모두 기본값은 미동의입니다. 동의 이전에 기록한 방문은 별도 선택(visit_stats_include_past)이 있어야 포함합니다.
--  * 집계 결과는 저장하지 않고 조회할 때마다 계산합니다. 동의 철회·기록 삭제·장소 숨김·계정 삭제가 다음 조회에 바로 반영됩니다.
--  * 방문 기반 값(방문자 수·방문 기록 수·재방문율)은 장소별 고유 참여자가 최소 인원(기본 5명) 이상일 때만 반환하고,
--    미달이면 0이 아니라 NULL로 돌려주며 방문 기반 순위에서 제외합니다.
--  * 반환값은 장소 단위 집계뿐입니다. 사용자 ID, 방문 날짜·시간, 사용자별 기여도는 반환하지 않습니다.
--    기간은 고정 값(7d/30d/all)만 받아 임의 날짜 범위를 반복 조회해 개인 활동을 추정하기 어렵게 합니다.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 공개 설정: 방문 통계 집계 참여 (공개 프로필과 별개)
-- ----------------------------------------------------------------------------
alter table public.profile_privacy_settings
  add column if not exists share_visit_stats boolean not null default false,
  add column if not exists visit_stats_include_past boolean not null default false,
  add column if not exists visit_stats_since timestamptz;

-- 동의 시각은 서버가 기록합니다(클라이언트 값 무시). 철회하면 시각과 '이전 기록 포함'을 함께 지웁니다.
create or replace function public.privacy_stats_consent()
returns trigger language plpgsql as $$
begin
  if new.share_visit_stats then
    if tg_op = 'INSERT' or not old.share_visit_stats then new.visit_stats_since := now();
    else new.visit_stats_since := old.visit_stats_since;
    end if;
  else
    new.visit_stats_since := null;
    new.visit_stats_include_past := false;
  end if;
  return new;
end $$;
drop trigger if exists profile_privacy_stats_consent on public.profile_privacy_settings;
create trigger profile_privacy_stats_consent before insert or update on public.profile_privacy_settings
  for each row execute function public.privacy_stats_consent();

grant insert (share_visit_stats, visit_stats_include_past) on public.profile_privacy_settings to authenticated;
grant update (share_visit_stats, visit_stats_include_past) on public.profile_privacy_settings to authenticated;

-- ----------------------------------------------------------------------------
-- 탕방 운영 설정(단일 행). 최소 인원은 기준보다 낮출 수 없고 더 보수적으로만 올릴 수 있습니다.
-- ----------------------------------------------------------------------------
create table if not exists public.discovery_settings (
  id boolean primary key default true check (id),
  min_visitors int not null default 5 check (min_visitors >= 5),
  min_ratings int not null default 3 check (min_ratings >= 1),
  updated_at timestamptz not null default now()
);
insert into public.discovery_settings (id) values (true) on conflict (id) do nothing;
alter table public.discovery_settings enable row level security;
create policy discovery_settings_admin_select on public.discovery_settings for select to authenticated using (public.is_admin());
create policy discovery_settings_admin_update on public.discovery_settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.discovery_settings from anon, authenticated;
grant select on public.discovery_settings to authenticated;
grant update (min_visitors, min_ratings) on public.discovery_settings to authenticated;

-- 시·도 약칭(클라이언트 src/lib/domain/normalize.ts provinceOf(regionFromAddress)와 같은 규칙)
create or replace function public.province_of(p_region text, p_address text)
returns text language sql immutable as $$
  with t as (select split_part(btrim(coalesce(nullif(btrim(p_region), ''), p_address, '')), ' ', 1) as w)
  select case
    when w = '' then null
    when w ~ '^서울(특별시|시)?$' then '서울'      when w ~ '^부산(광역시|시)?$' then '부산'
    when w ~ '^대구(광역시|시)?$' then '대구'      when w ~ '^인천(광역시|시)?$' then '인천'
    when w ~ '^광주(광역시)?$' then '광주'         when w ~ '^대전(광역시|시)?$' then '대전'
    when w ~ '^울산(광역시|시)?$' then '울산'      when w ~ '^세종(특별자치시|시)?$' then '세종'
    when w ~ '^경기(도)?$' then '경기'             when w ~ '^강원(특별자치도|도)?$' then '강원'
    when w ~ '^충(청)?북(도)?$' then '충북'        when w ~ '^충(청)?남(도)?$' then '충남'
    when w ~ '^(전(라)?북(도)?|전북특별자치도)$' then '전북' when w ~ '^전(라)?남(도)?$' then '전남'
    when w ~ '^경(상)?북(도)?$' then '경북'        when w ~ '^경(상)?남(도)?$' then '경남'
    when w ~ '^제주(특별자치도|도)?$' then '제주'
    else w end
  from t
$$;
grant execute on function public.province_of(text, text) to anon, authenticated;

-- 집계용 조회 패턴(사우나별 방문, 기간)에 맞춘 인덱스
create index if not exists visits_sauna_date_idx on public.visits (sauna_id, visit_date) where sauna_id is not null;

-- ----------------------------------------------------------------------------
-- 장소 단위 공개 통계 (SECURITY DEFINER: 개인 원본을 읽되 장소 단위 집계만 반환)
-- p_metric: visitors(기간 고유 방문자) | visits(기간 방문 기록) | revisit(재방문율, 전체 기간)
--           | rating(공개 평균, 최소 평가 인원) | ratings(공개 평가 수) | reviews(공개 한줄평 수)
-- ----------------------------------------------------------------------------
create or replace function public.discover_saunas(
  p_metric text default 'visitors', p_period text default '30d',
  p_region text default null, p_category text default null,
  p_limit int default 20, p_offset int default 0)
returns table (
  sauna_id uuid, name text, category text, region text, address text, created_at timestamptz,
  recent_visitors int, visit_count int, revisit_rate int,
  avg_rating double precision, rating_count int, review_count int, total_count bigint
) language plpgsql stable security definer set search_path = public as $$
declare
  v_from date;
  v_min_visitors int;
  v_min_ratings int;
begin
  if p_metric is null or p_metric not in ('visitors', 'visits', 'revisit', 'rating', 'ratings', 'reviews') then
    raise exception 'invalid metric' using errcode = '22023';
  end if;
  if p_period is null or p_period not in ('7d', '30d', 'all') then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  if p_category is not null and p_category not in ('bathhouse', 'sauna', 'jjimjilbang', 'hot_spring', 'private_sauna', 'hanjeungmak', 'other') then
    raise exception 'invalid category' using errcode = '22023';
  end if;
  select greatest(ds.min_visitors, 5), greatest(ds.min_ratings, 1) into v_min_visitors, v_min_ratings
    from public.discovery_settings ds where ds.id;
  v_min_visitors := coalesce(v_min_visitors, 5);
  v_min_ratings := coalesce(v_min_ratings, 3);
  v_from := case p_period when '7d' then public.kst_today() - 6 when '30d' then public.kst_today() - 29 end;

  return query
  with ev as (            -- 집계 가능한 완료 방문
    select v.user_id, v.sauna_id, v.visit_date
      from public.visits v
      join public.user_places up on up.id = v.user_place_id
      join public.profile_privacy_settings ps on ps.user_id = v.user_id
     where ps.share_visit_stats
       and (ps.visit_stats_include_past or v.created_at >= ps.visit_stats_since)
       and v.sauna_id is not null
       and v.visit_date <= public.kst_today()
       and not up.hidden_from_profile
  ), per_user as (
    select ev.sauna_id, ev.user_id, count(*) as n,
           count(*) filter (where v_from is null or ev.visit_date >= v_from) as n_period
      from ev group by ev.sauna_id, ev.user_id
  ), per_sauna as (
    select pu.sauna_id,
           count(*) filter (where pu.n_period > 0) as period_users,
           sum(pu.n_period) as period_visits,
           count(*) as all_users,
           count(*) filter (where pu.n >= 2) as revisit_users
      from per_user pu group by pu.sauna_id
  ), base as (
    select s.id, s.name, s.category, s.region, s.address, s.created_at,
           case when ps.period_users >= v_min_visitors then ps.period_users::int end as vis,
           case when ps.period_users >= v_min_visitors then ps.period_visits::int end as cnt,
           case when ps.all_users >= v_min_visitors then round(100.0 * ps.revisit_users / ps.all_users)::int end as rr,
           st.avg_rating, st.rating_count, st.review_text_count
      from public.saunas s
      left join per_sauna ps on ps.sauna_id = s.id
      left join lateral public.sauna_review_stats(s.id) st on true
     where s.visibility = 'public'
       and s.operating_status not in ('closed', 'relocated')
       and (p_category is null or s.category = p_category)
       and (p_region is null or public.province_of(s.region, s.address) = p_region)
  ), ranked as (
    select b.*, case p_metric
             when 'visitors' then b.vis::float8 when 'visits' then b.cnt::float8 when 'revisit' then b.rr::float8
             when 'rating' then case when b.rating_count >= v_min_ratings then b.avg_rating end
             when 'ratings' then nullif(b.rating_count, 0)::float8
             else nullif(b.review_text_count, 0)::float8 end as score
      from base b
  )
  select r.id, r.name, r.category, r.region, r.address, r.created_at,
         r.vis, r.cnt, r.rr,
         case when r.rating_count > 0 then r.avg_rating end, coalesce(r.rating_count, 0), coalesce(r.review_text_count, 0),
         count(*) over ()
    from ranked r
   where r.score is not null
   order by r.score desc, r.rating_count desc nulls last, r.id
   limit least(greatest(coalesce(p_limit, 20), 1), 50) offset greatest(coalesce(p_offset, 0), 0);
end $$;
revoke all on function public.discover_saunas(text, text, text, text, int, int) from public;
grant execute on function public.discover_saunas(text, text, text, text, int, int) to anon, authenticated;

-- 어떤 기준이 지금 운영 가능한지(데이터가 없는 기준은 화면에 표시하지 않기 위해)
create or replace function public.discover_metrics()
returns table (metric text, available boolean)
language sql stable security definer set search_path = public as $$
  select m, exists (select 1 from public.discover_saunas(m, case when m in ('visitors', 'visits') then '30d' else 'all' end, null, null, 1, 0))
    from unnest(array['visitors', 'visits', 'revisit', 'rating', 'ratings', 'reviews']) as m
$$;
revoke all on function public.discover_metrics() from public;
grant execute on function public.discover_metrics() to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 공개 평가 목록(전체 목욕탕). 목욕탕 상세의 sauna_reviews 도 이 함수를 씁니다(같은 공개 규칙 한 곳).
-- 정렬: latest = 수정일 최신, rating_high/low = 공개 평점(평점 없는 한줄평은 항상 뒤), 이후 수정일·id
-- ----------------------------------------------------------------------------
create or replace function public.public_reviews(
  p_sauna uuid default null, p_region text default null, p_category text default null,
  p_sort text default 'latest', p_text_only boolean default true,
  p_limit int default 10, p_offset int default 0)
returns table (
  id uuid, sauna_id uuid, sauna_name text, sauna_category text, sauna_region text, sauna_address text,
  rating smallint, content text, created_at timestamptz, updated_at timestamptz,
  author_name text, author_avatar text, author_username text, author_collected int, is_mine boolean, total_count bigint
) language sql stable security definer set search_path = public as $$
  select r.id, s.id, s.name, s.category, s.region, s.address,
         case when r.is_rating_public then r.rating end,
         case when r.is_review_public then r.content end,
         r.created_at, r.updated_at, p.display_name, p.avatar_key,
         case when ps.is_public and p.moderation_status = 'active' then p.username end,
         case when ps.is_public and ps.show_visited_places and p.moderation_status = 'active' then public.profile_collected_count(p.id) end,
         r.user_id = auth.uid(),
         count(*) over ()
    from public.reviews r
    join public.saunas s on s.id = r.sauna_id and s.visibility = 'public'
    join public.profiles p on p.id = r.user_id
    left join public.profile_privacy_settings ps on ps.user_id = r.user_id
   where (p_sauna is null or r.sauna_id = p_sauna)
     and (p_category is null or s.category = p_category)
     and (p_region is null or public.province_of(s.region, s.address) = p_region)
     and r.status = 'published' and r.visit_verified
     and (case when coalesce(p_text_only, true) then r.is_review_public and r.content is not null
               else (r.is_rating_public and r.rating is not null) or (r.is_review_public and r.content is not null) end)
   order by
     case when p_sort = 'rating_high' then (case when r.is_rating_public then r.rating end) end desc nulls last,
     case when p_sort = 'rating_low' then (case when r.is_rating_public then r.rating end) end asc nulls last,
     r.updated_at desc, r.id
   limit least(greatest(coalesce(p_limit, 10), 1), 50) offset greatest(coalesce(p_offset, 0), 0)
$$;
revoke all on function public.public_reviews(uuid, text, text, text, boolean, int, int) from public;
grant execute on function public.public_reviews(uuid, text, text, text, boolean, int, int) to anon, authenticated;

create or replace function public.sauna_reviews(p_sauna uuid, p_sort text default 'latest', p_limit int default 5, p_offset int default 0)
returns table (
  id uuid, rating smallint, content text, created_at timestamptz, updated_at timestamptz,
  author_name text, author_avatar text, author_username text, author_collected int, is_mine boolean, total_count bigint
) language sql stable security definer set search_path = public as $$
  select x.id, x.rating, x.content, x.created_at, x.updated_at, x.author_name, x.author_avatar, x.author_username,
         x.author_collected, x.is_mine, x.total_count
    from public.public_reviews(p_sauna, null, null, p_sort, false, p_limit, p_offset) x
   where p_sauna is not null
$$;

commit;
