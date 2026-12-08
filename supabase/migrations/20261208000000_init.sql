-- ============================================================================
-- SAUNA ATLAS — initial schema
--
-- 원칙
--  * 공개 데이터(saunas, floor_plan_publications, reviews, profiles)와
--    개인 데이터(user_places, visits, wishlists, floor_plans, import_batches)를 분리한다.
--  * 개인 데이터는 RLS로 소유자만 접근한다.
--  * 공개 스냅샷은 클라이언트가 직접 쓰지 못하고, 서버 함수(publish_floor_plan)가
--    허용된 속성만 골라 생성한다.
--  * 관리자 여부는 사용자가 수정할 수 없는 app_admins 테이블로 판별한다.
--  * 방문 횟수·최초/최근 방문일·컬렉션 번호는 visits에서 계산한다(저장하지 않음).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Helpers
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create or replace function public.normalize_place_name(p text)
returns text language sql immutable as $$
  select lower(regexp_replace(coalesce(p, ''), '[[:space:][:punct:]·]', '', 'g'))
$$;

-- ----------------------------------------------------------------------------
-- profiles (공개 프로필: 닉네임만)
-- ----------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 30),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_name text := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), '');
begin
  insert into public.profiles (id, display_name)
  values (new.id, left(coalesce(v_name, '사우나객 ' || substr(new.id::text, 1, 4)), 30))
  on conflict (id) do nothing;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ----------------------------------------------------------------------------
-- app_admins (관리자: API로 읽기/쓰기 불가, 대시보드 SQL로만 관리)
-- ----------------------------------------------------------------------------
create table public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_admins where user_id = auth.uid())
$$;

-- ----------------------------------------------------------------------------
-- saunas (공통 사우나 정보)
-- ----------------------------------------------------------------------------
create table public.saunas (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  normalized_name text not null default '',
  category text not null default 'other' check (category in
    ('bathhouse', 'sauna', 'jjimjilbang', 'hot_spring', 'private_sauna', 'hanjeungmak', 'other')),
  address text check (char_length(address) <= 200),
  region text check (char_length(region) <= 40),
  latitude double precision check (latitude between -90 and 90),
  longitude double precision check (longitude between -180 and 180),
  external_place_id text check (char_length(external_place_id) <= 64),
  external_place_url text check (char_length(external_place_url) <= 300),
  phone text check (char_length(phone) <= 40),
  website text check (char_length(website) <= 300),
  opening_hours text check (char_length(opening_hours) <= 300),
  admission_fee text check (char_length(admission_fee) <= 300),
  location_status text not null default 'unverified' check (location_status in ('confirmed', 'unverified')),
  operating_status text not null default 'operating' check (operating_status in
    ('operating', 'temporarily_closed', 'closed', 'relocated', 'renamed', 'unknown')),
  moved_to_sauna_id uuid references public.saunas (id) on delete set null,
  visibility text not null default 'public' check (visibility in ('public', 'hidden')),
  last_verified_at date,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint saunas_latlng_pair check ((latitude is null) = (longitude is null)),
  constraint saunas_confirmed_has_location check (location_status <> 'confirmed' or latitude is not null)
);

create unique index saunas_external_place_id_key on public.saunas (external_place_id)
  where external_place_id is not null;
create index saunas_normalized_name_idx on public.saunas (normalized_name text_pattern_ops);
create index saunas_latlng_idx on public.saunas (latitude, longitude) where latitude is not null;
create index saunas_category_idx on public.saunas (category);

create or replace function public.saunas_before_write()
returns trigger language plpgsql as $$
begin
  new.normalized_name := public.normalize_place_name(new.name);
  if tg_op = 'UPDATE' then
    new.updated_at := now();
  end if;
  return new;
end $$;

create trigger saunas_before_write before insert or update on public.saunas
  for each row execute function public.saunas_before_write();

-- ----------------------------------------------------------------------------
-- user_places (사용자별 컬렉션 항목; 주소 확인 전에는 sauna_id 없이 custom_name만)
-- ----------------------------------------------------------------------------
create table public.user_places (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  sauna_id uuid references public.saunas (id) on delete set null,
  custom_name text check (char_length(btrim(custom_name)) between 1 and 80),
  custom_category text check (custom_category in
    ('bathhouse', 'sauna', 'jjimjilbang', 'hot_spring', 'private_sauna', 'hanjeungmak', 'other')),
  custom_region text check (char_length(custom_region) <= 40),
  is_favorite boolean not null default false,
  personal_note text check (char_length(personal_note) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint user_places_name_or_sauna check (sauna_id is not null or custom_name is not null)
);
create unique index user_places_user_sauna_key on public.user_places (user_id, sauna_id) where sauna_id is not null;
create index user_places_user_idx on public.user_places (user_id);
create trigger user_places_updated_at before update on public.user_places
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- visits (실제 방문 완료 기록만 저장. 예정은 wishlists 단일 기준)
-- ----------------------------------------------------------------------------
create table public.visits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  user_place_id uuid not null references public.user_places (id) on delete cascade,
  sauna_id uuid references public.saunas (id) on delete set null,
  visit_date date not null check (visit_date >= date '1950-01-01'),
  visit_time time,
  status text not null default 'completed' check (status in ('completed')),
  rating smallint check (rating between 1 and 5),
  amount integer check (amount between 0 and 10000000),
  companion text check (companion in ('alone', 'together')),
  memo text check (char_length(memo) <= 2000),
  import_reference text check (char_length(import_reference) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index visits_user_date_idx on public.visits (user_id, visit_date desc);
create index visits_place_idx on public.visits (user_place_id);
create unique index visits_import_reference_key on public.visits (user_id, import_reference)
  where import_reference is not null;
create trigger visits_updated_at before update on public.visits
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- wishlists (방문 예정)
-- ----------------------------------------------------------------------------
create table public.wishlists (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  user_place_id uuid not null references public.user_places (id) on delete cascade,
  sauna_id uuid references public.saunas (id) on delete set null,
  planned_date date,
  priority smallint not null default 2 check (priority between 1 and 3),
  purpose text check (char_length(purpose) <= 200),
  memo text check (char_length(memo) <= 2000),
  status text not null default 'planned' check (status in ('planned', 'completed', 'cancelled')),
  completed_visit_id uuid references public.visits (id) on delete set null,
  import_reference text check (char_length(import_reference) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- 장소당 진행 중인 방문 예정은 하나만 (중복 집계 방지)
create unique index wishlists_one_active_per_place on public.wishlists (user_place_id) where status = 'planned';
create unique index wishlists_import_reference_key on public.wishlists (user_id, import_reference)
  where import_reference is not null;
create index wishlists_user_idx on public.wishlists (user_id, status);
create trigger wishlists_updated_at before update on public.wishlists
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- floor_plans (개인 평면도 원본)
-- ----------------------------------------------------------------------------
create table public.floor_plans (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  user_place_id uuid not null references public.user_places (id) on delete cascade,
  sauna_id uuid references public.saunas (id) on delete set null,
  title text not null default '' check (char_length(title) <= 80),
  floor text not null default '1F' check (char_length(floor) between 1 and 20),
  zone text not null default '' check (char_length(zone) <= 40),
  sort_order integer not null default 0,
  canvas_data jsonb not null default '{"schemaVersion":1,"canvas":{"width":1000,"height":800,"gridSize":20},"objects":[]}'::jsonb
    check (jsonb_typeof(canvas_data) = 'object' and pg_column_size(canvas_data) < 600000),
  description text check (char_length(description) <= 2000),
  source_publication_id uuid,
  source_author_name text check (char_length(source_author_name) <= 30),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index floor_plans_user_idx on public.floor_plans (user_id);
create index floor_plans_place_idx on public.floor_plans (user_place_id);
create trigger floor_plans_updated_at before update on public.floor_plans
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- floor_plan_publications (공개 스냅샷)
-- ----------------------------------------------------------------------------
create table public.floor_plan_publications (
  id uuid primary key default gen_random_uuid(),
  floor_plan_id uuid unique references public.floor_plans (id) on delete set null,
  sauna_id uuid not null references public.saunas (id) on delete cascade,
  author_id uuid not null references public.profiles (id) on delete cascade,
  title text not null default '' check (char_length(title) <= 80),
  floor text not null default '1F' check (char_length(floor) between 1 and 20),
  zone text not null default '' check (char_length(zone) <= 40),
  public_canvas_data jsonb not null,
  public_description text check (char_length(public_description) <= 2000),
  source_publication_id uuid references public.floor_plan_publications (id) on delete set null,
  source_author_name text,
  published_at timestamptz not null default now(),
  last_verified_at date,
  status text not null default 'published' check (status in ('published', 'unpublished', 'hidden')),
  version integer not null default 1,
  like_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index publications_sauna_idx on public.floor_plan_publications (sauna_id, status);
create index publications_author_idx on public.floor_plan_publications (author_id);
create trigger publications_updated_at before update on public.floor_plan_publications
  for each row execute function public.set_updated_at();

alter table public.floor_plans
  add constraint floor_plans_source_publication_fk
  foreign key (source_publication_id) references public.floor_plan_publications (id) on delete set null;

-- ----------------------------------------------------------------------------
-- floor_plan_likes (도움이 됐어요)
-- ----------------------------------------------------------------------------
create table public.floor_plan_likes (
  id uuid primary key default gen_random_uuid(),
  publication_id uuid not null references public.floor_plan_publications (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (publication_id, user_id)
);

create or replace function public.sync_like_count()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    update public.floor_plan_publications set like_count = like_count + 1 where id = new.publication_id;
  elsif tg_op = 'DELETE' then
    update public.floor_plan_publications set like_count = greatest(like_count - 1, 0) where id = old.publication_id;
  end if;
  return null;
end $$;
create trigger floor_plan_likes_count after insert or delete on public.floor_plan_likes
  for each row execute function public.sync_like_count();

-- ----------------------------------------------------------------------------
-- reviews (명시적으로 작성한 공개 평가)
-- ----------------------------------------------------------------------------
create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  sauna_id uuid not null references public.saunas (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  content text check (char_length(content) <= 1000),
  status text not null default 'published' check (status in ('published', 'hidden')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (sauna_id, user_id)
);
create trigger reviews_updated_at before update on public.reviews
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- reports (신고)
-- ----------------------------------------------------------------------------
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  target_type text not null check (target_type in ('publication', 'review', 'sauna')),
  target_id uuid not null,
  reason text not null check (reason in ('inaccurate', 'privacy', 'security', 'inappropriate', 'spam', 'closed', 'duplicate', 'other')),
  detail text check (char_length(detail) <= 1000),
  status text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolution text check (char_length(resolution) <= 200),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null
);
create unique index reports_one_open_per_target on public.reports (reporter_id, target_type, target_id) where status = 'open';
create index reports_status_idx on public.reports (status, created_at desc);

-- ----------------------------------------------------------------------------
-- sauna_suggestions (정보 수정 제안)
-- ----------------------------------------------------------------------------
create table public.sauna_suggestions (
  id uuid primary key default gen_random_uuid(),
  sauna_id uuid not null references public.saunas (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  changes jsonb not null check (jsonb_typeof(changes) = 'object' and pg_column_size(changes) < 8000),
  note text check (char_length(note) <= 1000),
  status text not null default 'open' check (status in ('open', 'accepted', 'rejected')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users (id) on delete set null
);
create index sauna_suggestions_status_idx on public.sauna_suggestions (status, created_at desc);

-- ----------------------------------------------------------------------------
-- import_batches (가져오기 멱등성)
-- ----------------------------------------------------------------------------
create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  source_hash text not null check (char_length(source_hash) between 8 and 128),
  import_status text not null default 'completed' check (import_status in ('completed')),
  imported_count integer not null default 0,
  planned_count integer not null default 0,
  place_count integer not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, source_hash)
);

-- ----------------------------------------------------------------------------
-- 소유권 일관성: visits / wishlists / floor_plans 는 자신의 user_place 에만 연결
-- (FK 검사는 RLS를 우회하므로 트리거로 별도 검증한다)
-- ----------------------------------------------------------------------------
create or replace function public.enforce_user_place_owner()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_owner uuid;
  v_sauna uuid;
begin
  select user_id, sauna_id into v_owner, v_sauna from public.user_places where id = new.user_place_id;
  if v_owner is null or v_owner <> new.user_id then
    raise exception 'user_place does not belong to user' using errcode = '42501';
  end if;
  new.sauna_id := v_sauna;
  return new;
end $$;

create trigger visits_owner before insert or update on public.visits
  for each row execute function public.enforce_user_place_owner();
create trigger wishlists_owner before insert or update on public.wishlists
  for each row execute function public.enforce_user_place_owner();
create trigger floor_plans_owner before insert or update on public.floor_plans
  for each row execute function public.enforce_user_place_owner();

-- 미래 날짜는 방문 완료로 저장하지 않는다 (KST 기준 하루 여유)
create or replace function public.visits_reject_future()
returns trigger language plpgsql as $$
begin
  if new.visit_date > ((now() at time zone 'Asia/Seoul')::date + 1) then
    raise exception 'future visit must be stored as a wishlist' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger visits_reject_future before insert or update of visit_date on public.visits
  for each row execute function public.visits_reject_future();

-- user_place 의 sauna_id 가 바뀌면 연결된 레코드의 비정규화 컬럼을 갱신
create or replace function public.propagate_user_place_sauna()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.sauna_id is distinct from old.sauna_id then
    update public.visits set sauna_id = new.sauna_id where user_place_id = new.id;
    update public.wishlists set sauna_id = new.sauna_id where user_place_id = new.id;
    update public.floor_plans set sauna_id = new.sauna_id where user_place_id = new.id;
  end if;
  return new;
end $$;
create trigger user_places_propagate after update of sauna_id on public.user_places
  for each row execute function public.propagate_user_place_sauna();

-- ----------------------------------------------------------------------------
-- 공개용 평면도 정리: 허용된 속성만 남긴다 (개인 만족도·메모 제거)
-- ----------------------------------------------------------------------------
create or replace function public.jsonb_num(j jsonb)
returns numeric language sql immutable as $$
  select case when jsonb_typeof(j) = 'number' then (j #>> '{}')::numeric end
$$;

create or replace function public.sanitize_canvas(p jsonb)
returns jsonb language sql immutable as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'schemaVersion', coalesce(public.jsonb_num(p -> 'schemaVersion'), 1),
    'canvas', jsonb_build_object(
      'width', coalesce(public.jsonb_num(p #> '{canvas,width}'), 1000),
      'height', coalesce(public.jsonb_num(p #> '{canvas,height}'), 800),
      'gridSize', coalesce(public.jsonb_num(p #> '{canvas,gridSize}'), 20)
    ),
    'objects', coalesce((
      select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'id', left(o ->> 'id', 64),
        'type', left(o ->> 'type', 32),
        'subtype', left(o ->> 'subtype', 32),
        'shape', left(o ->> 'shape', 32),
        'label', left(o ->> 'label', 60),
        'x', public.jsonb_num(o -> 'x'),
        'y', public.jsonb_num(o -> 'y'),
        'width', public.jsonb_num(o -> 'width'),
        'height', public.jsonb_num(o -> 'height'),
        'rotation', public.jsonb_num(o -> 'rotation'),
        'color', case when (o ->> 'color') ~ '^#[0-9A-Fa-f]{6}$' then o ->> 'color' end,
        'zIndex', public.jsonb_num(o -> 'zIndex'),
        'temperature', public.jsonb_num(o -> 'temperature'),
        'description', left(o ->> 'description', 300),
        'groupId', left(o ->> 'groupId', 64),
        'fontSize', public.jsonb_num(o -> 'fontSize')
      )) order by ord)
      from jsonb_array_elements(case when jsonb_typeof(p -> 'objects') = 'array' then p -> 'objects' else '[]'::jsonb end)
        with ordinality as t(o, ord)
      where jsonb_typeof(o) = 'object' and ord <= 3000
    ), '[]'::jsonb)
  ))
$$;

-- ----------------------------------------------------------------------------
-- RPC: 평면도 공개 / 공개 취소 / 복제
-- ----------------------------------------------------------------------------
create or replace function public.publish_floor_plan(
  p_plan_id uuid,
  p_title text,
  p_description text default null,
  p_last_verified_at date default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_plan public.floor_plans%rowtype;
  v_sauna uuid;
  v_pub public.floor_plan_publications%rowtype;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into v_plan from public.floor_plans where id = p_plan_id and user_id = v_uid;
  if not found then raise exception 'floor plan not found' using errcode = '42501'; end if;
  select sauna_id into v_sauna from public.user_places where id = v_plan.user_place_id;
  if v_sauna is null then
    raise exception 'place location must be confirmed before publishing' using errcode = '22023';
  end if;

  select * into v_pub from public.floor_plan_publications where floor_plan_id = p_plan_id for update;
  if found then
    if v_pub.status = 'hidden' then
      raise exception 'publication hidden by moderator' using errcode = '42501';
    end if;
    update public.floor_plan_publications set
      sauna_id = v_sauna,
      title = left(coalesce(nullif(btrim(p_title), ''), v_plan.title), 80),
      floor = v_plan.floor,
      zone = v_plan.zone,
      public_canvas_data = public.sanitize_canvas(v_plan.canvas_data),
      public_description = left(nullif(btrim(p_description), ''), 2000),
      last_verified_at = p_last_verified_at,
      source_publication_id = v_plan.source_publication_id,
      source_author_name = v_plan.source_author_name,
      status = 'published',
      published_at = now(),
      version = v_pub.version + 1
    where id = v_pub.id;
    return v_pub.id;
  end if;

  insert into public.floor_plan_publications (
    floor_plan_id, sauna_id, author_id, title, floor, zone, public_canvas_data,
    public_description, last_verified_at, source_publication_id, source_author_name
  ) values (
    p_plan_id, v_sauna, v_uid, left(coalesce(nullif(btrim(p_title), ''), v_plan.title), 80),
    v_plan.floor, v_plan.zone, public.sanitize_canvas(v_plan.canvas_data),
    left(nullif(btrim(p_description), ''), 2000), p_last_verified_at,
    v_plan.source_publication_id, v_plan.source_author_name
  ) returning id into v_pub.id;
  return v_pub.id;
end $$;

create or replace function public.unpublish_publication(p_publication_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.floor_plan_publications set status = 'unpublished'
  where id = p_publication_id and author_id = auth.uid() and status = 'published';
  if not found then raise exception 'publication not found' using errcode = '42501'; end if;
end $$;

create or replace function public.clone_publication(p_publication_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_pub public.floor_plan_publications%rowtype;
  v_place uuid;
  v_author text;
  v_plan uuid;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  select * into v_pub from public.floor_plan_publications
   where id = p_publication_id and (status = 'published' or author_id = v_uid);
  if not found then raise exception 'publication not found' using errcode = '42501'; end if;

  select id into v_place from public.user_places where user_id = v_uid and sauna_id = v_pub.sauna_id;
  if v_place is null then
    insert into public.user_places (user_id, sauna_id) values (v_uid, v_pub.sauna_id) returning id into v_place;
  end if;

  select display_name into v_author from public.profiles where id = v_pub.author_id;

  insert into public.floor_plans (user_id, user_place_id, title, floor, zone, canvas_data, description,
                                  source_publication_id, source_author_name)
  values (v_uid, v_place, v_pub.title, v_pub.floor, v_pub.zone, v_pub.public_canvas_data, v_pub.public_description,
          v_pub.id, v_author)
  returning id into v_plan;
  return v_plan;
end $$;

-- ----------------------------------------------------------------------------
-- RPC: 방문 예정 → 방문 완료 전환 (멱등)
-- ----------------------------------------------------------------------------
create or replace function public.complete_wishlist(p_wishlist_id uuid, p_visit_date date)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_w public.wishlists%rowtype;
  v_visit uuid;
begin
  select * into v_w from public.wishlists where id = p_wishlist_id and user_id = v_uid for update;
  if not found then raise exception 'wishlist not found' using errcode = '42501'; end if;
  if v_w.status = 'completed' and v_w.completed_visit_id is not null then
    return v_w.completed_visit_id;
  end if;
  if v_w.status <> 'planned' then raise exception 'wishlist is not active' using errcode = '22023'; end if;

  insert into public.visits (user_id, user_place_id, visit_date, memo)
  values (v_uid, v_w.user_place_id, p_visit_date, null)
  returning id into v_visit;

  update public.wishlists set status = 'completed', completed_visit_id = v_visit where id = v_w.id;
  return v_visit;
end $$;

-- ----------------------------------------------------------------------------
-- RPC: 미확인 개인 장소를 공용 사우나에 연결 (이미 같은 사우나 항목이 있으면 병합)
-- ----------------------------------------------------------------------------
create or replace function public.link_place_to_sauna(p_user_place_id uuid, p_sauna_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_src public.user_places%rowtype;
  v_target uuid;
begin
  select * into v_src from public.user_places where id = p_user_place_id and user_id = v_uid for update;
  if not found then raise exception 'place not found' using errcode = '42501'; end if;
  if not exists (select 1 from public.saunas where id = p_sauna_id and visibility = 'public') then
    raise exception 'sauna not found' using errcode = '22023';
  end if;

  select id into v_target from public.user_places
   where user_id = v_uid and sauna_id = p_sauna_id and id <> p_user_place_id;

  if v_target is null then
    update public.user_places set sauna_id = p_sauna_id where id = p_user_place_id;
    return p_user_place_id;
  end if;

  -- 병합: 기록을 기존 항목으로 옮긴다
  update public.visits set user_place_id = v_target where user_place_id = p_user_place_id;
  update public.floor_plans set user_place_id = v_target where user_place_id = p_user_place_id;
  update public.wishlists set status = 'cancelled'
   where user_place_id = p_user_place_id and status = 'planned'
     and exists (select 1 from public.wishlists w2 where w2.user_place_id = v_target and w2.status = 'planned');
  update public.wishlists set user_place_id = v_target where user_place_id = p_user_place_id;
  update public.user_places t set
    is_favorite = t.is_favorite or v_src.is_favorite,
    personal_note = coalesce(t.personal_note, v_src.personal_note)
  where t.id = v_target;
  delete from public.user_places where id = p_user_place_id;
  return v_target;
end $$;

-- ----------------------------------------------------------------------------
-- RPC: 기존 기록 가져오기 (원자적 + 멱등)
--   p_places: [{ "name": text, "user_place_id": uuid|null, "category": text|null,
--                "visits":  [{"date":"YYYY-MM-DD","ref":"...","rating"?:1-5,"amount"?:int,"memo"?:text}],
--                "planned": [{"date":"YYYY-MM-DD","ref":"..."}] }]
-- ----------------------------------------------------------------------------
create or replace function public.import_records(p_source_hash text, p_places jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_batch uuid;
  v_place jsonb;
  v_item jsonb;
  v_place_id uuid;
  v_name text;
  v_visits int := 0;
  v_planned int := 0;
  v_places int := 0;
  v_skipped int := 0;
  v_rows int;
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  if jsonb_typeof(p_places) <> 'array' or jsonb_array_length(p_places) > 2000 then
    raise exception 'invalid payload' using errcode = '22023';
  end if;

  -- 동시 실행 방지 + 배치 단위 멱등성
  perform pg_advisory_xact_lock(hashtext(v_uid::text || p_source_hash));
  select id into v_batch from public.import_batches where user_id = v_uid and source_hash = p_source_hash;
  if v_batch is not null then
    return jsonb_build_object('status', 'already_imported', 'batch_id', v_batch);
  end if;

  for v_place in select * from jsonb_array_elements(p_places) loop
    v_name := left(btrim(v_place ->> 'name'), 80);
    v_place_id := nullif(v_place ->> 'user_place_id', '')::uuid;

    if v_place_id is not null then
      if not exists (select 1 from public.user_places where id = v_place_id and user_id = v_uid) then
        raise exception 'place not found' using errcode = '42501';
      end if;
    else
      if v_name is null or v_name = '' then raise exception 'place name required' using errcode = '22023'; end if;
      select up.id into v_place_id
        from public.user_places up left join public.saunas s on s.id = up.sauna_id
       where up.user_id = v_uid
         and (public.normalize_place_name(up.custom_name) = public.normalize_place_name(v_name)
              or s.normalized_name = public.normalize_place_name(v_name))
       order by up.created_at limit 1;
      if v_place_id is null then
        insert into public.user_places (user_id, custom_name, custom_category)
        values (v_uid, v_name, nullif(v_place ->> 'category', ''))
        returning id into v_place_id;
        v_places := v_places + 1;
      end if;
    end if;

    for v_item in select * from jsonb_array_elements(coalesce(v_place -> 'visits', '[]'::jsonb)) loop
      insert into public.visits (user_id, user_place_id, visit_date, import_reference, rating, amount, memo)
      values (v_uid, v_place_id, (v_item ->> 'date')::date, left(v_item ->> 'ref', 200),
              public.jsonb_num(v_item -> 'rating')::smallint, public.jsonb_num(v_item -> 'amount')::integer,
              left(nullif(btrim(v_item ->> 'memo'), ''), 2000))
      on conflict (user_id, import_reference) where import_reference is not null do nothing;
      get diagnostics v_rows = row_count;
      if v_rows = 0 then v_skipped := v_skipped + 1; else v_visits := v_visits + 1; end if;
    end loop;

    for v_item in select * from jsonb_array_elements(coalesce(v_place -> 'planned', '[]'::jsonb)) loop
      if exists (select 1 from public.wishlists where user_place_id = v_place_id and status = 'planned') then
        v_skipped := v_skipped + 1;
      else
        insert into public.wishlists (user_id, user_place_id, planned_date, import_reference)
        values (v_uid, v_place_id, (v_item ->> 'date')::date, left(v_item ->> 'ref', 200))
        on conflict (user_id, import_reference) where import_reference is not null do nothing;
        get diagnostics v_rows = row_count;
        if v_rows = 0 then v_skipped := v_skipped + 1; else v_planned := v_planned + 1; end if;
      end if;
    end loop;
  end loop;

  insert into public.import_batches (user_id, source_hash, imported_count, planned_count, place_count)
  values (v_uid, p_source_hash, v_visits, v_planned, v_places)
  returning id into v_batch;

  return jsonb_build_object('status', 'imported', 'batch_id', v_batch, 'visits', v_visits,
                            'planned', v_planned, 'places', v_places, 'skipped', v_skipped);
end $$;

-- ----------------------------------------------------------------------------
-- RPC: 중복 후보 사우나 찾기 (외부 ID, 이름, 150m 이내 위치)
-- ----------------------------------------------------------------------------
create or replace function public.find_sauna_candidates(
  p_name text,
  p_lat double precision default null,
  p_lng double precision default null,
  p_external_place_id text default null
) returns table (
  id uuid, name text, address text, category text, latitude double precision, longitude double precision,
  external_place_id text, operating_status text, distance_m double precision, match_reason text
) language sql stable security invoker set search_path = public as $$
  select s.id, s.name, s.address, s.category, s.latitude, s.longitude, s.external_place_id, s.operating_status,
         case when p_lat is null or s.latitude is null then null
              else 111320 * sqrt(power(s.latitude - p_lat, 2) + power((s.longitude - p_lng) * cos(radians(p_lat)), 2)) end as distance_m,
         case when p_external_place_id is not null and s.external_place_id = p_external_place_id then 'external_id'
              when s.normalized_name = public.normalize_place_name(p_name) then 'same_name'
              when p_lat is not null and s.latitude is not null
                   and 111320 * sqrt(power(s.latitude - p_lat, 2) + power((s.longitude - p_lng) * cos(radians(p_lat)), 2)) < 150 then 'nearby'
              else 'similar_name' end as match_reason
    from public.saunas s
   where s.visibility = 'public'
     and (
       (p_external_place_id is not null and s.external_place_id = p_external_place_id)
       or s.normalized_name = public.normalize_place_name(p_name)
       or (char_length(public.normalize_place_name(p_name)) >= 2
           and (s.normalized_name like '%' || public.normalize_place_name(p_name) || '%'
                or public.normalize_place_name(p_name) like '%' || s.normalized_name || '%'))
       or (p_lat is not null and s.latitude is not null
           and abs(s.latitude - p_lat) < 0.002 and abs(s.longitude - p_lng) < 0.0025)
     )
   order by (p_external_place_id is not null and s.external_place_id = p_external_place_id) desc, distance_m nulls last
   limit 20
$$;

-- ----------------------------------------------------------------------------
-- RPC: 관리자
-- ----------------------------------------------------------------------------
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
    end if;
    update public.reports set resolution = coalesce(p_note, 'restored'), resolved_at = now(), resolved_by = auth.uid()
     where id = p_report_id;
  elsif p_action = 'dismiss' then
    update public.reports set status = 'dismissed', resolution = p_note, resolved_at = now(), resolved_by = auth.uid()
     where id = p_report_id;
  else
    raise exception 'unknown action' using errcode = '22023';
  end if;
end $$;

create or replace function public.resolve_suggestion(p_suggestion_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_s public.sauna_suggestions%rowtype;
  c jsonb;
begin
  if not public.is_admin() then raise exception 'admin only' using errcode = '42501'; end if;
  select * into v_s from public.sauna_suggestions where id = p_suggestion_id and status = 'open' for update;
  if not found then raise exception 'suggestion not found' using errcode = '22023'; end if;
  c := v_s.changes;
  if p_accept then
    update public.saunas set
      name = coalesce(nullif(btrim(c ->> 'name'), ''), name),
      category = coalesce(c ->> 'category', category),
      address = coalesce(c ->> 'address', address),
      phone = coalesce(c ->> 'phone', phone),
      website = coalesce(c ->> 'website', website),
      opening_hours = coalesce(c ->> 'opening_hours', opening_hours),
      admission_fee = coalesce(c ->> 'admission_fee', admission_fee),
      operating_status = coalesce(c ->> 'operating_status', operating_status),
      last_verified_at = case when c ? 'opening_hours' or c ? 'admission_fee'
                              then coalesce((c ->> 'verified_at')::date, current_date) else last_verified_at end
    where id = v_s.sauna_id;
  end if;
  update public.sauna_suggestions set status = case when p_accept then 'accepted' else 'rejected' end,
         resolved_at = now(), resolved_by = auth.uid()
   where id = p_suggestion_id;
end $$;

-- ----------------------------------------------------------------------------
-- RPC: 회원 탈퇴 (auth.users 삭제 → 모든 개인 데이터 cascade)
-- ----------------------------------------------------------------------------
create or replace function public.delete_my_account()
returns void language plpgsql security definer set search_path = public, auth as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'not authenticated' using errcode = '42501'; end if;
  delete from auth.users where id = v_uid;
end $$;

-- ----------------------------------------------------------------------------
-- View: 공개 사우나 디렉터리 (공개 평면도 수, 공개 평가 집계)
-- ----------------------------------------------------------------------------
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

-- ============================================================================
-- Row Level Security
-- ============================================================================
alter table public.profiles enable row level security;
alter table public.app_admins enable row level security;
alter table public.saunas enable row level security;
alter table public.user_places enable row level security;
alter table public.visits enable row level security;
alter table public.wishlists enable row level security;
alter table public.floor_plans enable row level security;
alter table public.floor_plan_publications enable row level security;
alter table public.floor_plan_likes enable row level security;
alter table public.reviews enable row level security;
alter table public.reports enable row level security;
alter table public.sauna_suggestions enable row level security;
alter table public.import_batches enable row level security;

-- profiles
create policy profiles_select on public.profiles for select to anon, authenticated using (true);
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- saunas
create policy saunas_select on public.saunas for select to anon, authenticated
  using (visibility = 'public' or created_by = auth.uid() or public.is_admin());
create policy saunas_insert on public.saunas for insert to authenticated
  with check (created_by = auth.uid() and visibility = 'public');
create policy saunas_update on public.saunas for update to authenticated
  using (created_by = auth.uid() or public.is_admin())
  with check (created_by = auth.uid() or public.is_admin());
create policy saunas_delete on public.saunas for delete to authenticated using (public.is_admin());

-- 개인 데이터: 소유자 전용
create policy user_places_owner on public.user_places for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy visits_owner on public.visits for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy wishlists_owner on public.wishlists for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy floor_plans_owner on public.floor_plans for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy import_batches_owner on public.import_batches for select to authenticated
  using (user_id = auth.uid());

-- 공개 스냅샷: 공개 상태만 타인이 조회. 쓰기는 RPC 전용(정책 없음)
create policy publications_select on public.floor_plan_publications for select to anon, authenticated
  using (status = 'published' or author_id = auth.uid() or public.is_admin());

-- 도움이 됐어요
create policy likes_select_own on public.floor_plan_likes for select to authenticated
  using (user_id = auth.uid());
create policy likes_insert_own on public.floor_plan_likes for insert to authenticated
  with check (user_id = auth.uid() and exists (
    select 1 from public.floor_plan_publications p where p.id = publication_id and p.status = 'published'));
create policy likes_delete_own on public.floor_plan_likes for delete to authenticated
  using (user_id = auth.uid());

-- 공개 평가
create policy reviews_select on public.reviews for select to anon, authenticated
  using (status = 'published' or user_id = auth.uid() or public.is_admin());
create policy reviews_insert_own on public.reviews for insert to authenticated
  with check (user_id = auth.uid() and status = 'published');
create policy reviews_update_own on public.reviews for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy reviews_delete_own on public.reviews for delete to authenticated
  using (user_id = auth.uid());

-- 신고 / 수정 제안
create policy reports_insert_own on public.reports for insert to authenticated
  with check (reporter_id = auth.uid() and status = 'open');
create policy reports_select on public.reports for select to authenticated
  using (reporter_id = auth.uid() or public.is_admin());
create policy suggestions_insert_own on public.sauna_suggestions for insert to authenticated
  with check (user_id = auth.uid() and status = 'open');
create policy suggestions_select on public.sauna_suggestions for select to authenticated
  using (user_id = auth.uid() or public.is_admin());

-- ============================================================================
-- 권한(GRANT): 기본 권한을 모두 회수하고 필요한 것만 명시적으로 부여
-- ============================================================================
revoke all on all tables in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;

grant select on public.profiles, public.saunas, public.sauna_directory,
                public.floor_plan_publications, public.reviews to anon, authenticated;

grant update (display_name) on public.profiles to authenticated;

grant insert (name, category, address, region, latitude, longitude, external_place_id, external_place_url,
              phone, website, opening_hours, admission_fee, location_status, operating_status,
              last_verified_at, created_by)
  on public.saunas to authenticated;
grant update (name, category, address, region, latitude, longitude, external_place_id, external_place_url,
              phone, website, opening_hours, admission_fee, location_status, operating_status,
              moved_to_sauna_id, last_verified_at)
  on public.saunas to authenticated;
grant delete on public.saunas to authenticated;

grant select, insert, update, delete on public.user_places, public.visits, public.wishlists, public.floor_plans
  to authenticated;
grant select on public.import_batches to authenticated;

grant select, insert, delete on public.floor_plan_likes to authenticated;

grant insert (sauna_id, user_id, rating, content) on public.reviews to authenticated;
grant update (rating, content) on public.reviews to authenticated;
grant delete on public.reviews to authenticated;

grant select on public.reports, public.sauna_suggestions to authenticated;
grant insert (reporter_id, target_type, target_id, reason, detail) on public.reports to authenticated;
grant insert (sauna_id, user_id, changes, note) on public.sauna_suggestions to authenticated;

-- 함수 실행 권한
grant execute on function public.is_admin() to anon, authenticated;
grant execute on function public.jsonb_num(jsonb) to anon, authenticated;
grant execute on function public.sanitize_canvas(jsonb) to anon, authenticated;
grant execute on function public.normalize_place_name(text) to anon, authenticated;
grant execute on function public.find_sauna_candidates(text, double precision, double precision, text) to anon, authenticated;
grant execute on function public.publish_floor_plan(uuid, text, text, date) to authenticated;
grant execute on function public.unpublish_publication(uuid) to authenticated;
grant execute on function public.clone_publication(uuid) to authenticated;
grant execute on function public.complete_wishlist(uuid, date) to authenticated;
grant execute on function public.link_place_to_sauna(uuid, uuid) to authenticated;
grant execute on function public.import_records(text, jsonb) to authenticated;
grant execute on function public.resolve_report(uuid, text, text) to authenticated;
grant execute on function public.resolve_suggestion(uuid, boolean) to authenticated;
grant execute on function public.delete_my_account() to authenticated;
-- 트리거 함수들은 직접 호출할 필요가 없다 (트리거는 권한과 무관하게 실행됨)
