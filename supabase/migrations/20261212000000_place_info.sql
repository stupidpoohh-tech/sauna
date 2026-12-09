-- ============================================================================
-- 장소 정보 고도화: 핵심 시설 속성 4개 · 편의시설 7개 · 기본 정보 · 요일별 운영시간 · 복수 이용 요금 · 먹거리 메뉴
--
-- 원칙
--  * 기존 saunas 행(ID·도감 번호의 기준·이름·주소·좌표·대표 유형 category)은 바꾸지 않습니다.
--    대표 유형은 공용 에셋·대표 성격 표시에만 쓰고, 검색 필터는 아래 상태 열을 씁니다.
--  * 기존 열 재사용: phone(연락처) · website(홈페이지) · operating_status(운영 상태) ·
--    last_verified_at(정보 확인일). 기존 opening_hours·admission_fee 텍스트는 그대로 보존하며
--    구조화 정보가 없을 때만 안내 문구로 표시합니다(검색·영업 판정에는 쓰지 않음).
--  * 시설·편의 상태는 'yes'(있음) / 'no'(없음) / 'unknown'(미확인). 모든 기존 장소는 'unknown'으로 시작합니다.
--    대표 유형·장소명·도면 모듈로 속성을 추론하지 않습니다(예: 프라이빗 사우나 유형 → 프라이빗 '있음' 자동 이관 안 함).
--  * 반복 데이터(운영시간·요금·메뉴)만 별도 표로 둡니다. 범용 태그 엔진·동적 필드는 만들지 않습니다.
--  * 공식 장소 정보 쓰기는 관리자만: 새 표는 RLS(is_admin), saunas의 정보 열은 트리거로 검사합니다.
--    관리자 여부는 사용자가 수정할 수 없는 app_admins 표로만 판별합니다(기존 is_admin()).
--  * 일괄 저장 RPC(admin_save_place_info)는 SECURITY INVOKER입니다. 호출자의 RLS·열 권한이 그대로 적용됩니다.
--  * 영업 판정 기준 시간대는 Asia/Seoul. 정보가 없으면 '영업 중'으로 단정하지 않고 NULL을 돌려줍니다.
-- 파일 전체가 하나의 트랜잭션입니다. 기존 데이터를 지우거나 옮기지 않습니다.
-- ============================================================================

begin;

-- ----------------------------------------------------------------------------
-- 1. saunas 확장 (1:1 정보는 열로 관리)
-- ----------------------------------------------------------------------------
alter table public.saunas
  add column if not exists women_only    text not null default 'unknown' check (women_only    in ('yes','no','unknown')),
  add column if not exists is_private    text not null default 'unknown' check (is_private    in ('yes','no','unknown')),
  add column if not exists outdoor_bath  text not null default 'unknown' check (outdoor_bath  in ('yes','no','unknown')),
  add column if not exists fire_kiln     text not null default 'unknown' check (fire_kiln     in ('yes','no','unknown')),
  add column if not exists restaurant    text not null default 'unknown' check (restaurant    in ('yes','no','unknown')),
  add column if not exists snack_bar     text not null default 'unknown' check (snack_bar     in ('yes','no','unknown')),
  add column if not exists lounge        text not null default 'unknown' check (lounge        in ('yes','no','unknown')),
  add column if not exists sleeping_room text not null default 'unknown' check (sleeping_room in ('yes','no','unknown')),
  add column if not exists parking       text not null default 'unknown' check (parking       in ('yes','no','unknown')),
  add column if not exists body_scrub    text not null default 'unknown' check (body_scrub    in ('yes','no','unknown')),
  add column if not exists massage       text not null default 'unknown' check (massage       in ('yes','no','unknown')),
  add column if not exists instagram_url text check (char_length(instagram_url) <= 300),
  add column if not exists reservation_policy text not null default 'unknown'
    check (reservation_policy in ('required','optional','none','unknown')),
  add column if not exists information_notes text check (char_length(information_notes) <= 2000),
  add column if not exists information_source text check (char_length(information_source) <= 300),
  add column if not exists hours_notes text check (char_length(hours_notes) <= 1000),
  -- 월 단위 반복 휴무: '2-tue'(둘째 주 화요일), 'L-mon'(마지막 주 월요일). 매주 휴무는 운영시간 행의 closed로 표현.
  add column if not exists closure_rules text[] not null default '{}'
    check (cardinality(closure_rules) <= 14
       and array_to_string(closure_rules, ',') ~ '^(([1-5L])-(mon|tue|wed|thu|fri|sat|sun)(,|$))*$');

comment on column public.saunas.category is '대표 유형(공용 에셋·대표 성격 표시용). 검색 필터로 쓰지 않음';
comment on column public.saunas.women_only is '여성전용: yes/no/unknown';
comment on column public.saunas.is_private is '프라이빗: yes/no/unknown';
comment on column public.saunas.outdoor_bath is '노천탕(야외·반노천): yes/no/unknown';
comment on column public.saunas.fire_kiln is '불가마: yes/no/unknown';
comment on column public.saunas.last_verified_at is '정보 확인일(운영시간·요금·시설 정보)';
comment on column public.saunas.closure_rules is '월 단위 반복 휴무(n-요일, L=마지막 주)';
comment on column public.saunas.opening_hours is '이전 자유 텍스트 영업시간(보존용). 구조화 운영시간은 sauna_hours';
comment on column public.saunas.admission_fee is '이전 자유 텍스트 요금(보존용). 구조화 요금은 sauna_prices';

create index if not exists saunas_women_only_idx   on public.saunas (id) where women_only = 'yes';
create index if not exists saunas_is_private_idx   on public.saunas (id) where is_private = 'yes';
create index if not exists saunas_outdoor_bath_idx on public.saunas (id) where outdoor_bath = 'yes';
create index if not exists saunas_fire_kiln_idx    on public.saunas (id) where fire_kiln = 'yes';

-- 새 열 권한: 관리자 저장 RPC가 호출자 권한으로 쓰므로 열 단위로 부여하고, 아래 트리거가 관리자만 허용합니다.
grant update (women_only, is_private, outdoor_bath, fire_kiln, restaurant, snack_bar, lounge, sleeping_room,
              parking, body_scrub, massage, instagram_url, reservation_policy, information_notes,
              information_source, hours_notes, closure_rules)
  on public.saunas to authenticated;

-- ----------------------------------------------------------------------------
-- 2. 공식 정보 열은 관리자만 변경 (API 역할에만 적용. SQL Editor·서버 함수 소유자는 제외)
--    등록(INSERT) 시 일반 사용자가 넣는 기존 연락처·홈페이지·영업시간 텍스트는 기존 등록 흐름대로 허용하고,
--    새 구조화 열은 기본값(미확인)으로 고정합니다.
-- ----------------------------------------------------------------------------
create or replace function public.saunas_guard_info()
returns trigger language plpgsql as $$
begin
  if current_user not in ('anon', 'authenticated') or public.is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.women_only := 'unknown'; new.is_private := 'unknown'; new.outdoor_bath := 'unknown'; new.fire_kiln := 'unknown';
    new.restaurant := 'unknown'; new.snack_bar := 'unknown'; new.lounge := 'unknown'; new.sleeping_room := 'unknown';
    new.parking := 'unknown'; new.body_scrub := 'unknown'; new.massage := 'unknown';
    new.instagram_url := null; new.reservation_policy := 'unknown'; new.information_notes := null;
    new.information_source := null; new.hours_notes := null; new.closure_rules := '{}';
    return new;
  end if;
  if (new.women_only, new.is_private, new.outdoor_bath, new.fire_kiln, new.restaurant, new.snack_bar, new.lounge,
      new.sleeping_room, new.parking, new.body_scrub, new.massage, new.instagram_url, new.reservation_policy,
      new.information_notes, new.information_source, new.hours_notes, new.closure_rules,
      new.phone, new.website, new.opening_hours, new.admission_fee, new.operating_status, new.last_verified_at)
     is distinct from
     (old.women_only, old.is_private, old.outdoor_bath, old.fire_kiln, old.restaurant, old.snack_bar, old.lounge,
      old.sleeping_room, old.parking, old.body_scrub, old.massage, old.instagram_url, old.reservation_policy,
      old.information_notes, old.information_source, old.hours_notes, old.closure_rules,
      old.phone, old.website, old.opening_hours, old.admission_fee, old.operating_status, old.last_verified_at) then
    raise exception '공식 장소 정보는 관리자만 수정할 수 있습니다.' using errcode = '42501';
  end if;
  return new;
end $$;
drop trigger if exists saunas_guard_info on public.saunas;
create trigger saunas_guard_info before insert or update on public.saunas
  for each row execute function public.saunas_guard_info();

-- ----------------------------------------------------------------------------
-- 3. 운영시간 (요일별 · 시설 범위별 · 복수 구간)
--    weekday: 1=월 … 7=일 (ISO). 행이 없는 요일은 미확인입니다.
--    status: open(일반) / 24h / closed(정기휴무) / unknown
--    closes_at <= opens_at 이면 익일 종료(예: 22:00~02:00)로 해석합니다(closes_next_day 생성 열).
--    scope: main(기본) / jjimjil(찜질시설) / restaurant(식당) / snack_bar(매점)
-- ----------------------------------------------------------------------------
create table if not exists public.sauna_hours (
  id uuid primary key default gen_random_uuid(),
  sauna_id uuid not null references public.saunas (id) on delete cascade,
  scope text not null default 'main' check (scope in ('main', 'jjimjil', 'restaurant', 'snack_bar')),
  weekday smallint not null check (weekday between 1 and 7),
  seq smallint not null default 1 check (seq between 1 and 4),
  status text not null check (status in ('open', '24h', 'closed', 'unknown')),
  opens_at time,
  closes_at time,
  closes_next_day boolean generated always as (closes_at <= opens_at) stored,
  last_admission time,
  notes text check (char_length(notes) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sauna_hours_times check (
    (status = 'open' and opens_at is not null and closes_at is not null and opens_at <> closes_at)
    or (status <> 'open' and opens_at is null and closes_at is null)),
  constraint sauna_hours_seq check (status = 'open' or seq = 1),
  unique (sauna_id, scope, weekday, seq)
);
create index if not exists sauna_hours_sauna_idx on public.sauna_hours (sauna_id, scope);
drop trigger if exists sauna_hours_updated_at on public.sauna_hours;
create trigger sauna_hours_updated_at before update on public.sauna_hours
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. 이용 요금 (장소별 복수 항목)
--    amount NULL = 가격 미확인, 0 = 무료. 범위 요금은 min_amount~max_amount.
--    unit: person(1인) / room(1실) / hour(1시간) / session(1회) / item(1개) / other
--    대표 요금은 장소당 최대 1개(is_representative).
-- ----------------------------------------------------------------------------
create table if not exists public.sauna_prices (
  id uuid primary key default gen_random_uuid(),
  sauna_id uuid not null references public.saunas (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  amount integer check (amount between 0 and 10000000),
  min_amount integer check (min_amount between 0 and 10000000),
  max_amount integer check (max_amount between 0 and 10000000),
  currency text not null default 'KRW' check (currency = 'KRW'),
  unit text not null default 'person' check (unit in ('person', 'room', 'hour', 'session', 'item', 'other')),
  condition text check (char_length(condition) <= 60),
  usage_time text check (char_length(usage_time) <= 40),
  is_representative boolean not null default false,
  notes text check (char_length(notes) <= 200),
  verified_at date,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sauna_prices_range check (min_amount is null or max_amount is null or min_amount <= max_amount),
  constraint sauna_prices_amount_or_range check (amount is null or (min_amount is null and max_amount is null))
);
create index if not exists sauna_prices_sauna_idx on public.sauna_prices (sauna_id, sort_order);
create unique index if not exists sauna_prices_one_rep on public.sauna_prices (sauna_id) where is_representative;
-- 같은 장소에 같은 이름·조건·단위의 요금이 두 번 생기지 않게 합니다(반복 입력 중복 방지).
create unique index if not exists sauna_prices_dedup
  on public.sauna_prices (sauna_id, public.normalize_place_name(name), coalesce(condition, ''), unit);
drop trigger if exists sauna_prices_updated_at on public.sauna_prices;
create trigger sauna_prices_updated_at before update on public.sauna_prices
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. 먹거리 메뉴
--    category: meal(식사) / bunsik(분식) / snack(간식) / drink(음료) / other(기타)
--    availability: on_sale(판매 중) / ended(판매 종료: 현재 메뉴판에 표시 안 함) / unknown
-- ----------------------------------------------------------------------------
create table if not exists public.sauna_menus (
  id uuid primary key default gen_random_uuid(),
  sauna_id uuid not null references public.saunas (id) on delete cascade,
  category text not null check (category in ('meal', 'bunsik', 'snack', 'drink', 'other')),
  name text not null check (char_length(btrim(name)) between 1 and 40),
  amount integer check (amount between 0 and 1000000),
  min_amount integer check (min_amount between 0 and 1000000),
  max_amount integer check (max_amount between 0 and 1000000),
  unit_label text check (char_length(unit_label) <= 20),
  vendor_type text check (vendor_type in ('restaurant', 'snack_bar', 'other')),
  sale_hours text check (char_length(sale_hours) <= 40),
  availability text not null default 'on_sale' check (availability in ('on_sale', 'ended', 'unknown')),
  notes text check (char_length(notes) <= 200),
  verified_at date,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sauna_menus_range check (min_amount is null or max_amount is null or min_amount <= max_amount),
  constraint sauna_menus_amount_or_range check (amount is null or (min_amount is null and max_amount is null))
);
create index if not exists sauna_menus_sauna_idx on public.sauna_menus (sauna_id, category, sort_order);
create unique index if not exists sauna_menus_dedup
  on public.sauna_menus (sauna_id, public.normalize_place_name(name), coalesce(unit_label, ''));
drop trigger if exists sauna_menus_updated_at on public.sauna_menus;
create trigger sauna_menus_updated_at before update on public.sauna_menus
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. RLS · 권한: 공개 조회는 조회 가능한 장소(saunas RLS)의 정보만, 쓰기는 관리자만
-- ----------------------------------------------------------------------------
alter table public.sauna_hours enable row level security;
alter table public.sauna_prices enable row level security;
alter table public.sauna_menus enable row level security;

do $$
declare t text;
begin
  foreach t in array array['sauna_hours', 'sauna_prices', 'sauna_menus'] loop
    execute format('drop policy if exists %1$s_select on public.%1$s', t);
    execute format('drop policy if exists %1$s_admin_insert on public.%1$s', t);
    execute format('drop policy if exists %1$s_admin_update on public.%1$s', t);
    execute format('drop policy if exists %1$s_admin_delete on public.%1$s', t);
    -- saunas 하위 질의는 호출자의 saunas RLS(공개 장소 · 본인 등록 · 관리자)를 그대로 따릅니다.
    execute format('create policy %1$s_select on public.%1$s for select to anon, authenticated
                      using (exists (select 1 from public.saunas s where s.id = sauna_id))', t);
    execute format('create policy %1$s_admin_insert on public.%1$s for insert to authenticated
                      with check (public.is_admin())', t);
    execute format('create policy %1$s_admin_update on public.%1$s for update to authenticated
                      using (public.is_admin()) with check (public.is_admin())', t);
    execute format('create policy %1$s_admin_delete on public.%1$s for delete to authenticated
                      using (public.is_admin())', t);
    execute format('revoke all on public.%1$s from public, anon, authenticated', t);
    execute format('grant select on public.%1$s to anon, authenticated', t);
    execute format('grant insert, update, delete on public.%1$s to authenticated', t);
  end loop;
end $$;
-- 생성 열·감사 열은 클라이언트가 쓰지 않습니다(값은 서버가 정함). 위 grant 이후 열 단위로 좁힙니다.
revoke insert, update on public.sauna_hours from authenticated;
grant insert (sauna_id, scope, weekday, seq, status, opens_at, closes_at, last_admission, notes) on public.sauna_hours to authenticated;
grant update (status, opens_at, closes_at, last_admission, notes) on public.sauna_hours to authenticated;

-- ----------------------------------------------------------------------------
-- 7. 영업 판정 (Asia/Seoul)
--    true  : 등록된 운영시간상 영업 시간
--    false : 휴무일·영업시간 외·임시휴업·폐업·이전
--    null  : 운영 상태 미확인 또는 해당 요일 운영시간 미등록(판단 불가)
-- ----------------------------------------------------------------------------
create or replace function public.closure_rule_hits(p_rules text[], p_date date)
returns boolean language sql immutable as $$
  select coalesce(bool_or(
           split_part(r, '-', 2) = (array['mon','tue','wed','thu','fri','sat','sun'])[extract(isodow from p_date)::int]
           and (split_part(r, '-', 1) = ((extract(day from p_date)::int - 1) / 7 + 1)::text
                or (split_part(r, '-', 1) = 'L' and extract(month from p_date + 7) <> extract(month from p_date)))), false)
    from unnest(coalesce(p_rules, '{}')) r
$$;

create or replace function public.sauna_open_at(p_sauna uuid, p_at timestamptz default now())
returns boolean language plpgsql stable set search_path = public as $$
declare
  v_local timestamp := p_at at time zone 'Asia/Seoul';
  v_date date := v_local::date;
  v_time time := v_local::time;
  v_dow int := extract(isodow from v_local)::int;
  v_prev int := case when extract(isodow from v_local)::int = 1 then 7 else extract(isodow from v_local)::int - 1 end;
  v_status text;
  v_rules text[];
  v_known boolean := false;
  r record;
begin
  select operating_status, closure_rules into v_status, v_rules from public.saunas where id = p_sauna;
  if not found then return null; end if;
  if v_status in ('temporarily_closed', 'closed', 'relocated') then return false; end if;
  if v_status <> 'operating' then return null; end if;
  -- 전날 익일 종료 구간(예: 전날 22:00~오늘 02:00)
  if not public.closure_rule_hits(v_rules, v_date - 1) then
    for r in select closes_at from public.sauna_hours
              where sauna_id = p_sauna and scope = 'main' and weekday = v_prev and status = 'open' and closes_next_day loop
      if v_time < r.closes_at then return true; end if;
    end loop;
  end if;
  if public.closure_rule_hits(v_rules, v_date) then return false; end if;
  for r in select status, opens_at, closes_at, closes_next_day from public.sauna_hours
            where sauna_id = p_sauna and scope = 'main' and weekday = v_dow loop
    if r.status = 'unknown' then continue; end if;
    v_known := true;
    if r.status = '24h' then return true; end if;
    if r.status = 'open' and v_time >= r.opens_at and (r.closes_next_day or v_time < r.closes_at) then return true; end if;
  end loop;
  if v_known then return false; end if;
  return null;
end $$;

-- ----------------------------------------------------------------------------
-- 8. 디렉터리 뷰: 대표 가격 · 가격대 · 영업 판정 · 24시간 여부를 함께 계산
--    bath_price: 대표 요금이 1인 단위일 때의 기준 금액(범위면 최소 금액). 가격대 필터와 가격순 정렬이 같은 값을 씁니다.
--    객실·시간 단위 대표 요금은 표시만 하고 bath_price는 NULL(1인 요금과 섞어 비교하지 않음).
--    price_band: 1(≤1만) 2(1만 초과~2만) 3(2만 초과~3만) 4(3만 초과~5만) 5(5만 초과)
-- ----------------------------------------------------------------------------
drop view if exists public.sauna_directory;
create view public.sauna_directory with (security_invoker = true) as
select s.*,
       coalesce(p.plan_count, 0)::int as public_plan_count,
       coalesce(r.rating_count, 0)::int as review_count,
       r.avg_rating,
       coalesce(r.review_text_count, 0)::int as public_review_count,
       rp.name as rep_price_name,
       rp.amount as rep_price_amount,
       rp.min_amount as rep_price_min,
       rp.max_amount as rep_price_max,
       rp.unit as rep_price_unit,
       rp.usage_time as rep_price_usage_time,
       case when rp.unit = 'person' then coalesce(rp.amount, rp.min_amount) end as bath_price,
       case when rp.unit = 'person' and coalesce(rp.amount, rp.min_amount) is not null then
         case when coalesce(rp.amount, rp.min_amount) <= 10000 then 1
              when coalesce(rp.amount, rp.min_amount) <= 20000 then 2
              when coalesce(rp.amount, rp.min_amount) <= 30000 then 3
              when coalesce(rp.amount, rp.min_amount) <= 50000 then 4
              else 5 end
       end::smallint as price_band,
       public.sauna_open_at(s.id) as open_now,
       coalesce(h.is_24h, false) as is_24h
  from public.saunas s
  left join lateral (
    select count(*) as plan_count from public.floor_plan_publications fp
     where fp.sauna_id = s.id and fp.status = 'published'
  ) p on true
  left join lateral public.sauna_review_stats(s.id) r on true
  left join lateral (
    select x.name, x.amount, x.min_amount, x.max_amount, x.unit, x.usage_time
      from public.sauna_prices x
     where x.sauna_id = s.id and x.is_representative
       and (x.amount is not null or x.min_amount is not null)
     limit 1
  ) rp on true
  left join lateral (
    select count(*) filter (where hh.status = '24h') = 7 as is_24h
      from public.sauna_hours hh where hh.sauna_id = s.id and hh.scope = 'main' and hh.seq = 1
  ) h on true;
revoke all on public.sauna_directory from public, anon, authenticated;
grant select on public.sauna_directory to anon, authenticated;

-- ----------------------------------------------------------------------------
-- 9. 관리자 일괄 저장 (폼과 JSON 입력이 같은 함수를 씁니다)
--    p_payload (모든 구역은 선택. 없는 구역·없는 키는 기존 값을 유지합니다)
--    {
--      "basic":    { name, phone, website, instagram_url, reservation_policy, operating_status, information_notes,
--                    information_source, hours_notes, closure_rules, last_verified_at,
--                    address, parcel_address, detail_address, region, latitude, longitude, location_source },
--      "status":   { women_only, is_private, outdoor_bath, fire_kiln, restaurant, snack_bar, lounge,
--                    sleeping_room, parking, body_scrub, massage },
--      "hours":    { "scopes": ["main", ...], "rows": [{scope, weekday, seq, status, opens_at, closes_at, last_admission, notes}] }
--                   → 나열한 scope의 기존 행만 교체합니다.
--      "prices":   { "mode": "merge" | "replace", "items": [{id?, name, amount, min_amount, max_amount, unit, condition,
--                    usage_time, is_representative, notes, verified_at}] }
--      "menus":    { "mode": "merge" | "replace", "items": [{id?, category, name, amount, min_amount, max_amount,
--                    unit_label, vendor_type, sale_hours, availability, notes, verified_at}] }
--    }
--    항목 안에서 없는 키는 기존 값을 유지합니다(금액 amount·min_amount·max_amount는 한 묶음).
--    merge: id가 같거나(없으면) 같은 이름·조건·단위(메뉴는 이름·판매 단위) 항목을 고치고, 없으면 추가합니다.
--           목록에 없는 기존 항목은 남깁니다. 같은 JSON을 반복 저장해도 중복이 생기지 않습니다.
--    replace: 목록에 없는 기존 항목을 삭제합니다(관리자가 명시적으로 선택한 경우만).
-- ----------------------------------------------------------------------------
create or replace function public.admin_save_place_info(p_sauna uuid, p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path = public as $$
declare
  b jsonb := p_payload -> 'basic';
  st jsonb := p_payload -> 'status';
  item jsonb;
  v_id uuid;
  v_keep uuid[];
  v_mode text;
  v_ins int := 0; v_upd int := 0; v_del int := 0;
  m_ins int := 0; m_upd int := 0; m_del int := 0;
  h_rows int := 0;
  v_ord int;
  k text;
begin
  if not public.is_admin() then
    raise exception '관리자만 장소 정보를 저장할 수 있습니다.' using errcode = '42501';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'payload must be an object' using errcode = '22023';
  end if;
  for k in select jsonb_object_keys(p_payload) loop
    if k not in ('basic', 'status', 'hours', 'prices', 'menus') then
      raise exception '알 수 없는 항목: %', k using errcode = '22023';
    end if;
  end loop;
  perform 1 from public.saunas where id = p_sauna for update;
  if not found then raise exception '장소를 찾을 수 없습니다.' using errcode = 'P0002'; end if;

  -- 기본 정보
  if b is not null then
    if jsonb_typeof(b) <> 'object' then raise exception 'basic must be an object' using errcode = '22023'; end if;
    for k in select jsonb_object_keys(b) loop
      if k not in ('name','phone','website','instagram_url','reservation_policy','operating_status','information_notes',
                   'information_source','hours_notes','closure_rules','last_verified_at','address','parcel_address',
                   'detail_address','region','latitude','longitude','location_source') then
        raise exception '알 수 없는 기본 정보 항목: %', k using errcode = '22023';
      end if;
    end loop;
    if b ? 'name' and nullif(btrim(b ->> 'name'), '') is null then
      raise exception '장소명은 비울 수 없습니다.' using errcode = '22023';
    end if;
    if (b ? 'latitude') <> (b ? 'longitude') then
      raise exception '위도와 경도는 함께 입력합니다.' using errcode = '22023';
    end if;
    update public.saunas set
      name = case when b ? 'name' then btrim(b ->> 'name') else name end,
      phone = case when b ? 'phone' then nullif(btrim(b ->> 'phone'), '') else phone end,
      website = case when b ? 'website' then nullif(btrim(b ->> 'website'), '') else website end,
      instagram_url = case when b ? 'instagram_url' then nullif(btrim(b ->> 'instagram_url'), '') else instagram_url end,
      reservation_policy = case when b ? 'reservation_policy' then coalesce(b ->> 'reservation_policy', 'unknown') else reservation_policy end,
      operating_status = case when b ? 'operating_status' then coalesce(b ->> 'operating_status', 'unknown') else operating_status end,
      information_notes = case when b ? 'information_notes' then nullif(btrim(b ->> 'information_notes'), '') else information_notes end,
      information_source = case when b ? 'information_source' then nullif(btrim(b ->> 'information_source'), '') else information_source end,
      hours_notes = case when b ? 'hours_notes' then nullif(btrim(b ->> 'hours_notes'), '') else hours_notes end,
      closure_rules = case when b ? 'closure_rules' then
                        coalesce((select array_agg(x order by o) from jsonb_array_elements_text(coalesce(b -> 'closure_rules', '[]')) with ordinality t(x, o)), '{}')
                      else closure_rules end,
      last_verified_at = case when b ? 'last_verified_at' then (b ->> 'last_verified_at')::date else last_verified_at end,
      address = case when b ? 'address' then nullif(btrim(b ->> 'address'), '') else address end,
      parcel_address = case when b ? 'parcel_address' then nullif(btrim(b ->> 'parcel_address'), '') else parcel_address end,
      detail_address = case when b ? 'detail_address' then nullif(btrim(b ->> 'detail_address'), '') else detail_address end,
      region = case when b ? 'region' then nullif(btrim(b ->> 'region'), '') else region end,
      latitude = case when b ? 'latitude' then (b ->> 'latitude')::double precision else latitude end,
      longitude = case when b ? 'longitude' then (b ->> 'longitude')::double precision else longitude end,
      location_status = case when b ? 'latitude' then case when b ->> 'latitude' is null then 'unverified' else 'confirmed' end
                             else location_status end,
      location_source = case when b ? 'latitude' then case when b ->> 'latitude' is null then null else coalesce(b ->> 'location_source', 'map_pick') end
                             when b ? 'location_source' then b ->> 'location_source' else location_source end
     where id = p_sauna;
  end if;

  -- 시설·편의 상태 (yes / no / unknown)
  if st is not null then
    if jsonb_typeof(st) <> 'object' then raise exception 'status must be an object' using errcode = '22023'; end if;
    for k in select jsonb_object_keys(st) loop
      if k not in ('women_only','is_private','outdoor_bath','fire_kiln','restaurant','snack_bar','lounge',
                   'sleeping_room','parking','body_scrub','massage') then
        raise exception '알 수 없는 시설 항목: %', k using errcode = '22023';
      end if;
    end loop;
    update public.saunas set
      women_only = coalesce(st ->> 'women_only', women_only),
      is_private = coalesce(st ->> 'is_private', is_private),
      outdoor_bath = coalesce(st ->> 'outdoor_bath', outdoor_bath),
      fire_kiln = coalesce(st ->> 'fire_kiln', fire_kiln),
      restaurant = coalesce(st ->> 'restaurant', restaurant),
      snack_bar = coalesce(st ->> 'snack_bar', snack_bar),
      lounge = coalesce(st ->> 'lounge', lounge),
      sleeping_room = coalesce(st ->> 'sleeping_room', sleeping_room),
      parking = coalesce(st ->> 'parking', parking),
      body_scrub = coalesce(st ->> 'body_scrub', body_scrub),
      massage = coalesce(st ->> 'massage', massage)
     where id = p_sauna;
  end if;

  -- 운영시간: 지정한 범위(scope)만 교체
  if p_payload ? 'hours' then
    delete from public.sauna_hours
     where sauna_id = p_sauna
       and scope in (select jsonb_array_elements_text(coalesce(p_payload -> 'hours' -> 'scopes', '[]')));
    insert into public.sauna_hours (sauna_id, scope, weekday, seq, status, opens_at, closes_at, last_admission, notes)
    select p_sauna, coalesce(x ->> 'scope', 'main'), (x ->> 'weekday')::smallint, coalesce((x ->> 'seq')::smallint, 1),
           x ->> 'status', (x ->> 'opens_at')::time, (x ->> 'closes_at')::time, (x ->> 'last_admission')::time,
           nullif(btrim(x ->> 'notes'), '')
      from jsonb_array_elements(coalesce(p_payload -> 'hours' -> 'rows', '[]')) x
     where coalesce(x ->> 'scope', 'main') in (select jsonb_array_elements_text(coalesce(p_payload -> 'hours' -> 'scopes', '[]')));
    get diagnostics h_rows = row_count;
  end if;

  -- 이용 요금
  if p_payload ? 'prices' then
    v_mode := coalesce(p_payload -> 'prices' ->> 'mode', 'merge');
    if v_mode not in ('merge', 'replace') then raise exception 'prices.mode' using errcode = '22023'; end if;
    v_keep := '{}';
    if exists (select 1 from jsonb_array_elements(coalesce(p_payload -> 'prices' -> 'items', '[]')) x
                where coalesce((x ->> 'is_representative')::boolean, false)) then
      update public.sauna_prices set is_representative = false where sauna_id = p_sauna and is_representative;
    end if;
    select coalesce(max(sort_order), 0) into v_ord from public.sauna_prices where sauna_id = p_sauna;
    for item in select x from jsonb_array_elements(coalesce(p_payload -> 'prices' -> 'items', '[]')) x loop
      v_id := null;
      if item ->> 'id' is not null then
        select id into v_id from public.sauna_prices where id = (item ->> 'id')::uuid and sauna_id = p_sauna;
        if v_id is null then raise exception '다른 장소의 요금 항목이거나 없는 항목입니다: %', item ->> 'id' using errcode = '22023'; end if;
      else
        select id into v_id from public.sauna_prices
         where sauna_id = p_sauna and public.normalize_place_name(name) = public.normalize_place_name(item ->> 'name')
           and coalesce(condition, '') = coalesce(nullif(btrim(item ->> 'condition'), ''), '')
           and unit = coalesce(item ->> 'unit', 'person');
      end if;
      v_ord := v_ord + 1;
      if v_id is null then
        insert into public.sauna_prices (sauna_id, name, amount, min_amount, max_amount, unit, condition, usage_time,
                                         is_representative, notes, verified_at, sort_order)
        values (p_sauna, btrim(item ->> 'name'), (item ->> 'amount')::int, (item ->> 'min_amount')::int, (item ->> 'max_amount')::int,
                coalesce(item ->> 'unit', 'person'), nullif(btrim(item ->> 'condition'), ''), nullif(btrim(item ->> 'usage_time'), ''),
                coalesce((item ->> 'is_representative')::boolean, false), nullif(btrim(item ->> 'notes'), ''),
                (item ->> 'verified_at')::date, coalesce((item ->> 'sort_order')::int, v_ord))
        returning id into v_id;
        v_ins := v_ins + 1;
      else
        -- 항목 안에서도 없는 키는 기존 값을 유지합니다. 금액(amount·min·max)은 한 묶음으로 바꿉니다.
        update public.sauna_prices set
          name = btrim(item ->> 'name'),
          amount = case when item ?| array['amount','min_amount','max_amount'] then (item ->> 'amount')::int else amount end,
          min_amount = case when item ?| array['amount','min_amount','max_amount'] then (item ->> 'min_amount')::int else min_amount end,
          max_amount = case when item ?| array['amount','min_amount','max_amount'] then (item ->> 'max_amount')::int else max_amount end,
          unit = coalesce(item ->> 'unit', unit),
          condition = case when item ? 'condition' then nullif(btrim(item ->> 'condition'), '') else condition end,
          usage_time = case when item ? 'usage_time' then nullif(btrim(item ->> 'usage_time'), '') else usage_time end,
          is_representative = coalesce((item ->> 'is_representative')::boolean, is_representative),
          notes = case when item ? 'notes' then nullif(btrim(item ->> 'notes'), '') else notes end,
          verified_at = coalesce((item ->> 'verified_at')::date, verified_at),
          sort_order = coalesce((item ->> 'sort_order')::int, sort_order)
         where id = v_id;
        v_upd := v_upd + 1;
      end if;
      v_keep := v_keep || v_id;
    end loop;
    if v_mode = 'replace' then
      delete from public.sauna_prices where sauna_id = p_sauna and not (id = any (v_keep));
      get diagnostics v_del = row_count;
    end if;
  end if;

  -- 먹거리
  if p_payload ? 'menus' then
    v_mode := coalesce(p_payload -> 'menus' ->> 'mode', 'merge');
    if v_mode not in ('merge', 'replace') then raise exception 'menus.mode' using errcode = '22023'; end if;
    v_keep := '{}';
    select coalesce(max(sort_order), 0) into v_ord from public.sauna_menus where sauna_id = p_sauna;
    for item in select x from jsonb_array_elements(coalesce(p_payload -> 'menus' -> 'items', '[]')) x loop
      v_id := null;
      if item ->> 'id' is not null then
        select id into v_id from public.sauna_menus where id = (item ->> 'id')::uuid and sauna_id = p_sauna;
        if v_id is null then raise exception '다른 장소의 메뉴이거나 없는 메뉴입니다: %', item ->> 'id' using errcode = '22023'; end if;
      else
        select id into v_id from public.sauna_menus
         where sauna_id = p_sauna and public.normalize_place_name(name) = public.normalize_place_name(item ->> 'name')
           and coalesce(unit_label, '') = coalesce(nullif(btrim(item ->> 'unit_label'), ''), '');
      end if;
      v_ord := v_ord + 1;
      if v_id is null then
        insert into public.sauna_menus (sauna_id, category, name, amount, min_amount, max_amount, unit_label, vendor_type,
                                        sale_hours, availability, notes, verified_at, sort_order)
        values (p_sauna, item ->> 'category', btrim(item ->> 'name'), (item ->> 'amount')::int, (item ->> 'min_amount')::int,
                (item ->> 'max_amount')::int, nullif(btrim(item ->> 'unit_label'), ''), item ->> 'vendor_type',
                nullif(btrim(item ->> 'sale_hours'), ''), coalesce(item ->> 'availability', 'on_sale'),
                nullif(btrim(item ->> 'notes'), ''), (item ->> 'verified_at')::date, coalesce((item ->> 'sort_order')::int, v_ord))
        returning id into v_id;
        m_ins := m_ins + 1;
      else
        update public.sauna_menus set
          category = coalesce(item ->> 'category', category), name = btrim(item ->> 'name'),
          amount = case when item ?| array['amount','min_amount','max_amount'] then (item ->> 'amount')::int else amount end,
          min_amount = case when item ?| array['amount','min_amount','max_amount'] then (item ->> 'min_amount')::int else min_amount end,
          max_amount = case when item ?| array['amount','min_amount','max_amount'] then (item ->> 'max_amount')::int else max_amount end,
          unit_label = case when item ? 'unit_label' then nullif(btrim(item ->> 'unit_label'), '') else unit_label end,
          vendor_type = case when item ? 'vendor_type' then item ->> 'vendor_type' else vendor_type end,
          sale_hours = case when item ? 'sale_hours' then nullif(btrim(item ->> 'sale_hours'), '') else sale_hours end,
          availability = coalesce(item ->> 'availability', availability),
          notes = case when item ? 'notes' then nullif(btrim(item ->> 'notes'), '') else notes end,
          verified_at = coalesce((item ->> 'verified_at')::date, verified_at),
          sort_order = coalesce((item ->> 'sort_order')::int, sort_order)
         where id = v_id;
        m_upd := m_upd + 1;
      end if;
      v_keep := v_keep || v_id;
    end loop;
    if v_mode = 'replace' then
      delete from public.sauna_menus where sauna_id = p_sauna and not (id = any (v_keep));
      get diagnostics m_del = row_count;
    end if;
  end if;

  return jsonb_build_object(
    'prices', jsonb_build_object('inserted', v_ins, 'updated', v_upd, 'deleted', v_del),
    'menus', jsonb_build_object('inserted', m_ins, 'updated', m_upd, 'deleted', m_del),
    'hours', h_rows);
end $$;

revoke all on function public.admin_save_place_info(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.admin_save_place_info(uuid, jsonb) to authenticated;
revoke all on function public.sauna_open_at(uuid, timestamptz) from public;
grant execute on function public.sauna_open_at(uuid, timestamptz) to anon, authenticated;
revoke all on function public.closure_rule_hits(text[], date) from public;
grant execute on function public.closure_rule_hits(text[], date) to anon, authenticated;
revoke all on function public.saunas_guard_info() from public, anon, authenticated;

commit;
