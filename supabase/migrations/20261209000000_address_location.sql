-- ============================================================================
-- 주소 기반 위치 등록 (도로명주소 검색 → 좌표 제공 → 지도 확인)
--
-- 기존 열 재사용(중복 열을 만들지 않음)
--   address          : 대표 주소. 도로명주소를 우선 저장합니다(별도 road_address 열을 만들지 않음).
--   latitude/longitude: WGS84 좌표(내부 값, 사용자가 직접 입력하지 않음)
--   location_status  : confirmed(지도에서 확인) / unverified
--   last_verified_at : 입장료·영업시간 확인일 — 위치 확인 시각과 의미가 달라 location_verified_at을 따로 둡니다.
-- 새 열
--   parcel_address       : 지번주소(검색 후보에서 함께 받은 값)
--   detail_address       : 상세 주소(층·호 등, 사용자가 입력)
--   location_source      : 좌표 출처 address_api(주소→좌표 후 지도 확인) / map_pick(지도에서 직접 선택) / legacy(이전 방식)
--   location_verified_at : 좌표를 확정한 시각. 서버 트리거만 기록(클라이언트 권한 없음)
-- 이 마이그레이션은 기존 데이터를 지우거나 바꾸지 않습니다(이전 좌표에 legacy 출처만 표시).
-- ============================================================================

alter table public.saunas
  add column if not exists parcel_address text check (char_length(parcel_address) <= 200),
  add column if not exists detail_address text check (char_length(detail_address) <= 100),
  add column if not exists location_source text check (location_source in ('address_api', 'map_pick', 'legacy')),
  add column if not exists location_verified_at timestamptz;

comment on column public.saunas.address is '대표 주소(도로명주소 우선)';
comment on column public.saunas.parcel_address is '지번주소';
comment on column public.saunas.detail_address is '상세 주소(층·호 등)';
comment on column public.saunas.location_source is '좌표 출처: address_api / map_pick / legacy';
comment on column public.saunas.location_verified_at is '좌표 확정 시각(트리거 기록)';

update public.saunas
   set location_source = 'legacy', location_verified_at = coalesce(location_verified_at, updated_at)
 where latitude is not null and location_source is null;

-- 새로 쓰는 좌표는 대한민국 범위 안이어야 합니다(기존 행은 검사하지 않음: NOT VALID).
alter table public.saunas drop constraint if exists saunas_location_in_korea;
alter table public.saunas add constraint saunas_location_in_korea
  check (latitude is null or (latitude between 33.0 and 38.7 and longitude between 124.5 and 132.0)) not valid;

-- 주소 비교용 정규화: 공백·괄호 참고항목·구두점 제거
create or replace function public.normalize_address(p text)
returns text language sql immutable as $$
  select nullif(regexp_replace(regexp_replace(lower(coalesce(p, '')), '\([^)]*\)', '', 'g'), '[[:space:][:punct:]]', '', 'g'), '')
$$;

create or replace function public.saunas_before_write()
returns trigger language plpgsql as $$
begin
  new.normalized_name := public.normalize_place_name(new.name);
  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;

  -- 위치 확인 시각은 서버가 기록합니다.
  if new.latitude is null then
    new.location_source := null;
    new.location_verified_at := null;
  elsif new.location_status = 'confirmed' then
    if tg_op = 'INSERT'
       or old.latitude is distinct from new.latitude
       or old.longitude is distinct from new.longitude
       or old.location_status is distinct from new.location_status then
      new.location_verified_at := now();
    else
      new.location_verified_at := old.location_verified_at;
    end if;
  else
    new.location_verified_at := null;
  end if;
  return new;
end $$;

-- 권한: 새 열 중 사용자가 쓰는 것만 열 단위로 부여(location_verified_at 제외)
grant insert (parcel_address, detail_address, location_source) on public.saunas to authenticated;
grant update (parcel_address, detail_address, location_source) on public.saunas to authenticated;

-- 디렉터리 뷰는 s.* 를 생성 시점에 펼치므로 다시 만듭니다.
drop view if exists public.sauna_directory;
create view public.sauna_directory with (security_invoker = true) as
select s.*,
       coalesce(p.plan_count, 0)::int as public_plan_count,
       coalesce(r.review_count, 0)::int as review_count,
       r.avg_rating
  from public.saunas s
  left join lateral (
    select count(*) as plan_count from public.floor_plan_publications fp
     where fp.sauna_id = s.id and fp.status = 'published'
  ) p on true
  left join lateral (
    select count(*) as review_count, round(avg(rv.rating)::numeric, 2)::float8 as avg_rating
      from public.reviews rv where rv.sauna_id = s.id and rv.status = 'published'
  ) r on true;
revoke all on public.sauna_directory from anon, authenticated;
grant select on public.sauna_directory to anon, authenticated;

-- 중복 후보: 같은 주소(도로명 또는 지번) 일치를 추가
drop function if exists public.find_sauna_candidates(text, double precision, double precision, text);
create or replace function public.find_sauna_candidates(
  p_name text,
  p_lat double precision default null,
  p_lng double precision default null,
  p_external_place_id text default null,
  p_address text default null,
  p_parcel_address text default null
) returns table (
  id uuid, name text, address text, category text, latitude double precision, longitude double precision,
  external_place_id text, operating_status text, distance_m double precision, match_reason text
) language sql stable security invoker set search_path = public as $$
  with q as (
    select public.normalize_place_name(p_name) as n,
           public.normalize_address(p_address) as a,
           public.normalize_address(p_parcel_address) as pa
  )
  select c.id, c.name, c.address, c.category, c.latitude, c.longitude, c.external_place_id, c.operating_status, c.distance_m, c.match_reason
  from (
  select s.id, s.name, s.address, s.category, s.latitude, s.longitude, s.external_place_id, s.operating_status,
         case when p_lat is null or s.latitude is null then null
              else 111320 * sqrt(power(s.latitude - p_lat, 2) + power((s.longitude - p_lng) * cos(radians(p_lat)), 2)) end as distance_m,
         case when p_external_place_id is not null and s.external_place_id = p_external_place_id then 'external_id'
              when (q.a is not null and q.a in (public.normalize_address(s.address), public.normalize_address(s.parcel_address)))
                or (q.pa is not null and q.pa in (public.normalize_address(s.address), public.normalize_address(s.parcel_address))) then 'same_address'
              when s.normalized_name = q.n then 'same_name'
              when p_lat is not null and s.latitude is not null
                   and 111320 * sqrt(power(s.latitude - p_lat, 2) + power((s.longitude - p_lng) * cos(radians(p_lat)), 2)) < 150 then 'nearby'
              else 'similar_name' end as match_reason
    from public.saunas s, q
   where s.visibility = 'public'
     and (
       (p_external_place_id is not null and s.external_place_id = p_external_place_id)
       or (q.a is not null and q.a in (public.normalize_address(s.address), public.normalize_address(s.parcel_address)))
       or (q.pa is not null and q.pa in (public.normalize_address(s.address), public.normalize_address(s.parcel_address)))
       or s.normalized_name = q.n
       or (char_length(q.n) >= 2
           and (s.normalized_name like '%' || q.n || '%' or q.n like '%' || s.normalized_name || '%'))
       or (p_lat is not null and s.latitude is not null
           and abs(s.latitude - p_lat) < 0.002 and abs(s.longitude - p_lng) < 0.0025)
     )
  ) c
   order by (c.match_reason = 'external_id') desc, (c.match_reason = 'same_address') desc, c.distance_m nulls last
   limit 20
$$;
revoke all on function public.find_sauna_candidates(text, double precision, double precision, text, text, text) from public;
grant execute on function public.find_sauna_candidates(text, double precision, double precision, text, text, text) to anon, authenticated;
revoke all on function public.normalize_address(text) from public;
grant execute on function public.normalize_address(text) to anon, authenticated;
