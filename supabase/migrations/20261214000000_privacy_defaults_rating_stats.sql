-- 1) 새 계정의 공개 설정 기본값: 모두 공개·방문 통계 집계 동의
--    - 기존 계정은 바꾸지 않습니다. 지금까지 '설정 행 없음 = 모두 꺼짐'이었으므로, 행이 없는 기존 계정에는
--      현재 상태(모두 꺼짐)를 그대로 행으로 남긴 뒤 기본값을 바꿉니다.
--    - 한탕 소식 공유(share_activity)는 아직 기능이 없어 꺼짐으로 둡니다.
--    - 새 계정은 가입 시(handle_new_user) 기본값 행을 만듭니다. 방문 통계 동의 시각은 기존 트리거가 가입 시각으로 기록합니다.
-- 2) 평균 평점·평가 수: 평점 공개 여부와 관계없이 방문이 확인된 평점을 모두 반영합니다.
--    - 개별 평점·작성자는 지금처럼 공개한 것만 보입니다(목록·프로필 함수는 바꾸지 않음).
begin;

-- 1-1. 기존 계정: 현재 적용 상태(모두 꺼짐)를 고정
insert into public.profile_privacy_settings (user_id, is_public, is_searchable, show_visited_places, show_total_visit_count,
                                             show_place_visit_count, show_ratings, show_reviews, show_public_floorplans,
                                             share_activity, share_visit_stats, visit_stats_include_past)
select p.id, false, false, false, false, false, false, false, false, false, false, false
  from public.profiles p
 where not exists (select 1 from public.profile_privacy_settings ps where ps.user_id = p.id);

-- 1-2. 새 행의 기본값
alter table public.profile_privacy_settings
  alter column is_public set default true,
  alter column is_searchable set default true,
  alter column show_visited_places set default true,
  alter column show_total_visit_count set default true,
  alter column show_place_visit_count set default true,
  alter column show_ratings set default true,
  alter column show_reviews set default true,
  alter column show_public_floorplans set default true,
  alter column share_visit_stats set default true,
  alter column visit_stats_include_past set default true;

-- 1-3. 가입 시 기본 공개 설정 행 생성(기존 함수에 한 줄 추가, 권한 구성은 그대로)
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_name text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), '');
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(v_name, '사우나객 ' || substr(new.id::text, 1, 4)), 30))
  on conflict (id) do nothing;
  insert into public.profile_privacy_settings (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end $$;

-- 2. 평점 집계: 공개 여부와 무관하게 방문 확인·게시 상태 평점 전체
create or replace function public.sauna_review_stats(p_sauna uuid)
returns table (rating_count int, avg_rating double precision, review_text_count int)
language sql stable security definer set search_path = public as $$
  select count(*) filter (where r.rating is not null)::int,
         round((avg(r.rating) filter (where r.rating is not null))::numeric, 1)::float8,
         count(*) filter (where r.is_review_public and r.content is not null)::int
    from public.reviews r
   where r.sauna_id = p_sauna and r.status = 'published' and r.visit_verified
$$;
revoke all on function public.sauna_review_stats(uuid) from public;
grant execute on function public.sauna_review_stats(uuid) to anon, authenticated;

commit;
