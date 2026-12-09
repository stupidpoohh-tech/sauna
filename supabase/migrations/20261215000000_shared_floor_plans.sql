-- 탕 도면: 사우나·층별 공동 도면 1개 + 바로 반영 + 변경 기록 + 관리자 되돌리기
--
-- 구조
--  - sauna_floor_plans: 공개 사우나의 층마다 공동 도면 1개(unique sauna_id, floor). 누구나 읽고, 로그인 사용자는 올려서 고칩니다.
--  - 편집은 기존 탕 설계소(개인 작업본 floor_plans + 자동 저장)를 그대로 씁니다.
--      checkout_shared_plan: 공동 도면을 내 작업본으로 가져옵니다(이미 연결된 작업본이 있으면 그대로 돌려주고, p_refresh면 최신본으로 덮어씁니다).
--      upload_shared_plan:   내 작업본을 그 층의 공동 도면으로 올립니다. 올린 순간 바로 반영되고 기록이 남습니다.
--        가져온 뒤 다른 사람이 먼저 올렸으면(버전이 다르면) 40001로 알리고, 사용자가 확인하면 p_force로 덮어씁니다(이전 버전은 기록에 남음).
--  - 공동 도면 테이블에는 직접 쓰기 권한이 없습니다. 위 함수만 기록을 남기며 씁니다(SECURITY DEFINER가 필요한 이유).
--  - 기록 조회(shared_plan_revisions)와 되돌리기(revert_shared_plan_revision)는 관리자만 합니다. 되돌리기도 새 기록으로 남습니다.
--  - 개인 작업본(floor_plans)의 소유자 전용 RLS는 그대로입니다. 공개 스냅숏(floor_plan_publications)은 지우지 않습니다.
--  - 기존 데이터 이관: 공개 중인 스냅숏 중 사우나·층별 가장 최근 것을 공동 도면 1판으로 만들고 작성자를 기록합니다.
--    그 스냅숏의 원본 작업본은 공동 도면에 연결해, 작성자가 이어서 고쳐 올릴 때 충돌로 보지 않게 합니다.
begin;

-- ----------------------------------------------------------------------------
-- 1. 공동 도면 · 기록
-- ----------------------------------------------------------------------------
create table if not exists public.sauna_floor_plans (
  id uuid primary key default gen_random_uuid(),
  sauna_id uuid not null references public.saunas (id) on delete cascade,
  floor text not null check (char_length(btrim(floor)) between 1 and 20),
  title text not null default '' check (char_length(title) <= 80),
  canvas_data jsonb not null check (jsonb_typeof(canvas_data) = 'object' and pg_column_size(canvas_data) < 600000),
  version integer not null default 1,
  created_by uuid references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (sauna_id, floor)
);
create index if not exists sauna_floor_plans_recent_idx on public.sauna_floor_plans (updated_at desc);

create table if not exists public.sauna_floor_plan_revisions (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.sauna_floor_plans (id) on delete cascade,
  sauna_id uuid not null references public.saunas (id) on delete cascade,
  floor text not null,
  version integer not null,
  kind text not null default 'edit' check (kind in ('create', 'edit', 'revert', 'import')),
  editor_id uuid references auth.users (id) on delete set null,
  editor_is_admin boolean not null default false,
  reverts_revision_id uuid references public.sauna_floor_plan_revisions (id) on delete set null,
  before_title text,
  before_canvas jsonb,
  after_title text not null,
  after_canvas jsonb not null,
  object_count integer not null default 0,
  reverted_at timestamptz,
  reverted_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists sauna_floor_plan_revisions_plan_idx on public.sauna_floor_plan_revisions (plan_id, created_at desc);
create index if not exists sauna_floor_plan_revisions_editor_idx on public.sauna_floor_plan_revisions (editor_id, created_at desc);

-- 개인 작업본 ↔ 공동 도면 연결(어느 판을 바탕으로 고치는지)
alter table public.floor_plans
  add column if not exists shared_plan_id uuid references public.sauna_floor_plans (id) on delete set null,
  add column if not exists shared_base_version integer;

-- 읽기: 공개 사우나의 공동 도면은 누구나. 쓰기 권한은 주지 않습니다.
alter table public.sauna_floor_plans enable row level security;
drop policy if exists sauna_floor_plans_select on public.sauna_floor_plans;
create policy sauna_floor_plans_select on public.sauna_floor_plans for select to anon, authenticated
  using (exists (select 1 from public.saunas s where s.id = sauna_id and s.visibility = 'public') or public.is_admin());
revoke all on public.sauna_floor_plans from public, anon, authenticated;
grant select on public.sauna_floor_plans to anon, authenticated;

alter table public.sauna_floor_plan_revisions enable row level security;
drop policy if exists sauna_floor_plan_revisions_admin on public.sauna_floor_plan_revisions;
create policy sauna_floor_plan_revisions_admin on public.sauna_floor_plan_revisions for select to authenticated
  using (public.is_admin());
revoke all on public.sauna_floor_plan_revisions from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. 내 작업본 → 공동 도면 올리기
-- ----------------------------------------------------------------------------
create or replace function public.upload_shared_plan(p_plan uuid, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_admin boolean := public.is_admin();
  v_plan public.floor_plans%rowtype;
  v_sauna uuid;
  v_floor text;
  v_title text;
  v_canvas jsonb;
  v_cur public.sauna_floor_plans%rowtype;
  v_rev uuid;
  v_ver int;
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '42501'; end if;
  select * into v_plan from public.floor_plans where id = p_plan and user_id = v_uid;
  if not found then raise exception '도면을 찾을 수 없습니다.' using errcode = 'P0002'; end if;
  select sauna_id into v_sauna from public.user_places where id = v_plan.user_place_id;
  if v_sauna is null then
    raise exception '장소 위치를 먼저 확정해야 공동 도면에 올릴 수 있습니다.' using errcode = '22023';
  end if;
  if not v_admin and not exists (select 1 from public.saunas where id = v_sauna and visibility = 'public') then
    raise exception '공개된 장소에만 도면을 올릴 수 있습니다.' using errcode = 'P0002';
  end if;
  v_canvas := public.sanitize_canvas(v_plan.canvas_data);
  if jsonb_array_length(coalesce(v_canvas -> 'objects', '[]'::jsonb)) = 0 then
    raise exception '시설을 하나 이상 배치한 뒤 올려 주세요.' using errcode = '22023';
  end if;
  if not v_admin and (select count(*) from public.sauna_floor_plan_revisions
       where editor_id = v_uid and created_at > now() - interval '1 day') >= 30 then
    raise exception '하루에 올릴 수 있는 횟수(30회)를 넘었습니다. 내일 다시 시도해 주세요.' using errcode = '54000';
  end if;
  v_floor := btrim(v_plan.floor);
  v_title := left(btrim(v_plan.title), 80);

  select * into v_cur from public.sauna_floor_plans where sauna_id = v_sauna and floor = v_floor for update;
  if not found then
    insert into public.sauna_floor_plans (sauna_id, floor, title, canvas_data, created_by, updated_by)
    values (v_sauna, v_floor, v_title, v_canvas, v_uid, v_uid) returning * into v_cur;
    insert into public.sauna_floor_plan_revisions (plan_id, sauna_id, floor, version, kind, editor_id, editor_is_admin, after_title, after_canvas, object_count)
    values (v_cur.id, v_sauna, v_floor, 1, 'create', v_uid, v_admin, v_title, v_canvas, jsonb_array_length(v_canvas -> 'objects'))
    returning id into v_rev;
    update public.floor_plans set shared_plan_id = v_cur.id, shared_base_version = 1 where id = p_plan;
    return jsonb_build_object('shared_plan_id', v_cur.id, 'version', 1, 'revision_id', v_rev, 'created', true);
  end if;

  -- 바탕으로 삼은 판 이후 다른 사람이 먼저 올렸으면 확인을 받습니다.
  if not p_force and (v_plan.shared_plan_id is distinct from v_cur.id or v_plan.shared_base_version is distinct from v_cur.version) then
    raise exception '그 사이 다른 사람이 이 층 도면을 먼저 수정했습니다(현재 %판).', v_cur.version
      using errcode = '40001', detail = json_build_object('current_version', v_cur.version)::text;
  end if;
  if v_cur.title = v_title and v_cur.canvas_data = v_canvas then
    update public.floor_plans set shared_plan_id = v_cur.id, shared_base_version = v_cur.version where id = p_plan;
    return jsonb_build_object('shared_plan_id', v_cur.id, 'version', v_cur.version, 'revision_id', null, 'created', false);
  end if;
  v_ver := v_cur.version + 1;
  insert into public.sauna_floor_plan_revisions (plan_id, sauna_id, floor, version, kind, editor_id, editor_is_admin,
    before_title, before_canvas, after_title, after_canvas, object_count)
  values (v_cur.id, v_sauna, v_floor, v_ver, 'edit', v_uid, v_admin, v_cur.title, v_cur.canvas_data, v_title, v_canvas,
    jsonb_array_length(v_canvas -> 'objects'))
  returning id into v_rev;
  update public.sauna_floor_plans set title = v_title, canvas_data = v_canvas, version = v_ver, updated_by = v_uid, updated_at = now()
   where id = v_cur.id;
  update public.floor_plans set shared_plan_id = v_cur.id, shared_base_version = v_ver where id = p_plan;
  return jsonb_build_object('shared_plan_id', v_cur.id, 'version', v_ver, 'revision_id', v_rev, 'created', false);
end $$;
revoke all on function public.upload_shared_plan(uuid, boolean) from public, anon, authenticated;
grant execute on function public.upload_shared_plan(uuid, boolean) to authenticated;

-- ----------------------------------------------------------------------------
-- 3. 공동 도면 → 내 작업본 가져오기
-- ----------------------------------------------------------------------------
create or replace function public.checkout_shared_plan(p_shared uuid, p_refresh boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_sp public.sauna_floor_plans%rowtype;
  v_place uuid;
  v_plan uuid;
  v_order int;
begin
  if v_uid is null then raise exception '로그인이 필요합니다.' using errcode = '42501'; end if;
  select sp.* into v_sp from public.sauna_floor_plans sp join public.saunas s on s.id = sp.sauna_id
   where sp.id = p_shared and (s.visibility = 'public' or public.is_admin());
  if not found then raise exception '도면을 찾을 수 없습니다.' using errcode = 'P0002'; end if;

  select id into v_place from public.user_places where user_id = v_uid and sauna_id = v_sp.sauna_id;
  if v_place is null then
    insert into public.user_places (user_id, sauna_id) values (v_uid, v_sp.sauna_id) returning id into v_place;
  end if;

  -- 이 공동 도면에 연결된 내 작업본이 있으면 그것을 씁니다. 같은 층의 다른 개인 도면은 건드리지 않습니다.
  select id into v_plan from public.floor_plans
   where user_id = v_uid and shared_plan_id = v_sp.id order by updated_at desc limit 1;
  if v_plan is not null then
    if p_refresh then
      update public.floor_plans set title = v_sp.title, floor = v_sp.floor, canvas_data = v_sp.canvas_data,
        shared_base_version = v_sp.version where id = v_plan;
    end if;
    return v_plan;
  end if;

  select coalesce(max(sort_order) + 1, 0) into v_order from public.floor_plans where user_id = v_uid and user_place_id = v_place;
  insert into public.floor_plans (user_id, user_place_id, sauna_id, title, floor, sort_order, canvas_data, shared_plan_id, shared_base_version)
  values (v_uid, v_place, v_sp.sauna_id, v_sp.title, v_sp.floor, v_order, v_sp.canvas_data, v_sp.id, v_sp.version)
  returning id into v_plan;
  return v_plan;
end $$;
revoke all on function public.checkout_shared_plan(uuid, boolean) from public, anon, authenticated;
grant execute on function public.checkout_shared_plan(uuid, boolean) to authenticated;

-- ----------------------------------------------------------------------------
-- 4. 관리자: 기록 조회 · 되돌리기
-- ----------------------------------------------------------------------------
create or replace function public.shared_plan_revisions(p_shared uuid)
returns table (id uuid, version int, kind text, editor_id uuid, editor_name text, editor_username text, editor_is_admin boolean,
               object_count int, before_title text, after_title text, reverts_revision_id uuid, reverted_at timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception '관리자만 볼 수 있습니다.' using errcode = '42501'; end if;
  return query
    select r.id, r.version, r.kind, r.editor_id, p.display_name, p.username, r.editor_is_admin, r.object_count,
           r.before_title, r.after_title, r.reverts_revision_id, r.reverted_at, r.created_at
      from public.sauna_floor_plan_revisions r left join public.profiles p on p.id = r.editor_id
     where r.plan_id = p_shared order by r.created_at desc, r.version desc limit 200;
end $$;
revoke all on function public.shared_plan_revisions(uuid) from public, anon, authenticated;
grant execute on function public.shared_plan_revisions(uuid) to authenticated;

-- 선택한 기록 '직전' 상태로 복원(그 뒤의 변경도 함께 되돌아감). 'create'·'import'의 직전 상태는 없으므로 되돌릴 수 없습니다.
create or replace function public.revert_shared_plan_revision(p_revision uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v public.sauna_floor_plan_revisions%rowtype;
  v_cur public.sauna_floor_plans%rowtype;
  v_rev uuid;
  v_later int;
begin
  if not public.is_admin() then raise exception '관리자만 되돌릴 수 있습니다.' using errcode = '42501'; end if;
  select * into v from public.sauna_floor_plan_revisions where id = p_revision;
  if not found then raise exception '기록을 찾을 수 없습니다.' using errcode = 'P0002'; end if;
  if v.before_canvas is null then raise exception '처음 올린 기록은 되돌릴 이전 상태가 없습니다.' using errcode = '22023'; end if;
  select * into v_cur from public.sauna_floor_plans where id = v.plan_id for update;
  select count(*) into v_later from public.sauna_floor_plan_revisions
   where plan_id = v.plan_id and version > v.version and kind <> 'revert';
  insert into public.sauna_floor_plan_revisions (plan_id, sauna_id, floor, version, kind, editor_id, editor_is_admin, reverts_revision_id,
    before_title, before_canvas, after_title, after_canvas, object_count)
  values (v_cur.id, v_cur.sauna_id, v_cur.floor, v_cur.version + 1, 'revert', v_uid, true, v.id,
    v_cur.title, v_cur.canvas_data, coalesce(v.before_title, ''), v.before_canvas,
    jsonb_array_length(coalesce(v.before_canvas -> 'objects', '[]'::jsonb)))
  returning id into v_rev;
  update public.sauna_floor_plans set title = coalesce(v.before_title, ''), canvas_data = v.before_canvas,
    version = v_cur.version + 1, updated_by = v_uid, updated_at = now() where id = v_cur.id;
  update public.sauna_floor_plan_revisions set reverted_at = now(), reverted_by = v_uid where id = v.id;
  return jsonb_build_object('revision_id', v_rev, 'version', v_cur.version + 1, 'later_changes_undone', v_later);
end $$;
revoke all on function public.revert_shared_plan_revision(uuid) from public, anon, authenticated;
grant execute on function public.revert_shared_plan_revision(uuid) to authenticated;

-- ----------------------------------------------------------------------------
-- 5. 기존 공개 도면 이관 (사우나·층별 가장 최근 공개본 1개 → 공동 도면 1판)
-- ----------------------------------------------------------------------------
with latest as (
  select distinct on (p.sauna_id, btrim(p.floor)) p.*
    from public.floor_plan_publications p
   where p.status = 'published' and char_length(btrim(p.floor)) between 1 and 20
     and jsonb_array_length(coalesce(p.public_canvas_data -> 'objects', '[]'::jsonb)) > 0
   order by p.sauna_id, btrim(p.floor), p.published_at desc, p.id
), ins as (
  insert into public.sauna_floor_plans (sauna_id, floor, title, canvas_data, created_by, updated_by, created_at, updated_at)
  select l.sauna_id, btrim(l.floor), left(l.title, 80), l.public_canvas_data, l.author_id, l.author_id, l.published_at, l.published_at
    from latest l
  on conflict (sauna_id, floor) do nothing
  returning id, sauna_id, floor
)
insert into public.sauna_floor_plan_revisions (plan_id, sauna_id, floor, version, kind, editor_id, after_title, after_canvas, object_count, created_at)
select i.id, i.sauna_id, i.floor, 1, 'import', l.author_id, left(l.title, 80), l.public_canvas_data,
       jsonb_array_length(l.public_canvas_data -> 'objects'), l.published_at
  from ins i join latest l on l.sauna_id = i.sauna_id and btrim(l.floor) = i.floor;

update public.floor_plans fp set shared_plan_id = sp.id, shared_base_version = sp.version
  from public.floor_plan_publications p
  join public.sauna_floor_plans sp on sp.sauna_id = p.sauna_id and sp.floor = btrim(p.floor)
  join public.sauna_floor_plan_revisions r on r.plan_id = sp.id and r.kind = 'import' and r.editor_id = p.author_id
 where fp.id = p.floor_plan_id and fp.shared_plan_id is null and p.status = 'published'
   and p.published_at = r.created_at;

commit;
